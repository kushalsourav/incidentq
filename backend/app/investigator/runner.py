"""Bounded investigation loop. Persists every step as it happens, so partial traces survive any failure."""
from __future__ import annotations
import json
import time
from ..evidence_repo import EvidenceRepository, SqliteEvidenceRepository
from ..ingestion import redact
from .. import runs_store as rs
from ..store import get_incident
from .config import AgentConfig
from .model_policy import incident_problem
from .provider import ModelProvider, ModelResponse, PolicyBreach, ProviderError, ProviderTimeout, RateLimited, ServiceUnavailable
from .schema import Answer, AnswerInvalid, collect_citations, parse_answer
from .tools import ToolError, ToolRegistry, arguments_hash

REPAIR_MESSAGE = ("Your final answer was rejected: {problem}. Reply again with one JSON object only, following the required format. "
                  "Do not add text outside the JSON.")
TRUNCATED_REPAIR_MESSAGE = ("Your previous answer was cut off by the output limit ({limit} tokens) before it was complete. Reply again with one "
                            "compact JSON object only, following the required format: keep the summary and every claim short, list only the "
                            "most important claims and hypotheses, and add no text or reasoning outside the JSON.")
FINAL_ANSWER_MESSAGE = ("No more tool calls are available. Give your final structured answer now: reply with one JSON object only, "
                        "following the required format.")
WITHHELD_PROBLEM = "tool calls are not available for this answer"
NOT_EXECUTED = "not executed: one tool call per turn; call it again"
NOT_EXECUTED_FORBIDDEN = "not executed: tool not permitted; one tool call per turn"
MAX_ECHOED_ARGUMENT_CHARS = 1000


MODEL_UNAVAILABLE_RETRIES = 3  # a free model answers HTTP 503 now and then; the call is tried again after 4, 8 and 16 seconds before the run is given up
def _complete_patiently(call, deadline: float):
    """Calls the model, and tries again when the provider says it is unavailable for a moment. Any other error, and a timeout, end the run as before."""
    for attempt in range(MODEL_UNAVAILABLE_RETRIES + 1):
        try:
            return call()
        except ServiceUnavailable:
            wait = 4 * 2 ** attempt
            if attempt == MODEL_UNAVAILABLE_RETRIES or time.monotonic() + wait > deadline:
                raise
            time.sleep(wait)
def _neutral_title(incident: dict) -> str | None:
    """Imported PetShop cases are titled from the dataset's answer file (the target component and metric). Agents must not read that, so they get a neutral title."""
    prov = incident.get("provenance") or {}
    if prov.get("dataset") != "petshop" or prov.get("live_replay"):  # a live incident's stored title is already neutral, or the detector's own summary
        return None
    from ..store import connect
    with connect() as conn:
        row = conn.execute("SELECT MIN(ts_utc) AS t FROM evidence WHERE incident_id=? AND ts_utc IS NOT NULL AND kind != 'structure'", (incident["id"],)).fetchone()
    t = row["t"] if row else None
    return f"Incident started {t[11:16]} UTC" if t else "Incident"


def _task_message(incident: dict) -> str:
    # The title can be user-supplied: it is passed as quoted, untrusted data, like tool results.
    shown = _neutral_title(incident) or incident["title"]
    title = json.dumps({"untrusted_incident_title": redact(shown)[:200]}, ensure_ascii=False)
    return (f"Investigate the incident described by this untrusted metadata: {title}. It has {incident['event_count']} stored evidence records. "
            "Use the tools to examine them, then give your final JSON answer.")


def _wire_call(call) -> dict:
    wire = {"id": call.id, "type": "function", "function": {"name": call.name, "arguments": json.dumps(call.arguments, sort_keys=True, default=str)}}
    if getattr(call, "extra_content", None):  # e.g. a Gemini 3 thought signature: sent back unchanged in the next request of this run
        wire["extra_content"] = call.extra_content
    return wire


