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
from .provider import ModelProvider, ModelResponse, PolicyBreach, ProviderError, ProviderTimeout, RateLimited
from .schema import Answer, AnswerInvalid, collect_citations, parse_answer
from .tools import ToolError, ToolRegistry, arguments_hash

REPAIR_MESSAGE = ("Your final answer was rejected: {problem}. Reply again with one JSON object only, following the required format. "
                  "Do not add text outside the JSON.")


def _task_message(incident: dict) -> str:
    # The title can be user-supplied: it is passed as quoted, untrusted data, like tool results.
    title = json.dumps({"untrusted_incident_title": redact(incident["title"])[:200]}, ensure_ascii=False)
    return (f"Investigate the incident described by this untrusted metadata: {title}. It has {incident['event_count']} stored evidence records. "
            "Use the tools to examine them, then give your final JSON answer.")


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

    def finish(status: str, reason: str | None = None, **kwargs):
        rs.finish_run(run_id, status, failure_reason=reason, tokens_in=tokens_in if saw_tokens else None,
                      tokens_out=tokens_out if saw_tokens else None, served_models=served_models, upstream_providers=upstream_providers,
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
        registry = ToolRegistry(run["incident_id"], repo, list(config.tools))
        messages: list[dict] = [{"role": "system", "content": config.system_prompt}, {"role": "user", "content": _task_message(incident)}]
        retrieved: set[str] = set()
        turns = tool_calls = 0
        repaired = False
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
            turns += 1
            step_started = rs.now()
            try:
                response: ModelResponse = provider.complete(messages, registry.schemas(), temperature=config.temperature,
                                                            max_tokens=limits.max_output_tokens, timeout=min(limits.model_call_timeout_s, remaining))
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
            if getattr(response, "extra_tool_calls", 0):
                turn["ignored_parallel_tool_calls"] = response.extra_tool_calls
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
            if response.tool_call is not None:
                call = response.tool_call
                if tool_calls >= limits.max_tool_calls:
                    rs.append_step(run_id, "error", error=f"max_tool_calls ({limits.max_tool_calls}) reached")
                    finish("limit_reached", "max_tool_calls")
                    return
                tool_calls += 1
                call_started = rs.now()
                args_hash = arguments_hash(call.name, call.arguments)
                messages.append({"role": "assistant", "content": None, "tool_calls": [
                    {"id": call.id, "type": "function", "function": {"name": call.name, "arguments": json.dumps(call.arguments, sort_keys=True, default=str)}}]})
                try:
                    result = registry.execute(call.name, call.arguments)
                except ToolError as exc:
                    rs.append_step(run_id, "tool_call", tool_name=call.name, arguments=call.arguments if isinstance(call.arguments, (dict, list)) else str(call.arguments)[:500],
                                   arguments_hash=args_hash, started_at=call_started, error=str(exc)[:500])
                    messages.append({"role": "tool", "tool_call_id": call.id, "content": json.dumps({"error": str(exc)[:500]})})
                    continue
                retrieved.update(result.evidence_ids)
                rs.append_step(run_id, "tool_call", tool_name=call.name, arguments=call.arguments, arguments_hash=args_hash, result=result.data,
                               result_truncated=result.truncated, evidence_ids=result.evidence_ids, started_at=call_started)
                messages.append({"role": "tool", "tool_call_id": call.id, "content": json.dumps({"untrusted_evidence_data": result.data}, ensure_ascii=False)})
                continue
            # Final answer path
            try:
                answer = parse_answer(response.content)
            except AnswerInvalid as exc:
                rs.append_step(run_id, "error", error=str(exc)[:500])
                if repaired:
                    finish("failed", "answer_invalid")
                    return
                repaired = True
                messages.append({"role": "assistant", "content": response.content or ""})
                messages.append({"role": "user", "content": REPAIR_MESSAGE.format(problem=str(exc)[:300])})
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