def _ignored_calls(response: ModelResponse, policy: str) -> list:
    """The extra tool calls to answer with a not-executed result: none under the default policy. Calls whose id repeats an
    earlier id of the same turn are dropped, because duplicate tool_call ids make the transcript invalid."""
    if policy != "first_only_ack_ignored":
        return []
    seen, out = {response.tool_call.id}, []
    for call in getattr(response, "extra_calls", None) or []:
        if call.id in seen:
            continue
        seen.add(call.id)
        out.append(call)
    return out


def validate_citations(answer: Answer, incident_id: str, retrieved: set[str], repo: EvidenceRepository):
    """Return (citation rows, errors). A citation is valid only if it exists in this incident AND was returned by a tool in this run."""
    rows, errors = [], []
    for ref, evidence_id in collect_citations(answer):
        if repo.get(incident_id, evidence_id) is None:
            valid, reason = False, "not_in_incident"
        elif evidence_id not in retrieved:
            valid, reason = False, "not_retrieved_in_run"
        else:
            valid, reason = True, None
        rows.append((ref, evidence_id, valid))
        if not valid:
            errors.append({"ref": ref, "evidence_id": evidence_id, "reason": reason})
    return rows, errors


def execute_run(run_id: str, provider: ModelProvider, config: AgentConfig, repo: EvidenceRepository | None = None) -> None:
    repo = repo or SqliteEvidenceRepository()
    run = rs.get_run(run_id)
    if run is None or not rs.mark_running(run_id):
        return
    started = time.monotonic()
    limits = config.limits
    tokens_in = tokens_out = 0
    saw_tokens = False
    served_models: list[str] = []
    upstream_providers: list[str] = []
    costs: list[float] = []
    answered_by: dict[tuple, int] = {}  # (provider, model, key slot) -> model turns it answered

    def finish(status: str, reason: str | None = None, **kwargs):
        rs.finish_run(run_id, status, failure_reason=reason, tokens_in=tokens_in if saw_tokens else None,
                      tokens_out=tokens_out if saw_tokens else None, served_models=served_models, upstream_providers=upstream_providers,
                      answered_by=[{"provider": p, "model": m, "key_slot": k, "turns": n} for (p, m, k), n in sorted(answered_by.items(), key=lambda i: tuple(str(x) for x in i[0]))],
                      cost_total=round(sum(costs), 8) if costs else None, **kwargs)

    try:
        incident = get_incident(run["incident_id"])
        if incident is None:
            finish("failed", "incident_missing")
            return
        blocked = incident_problem(provider, incident)
        if blocked:  # defense in depth: the API refuses these before creating a run
            rs.append_step(run_id, "error", error=blocked[:300])
            finish("failed", "data_policy_blocked")
            return
        registry = ToolRegistry(run["incident_id"], repo, list(config.tools), specs=config.tool_specs)
        messages: list[dict] = [{"role": "system", "content": config.system_prompt}, {"role": "user", "content": _task_message(incident)}]
        retrieved: set[str] = set()
        turns = tool_calls = 0
        repairs_used = 0
        final_mode = False  # tools withheld (final_answer_reserve_steps); once entered it stays on
        while True:
            if rs.cancel_requested(run_id):
                finish("cancelled", "cancelled_by_user")
                return
            remaining = limits.total_timeout_s - (time.monotonic() - started)
            if remaining <= 0:
                rs.append_step(run_id, "error", error="total_timeout_s exceeded")
                finish("timed_out", "total_timeout")
                return
            if turns >= limits.max_steps:
                rs.append_step(run_id, "error", error=f"max_steps ({limits.max_steps}) reached")
                finish("limit_reached", "max_steps")
                return
            reserve = config.final_answer_reserve_steps
            if reserve > 0 and not final_mode and (limits.max_steps - turns <= reserve or tool_calls >= limits.max_tool_calls):
                final_mode = True  # only the reserve is left, or the tool budget is used up: ask for the answer instead of stopping
                messages.append({"role": "user", "content": FINAL_ANSWER_MESSAGE})
            turns += 1
            step_started = rs.now()
            # `tool_choice` is passed only in a withheld step, so providers that predate it keep working for reserve 0.
            extra = {"tool_choice": "none"} if final_mode else {}
            try:
                response: ModelResponse = _complete_patiently(lambda: provider.complete(messages, registry.schemas(), temperature=config.temperature, max_tokens=limits.max_output_tokens,
                                                                                         timeout=min(limits.model_call_timeout_s, max(1.0, started + limits.total_timeout_s - time.monotonic())), **extra), started + limits.total_timeout_s)
            except ProviderTimeout as exc:
                rs.append_step(run_id, "error", started_at=step_started, error=str(exc))
                finish("timed_out", "model_timeout")
                return
            except PolicyBreach as exc:
                rs.append_step(run_id, "error", started_at=step_started, error=redact(str(exc))[:300])
                finish("failed", "policy_violation")
                return
            except RateLimited as exc:
                rs.append_step(run_id, "error", started_at=step_started, error=redact(str(exc))[:300])
                finish("failed", "rate_limited")
                return
            except ProviderError as exc:
                rs.append_step(run_id, "error", started_at=step_started, error=redact(str(exc))[:300])
                finish("failed", "provider_error")
                return
            if response.tokens_in is not None or response.tokens_out is not None:
                saw_tokens = True
                tokens_in += response.tokens_in or 0
                tokens_out += response.tokens_out or 0
            turn = {"content": redact(response.content or "")[:2000], "tool": response.tool_call.name if response.tool_call else None,
                    "tokens_in": response.tokens_in, "tokens_out": response.tokens_out}
            # Provider metadata is recorded only when the provider reported it (never fabricated).
            for key in ("served_model", "upstream_provider", "generation_id", "finish_reason", "cost"):
                value = getattr(response, key, None)
                if value is not None:
                    turn[key] = redact(value)[:200] if isinstance(value, str) else value
            if getattr(response, "model_provider", None):  # who answered: provider name and key slot number, never a key
                turn["model_provider"] = response.model_provider
                slot = getattr(response, "key_slot", None)
                if slot is not None:
                    turn["key_slot"] = slot
                who = (response.model_provider, turn.get("served_model") or provider.model_id, slot)
                answered_by[who] = answered_by.get(who, 0) + 1
            if getattr(response, "extra_tool_calls", 0):
                turn["ignored_parallel_tool_calls"] = response.extra_tool_calls
            if final_mode:
                turn["tools_withheld"] = True
            if getattr(response, "retries", 0):
                turn["rate_limit_retries"] = response.retries
            if getattr(response, "waited_s", 0):
                turn["waited_s"] = response.waited_s
            if turn.get("served_model"):
                served_models.append(turn["served_model"])
            if turn.get("upstream_provider"):
                upstream_providers.append(turn["upstream_provider"])
            if turn.get("cost") is not None:
                costs.append(turn["cost"])
            rs.append_step(run_id, "model_turn", started_at=step_started, result=turn)
            if response.tool_call is not None and final_mode:
                # The model called a tool although none are offered. The call is not executed and not added to the transcript.
                rs.append_step(run_id, "error", error=f"tool call '{redact(str(response.tool_call.name))[:60]}' not executed: tools are withheld for the final answer")
                if repairs_used >= config.repair_turns:
                    finish("failed", "answer_invalid")
                    return
                repairs_used += 1
                messages.append({"role": "assistant", "content": response.content or ""})
                messages.append({"role": "user", "content": REPAIR_MESSAGE.format(problem=WITHHELD_PROBLEM)})
                continue
            if response.tool_call is not None:
                call = response.tool_call
                if tool_calls >= limits.max_tool_calls:
                    rs.append_step(run_id, "error", error=f"max_tool_calls ({limits.max_tool_calls}) reached")
                    finish("limit_reached", "max_tool_calls")
                    return
                tool_calls += 1
                call_started = rs.now()
                args_hash = arguments_hash(call.name, call.arguments)
                ignored = _ignored_calls(response, config.parallel_tool_call_policy)
                wire = [_wire_call(call)] + [_wire_call(c) for c in ignored]
                for item in wire[1:]:  # the model's own ignored arguments are echoed only when short
                    if len(item["function"]["arguments"]) > MAX_ECHOED_ARGUMENT_CHARS:
                        item["function"]["arguments"] = "{}"
                messages.append({"role": "assistant", "content": None, "tool_calls": wire})

                def acknowledge_ignored():
                    # Every tool_call id of the assistant message needs a tool message. Ignored calls are never executed.
                    for ignored_call in ignored:
                        text = NOT_EXECUTED if ignored_call.name in registry.names() else NOT_EXECUTED_FORBIDDEN
                        messages.append({"role": "tool", "tool_call_id": ignored_call.id, "content": json.dumps({"error": text})})
                try:
                    result = registry.execute(call.name, call.arguments)
                except ToolError as exc:
                    rs.append_step(run_id, "tool_call", tool_name=call.name, arguments=call.arguments if isinstance(call.arguments, (dict, list)) else str(call.arguments)[:500],
                                   arguments_hash=args_hash, started_at=call_started, error=str(exc)[:500])
                    messages.append({"role": "tool", "tool_call_id": call.id, "content": json.dumps({"error": str(exc)[:500]})})
                    acknowledge_ignored()
                    continue
                retrieved.update(result.evidence_ids)
                rs.append_step(run_id, "tool_call", tool_name=call.name, arguments=call.arguments, arguments_hash=args_hash, result=result.data,
                               result_truncated=result.truncated, evidence_ids=result.evidence_ids, started_at=call_started)
                messages.append({"role": "tool", "tool_call_id": call.id, "content": json.dumps({"untrusted_evidence_data": result.data}, ensure_ascii=False)})
                acknowledge_ignored()
                continue
            # Final answer path
            try:
                answer = parse_answer(response.content)
            except AnswerInvalid as exc:
                truncated = response.finish_reason == "length"  # the output limit cut the answer off: a different failure from bad JSON
                no_step_left = turns >= limits.max_steps
                text = (f"Final answer cut off by the output limit (finish_reason=length, max_output_tokens={limits.max_output_tokens}): {exc}"
                        if truncated else str(exc))
                if truncated and no_step_left and repairs_used < config.repair_turns:
                    text += "; no step left for a repair turn"
                rs.append_step(run_id, "error", error=text[:500])
                if repairs_used >= config.repair_turns:
                    finish("failed", "answer_truncated" if truncated else "answer_invalid")
                    return
                if truncated and no_step_left:
                    finish("limit_reached", "answer_truncated")
                    return
                repairs_used += 1
                messages.append({"role": "assistant", "content": response.content or ""})
                repair = (TRUNCATED_REPAIR_MESSAGE.format(limit=limits.max_output_tokens) if truncated else REPAIR_MESSAGE.format(problem=str(exc)[:300]))
                messages.append({"role": "user", "content": repair})
                continue
            rows, errors = validate_citations(answer, run["incident_id"], retrieved, repo)
            root_valid = any(valid for ref, _, valid in rows if ref == "root_cause")
            payload = answer.model_dump()
            if answer.status == "diagnosed" and not root_valid:
                finish("failed", "uncited_diagnosis", answer=payload, citations=rows, citation_errors=errors)
                return
            finish("succeeded", answer=payload, citations=rows, citation_errors=errors)
            return
    except rs.RunNotActive:
        return
    except Exception as exc:  # noqa: BLE001 - recorded, never silently swallowed
        try:
            rs.append_step(run_id, "error", error=f"internal error: {type(exc).__name__}")
            finish("failed", "internal_error")
        except Exception:  # noqa: BLE001
            pass
