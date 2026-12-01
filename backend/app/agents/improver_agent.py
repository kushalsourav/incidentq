"""The Improver agent: a LangGraph tool-calling agent that drafts the next investigator version from observed failures.

It inspects failures with its own read tools, writes a draft into a sandbox folder, runs the deterministic validator and dry-runs its tool specs
until the draft is valid. It cannot benchmark, gate or activate anything, and it can write nowhere but its own draft folder.

Label isolation: every tool refuses held-out incidents, every evaluation it reads goes through `get_evaluation` (sanitized, no ground truth),
and held-out results reach it only as an aggregate pass count.
"""
from __future__ import annotations
import json
import shutil
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable
from langchain_core.messages import HumanMessage
from langchain_core.tools import StructuredTool
from langgraph.prebuilt import create_react_agent
from .. import runs_store as rs
from ..evaluation import service as evaluation_service
from ..improvement import benchmark, compare as cmp, proposals, versions
from ..investigator import tool_specs
from ..investigator.tools import ToolError, ToolRegistry
from ..orchestrator import validator
from ..store import get_evidence, get_incident
from .llm import ModelBudgetExceeded, ProviderChatModel

Emit = Callable[..., int]
MAX_AGENT_STEPS = 25
MAX_MODEL_CALLS = 20
MAX_DRAFT_WRITE_BYTES = 30000

SYSTEM_PROMPT = """You are the Improver agent of an incident-investigation system. Your job: write the NEXT version of the investigator agent so that it fails less often on the failure patterns you can observe.

How to work:
1. Call list_failures to see how the current version did on DEVELOPMENT cases (failure codes and metric results only). Look for patterns across cases, not one case.
2. Call get_run_trace and get_evaluation on one or two failing runs to see what the investigator did and which check failed. Use get_evidence to look at rows it cited or missed.
3. Call read_version for the parent version and list_primitives to see which tool primitives exist.
4. Decide on a SMALL change. Prefer, in this order: a clearer instruction in system.md, an adjusted limit, a new declarative tool spec that makes a repeated, useful lookup one call. Do not rewrite the whole prompt. Do not copy case ids, titles, component names of one case, or any expected answer into the files: the instructions must be general.
5. Write the draft with write_draft (files: investigator.json, system.md, CHANGE_SPEC.md and optional tools/<name>.json). investigator.json must be a copy of the parent's config with "version" set to the planned version, "system_prompt_file": "system.md", and, if you add tool specs, "tool_specs": ["tools/<name>.json", ...]. Built-in tool names in "tools" must come from the parent's list. A tool spec is JSON over the primitives only; it is never executed as code.
6. For each tool spec call dry_run_tool_spec on a development case and read the output. Then call validate_draft. Fix every error it lists and validate again.
7. When validate_draft returns no errors, call finish with a one-paragraph summary.

CHANGE_SPEC.md must have the headings: ## Problem, ## Change, ## Expected effect, ## Risks. Write plain sentences about the failure pattern, what you changed, what you expect and what could go wrong. Do not claim the change works: it will be measured by a benchmark you cannot see.
You cannot benchmark, promote or activate anything. Stop when the draft is valid."""


@dataclass
class ImproverContext:
    run_id: str
    parent_version: str
    planned_version: str
    draft: Path
    emit: Emit
    finished: bool = False
    summary: str = ""
    validated: list[str] | None = None
    writes: int = 0
    notes: list[str] = field(default_factory=list)


def _short(v: Any, n: int = 200) -> str:
    s = v if isinstance(v, str) else json.dumps(v, ensure_ascii=False, default=str)
    s = " ".join(s.split())
    return s if len(s) <= n else s[: n - 1] + "…"


def _dev_only(incident_id: str) -> str | None:
    """None when the incident may be shown to the improver; otherwise the refusal text."""
    if get_incident(incident_id) is None:
        return "unknown incident"
    if evaluation_service.is_heldout_incident(incident_id):
        return "this case is held out; the improver may not look at it"
    return None


def dev_incident_ids() -> list[str]:
    ids = benchmark_dev_ids()
    return [i for i in ids if not evaluation_service.is_heldout_incident(i)]


def benchmark_dev_ids() -> list[str]:
    return list(dict.fromkeys(proposals.labeled_incidents("controlled", "dev") + proposals.labeled_incidents("petshop", "dev")))


def heldout_pass_counts(version: str) -> dict:
    """How many held-out cases a version passed in its latest completed benchmark per suite. Counts only: no case ids, no per-case results."""
    out: dict = {}
    for suite in benchmark.SUITES:
        mine = [b for b in benchmark.list_benchmarks() if b["agent_version"] == version and b["status"] == "completed" and b.get("suite") == suite and b.get("split") == "heldout"]
        if not mine:
            continue
        v = benchmark.view(sorted(mine, key=lambda b: b["created_at"])[-1]["id"])
        passed = sum(1 for c in v["cases"] if not (set(c.get("failures") or []) & cmp.CRITICAL) and (c.get("root_cause_accuracy") == "pass" or c.get("insufficient_evidence_handling") == "pass"))
        out[suite] = {"passed": passed, "cases": len(v["cases"])}
    return out


def build_tools(ctx: ImproverContext) -> list[StructuredTool]:
    def logged(name: str, fn: Callable[..., Any]) -> Callable[..., Any]:
        def run(**kwargs: Any) -> Any:
            ctx.emit("agent_step", "improve", agent="improver", tool=name, args=_short(kwargs, 120))
            try:
                result = fn(**kwargs)
            except Exception as exc:  # noqa: BLE001 - the model gets the message, never a stack trace
                result = {"error": _short(f"{type(exc).__name__}: {exc}", 300)}
            ctx.emit("agent_step", "improve", agent="improver", tool=name, result=_short(result, 160))
            return json.dumps(result, ensure_ascii=False, default=str)[:12000]
        return run

    def list_failures() -> dict:
        """Failures of the parent version on development cases: failure codes and metric results only."""
        cases = []
        for inc in dev_incident_ids():
            runs = [r for r in rs.list_runs(inc) if r["agent_config_version"] == ctx.parent_version and r["status"] in ("succeeded", "failed", "limit_reached", "timed_out")]
            if not runs:
                continue
            run = runs[0]
            evs = evaluation_service.list_evaluations(run["id"])
            ev = evs[0] if evs else None
            cases.append({"incident_id": inc, "run_id": run["id"], "run_status": run["status"], "failure_reason": run.get("failure_reason"),
                          "evaluation_id": ev["id"] if ev else None, "score": (ev or {}).get("overall_score"),
                          "failures": [{"code": f["code"], "message": f.get("message", "")[:160]} for f in (ev or {}).get("failures", [])],
                          "metrics": [{"id": m["id"], "status": m["status"]} for m in (ev or {}).get("metrics", [])]})
        return {"parent_version": ctx.parent_version, "dev_cases": cases, "held_out_aggregate": heldout_pass_counts(ctx.parent_version),
                "note": "Held-out results are shown only as pass counts."}

    def get_run_trace(run_id: str) -> dict:
        """The steps of one development run: tool calls with short arguments and results, and the final answer."""
        run = rs.get_run(run_id)
        if not run:
            return {"error": "unknown run"}
        refused = _dev_only(run["incident_id"])
        if refused:
            return {"error": refused}
        steps = []
        for s in rs.list_steps(run_id):
            item = {"n": s["ordinal"], "kind": s["kind"], "tool": s["tool_name"], "args": _short(s["arguments_json"] or "", 120), "result": _short(s["result_json"] or "", 260),
                    "evidence_ids": (s["returned_evidence_ids"] or [])[:6], "error": s["error"]}
            steps.append({k: v for k, v in item.items() if v})
        a = run.get("answer") or {}
        return {"run_id": run_id, "status": run["status"], "failure_reason": run.get("failure_reason"), "steps": steps[:30],
                "answer": {"status": a.get("status"), "summary": _short(a.get("summary") or "", 300), "root_cause": _short(a.get("root_cause") or "", 300), "claims": [_short(c.get("text"), 160) for c in a.get("claims", [])][:6]},
                "citation_errors": run.get("citation_errors", [])[:6]}

    def get_evaluation(evaluation_id: str) -> dict:
        """The judge's metric results for a development run, without any label text."""
        ev = evaluation_service.get_evaluation(evaluation_id)
        if not ev:
            return {"error": "unknown evaluation"}
        refused = _dev_only(ev["incident_id"])
        if refused:
            return {"error": refused}
        return {"evaluation_id": evaluation_id, "score": ev.get("overall_score"), "score_note": (ev.get("score") or {}).get("score_note"),
                "failures": [{"code": f["code"], "message": f.get("message", "")[:200]} for f in ev["failures"]],
                "metrics": [{"id": m["id"], "status": m["status"], "criteria": _short(m.get("criteria") or "", 160), "note": _short((m.get("details") or {}).get("note") or "", 160)} for m in ev["metrics"]]}

    def get_evidence_row(evidence_id: str) -> dict:
        """One evidence row of a development case."""
        row = get_evidence(evidence_id)
        if not row:
            return {"error": "unknown evidence id"}
        refused = _dev_only(row["incident_id"])
        if refused:
            return {"error": refused}
        return {k: row.get(k) for k in ("id", "incident_id", "timestamp", "service", "level", "message", "kind")}

    def read_version(version: str) -> dict:
        """The instructions, config and tool specs of an existing version."""
        cfg = versions.config_for(version)
        return {"version": version, "system_prompt": cfg.system_prompt, "tools": list(cfg.tools), "limits": cfg.limits.as_dict(), "temperature": cfg.temperature,
                "final_answer_reserve_steps": cfg.final_answer_reserve_steps, "repair_turns": cfg.repair_turns, "parallel_tool_call_policy": cfg.parallel_tool_call_policy,
                "tool_specs": [json.loads(s.model_dump_json()) for s in cfg.tool_specs]}

    def list_primitives() -> dict:
        """The read-only primitives a tool spec can use, with their arguments."""
        return {"primitives": tool_specs.primitives_catalogue(), "limits": {"max_steps": tool_specs.MAX_STEPS, "max_output_rows": tool_specs.MAX_OUTPUT_ROWS}}

    def dry_run_tool_spec(spec: dict, incident_id: str, arguments: dict | None = None) -> dict:
        """Run a draft tool spec on a development case and see its output."""
        refused = _dev_only(incident_id)
        if refused:
            return {"error": refused}
        try:
            parsed = tool_specs.validate_spec(spec)
        except tool_specs.SpecError as exc:
            return {"ok": False, "stage": "validate", "error": str(exc)}
        try:
            res = ToolRegistry(incident_id, specs=[parsed]).execute(parsed.name, arguments or {})
        except ToolError as exc:
            return {"ok": False, "stage": "run", "error": str(exc)}
        return {"ok": True, "output": res.data, "truncated": res.truncated}

    def write_draft(files: dict[str, str]) -> dict:
        """Write files into the draft folder. Allowed names: investigator.json, system.md, CHANGE_SPEC.md, tools/<name>.json."""
        if not isinstance(files, dict) or not files:
            return {"error": "files must be an object of file name to text"}
        total = sum(len(v) for v in files.values() if isinstance(v, str))
        if total > MAX_DRAFT_WRITE_BYTES or ctx.writes >= 12:
            return {"error": "too much written already"}
        ctx.draft.mkdir(parents=True, exist_ok=True)
        written, refused = [], []
        for name, text in files.items():
            rel = validator.safe_relative(name)
            if rel is None or not isinstance(text, str):
                refused.append(name)
                continue
            target = (ctx.draft / rel).resolve()
            if ctx.draft.resolve() not in target.parents:
                refused.append(name)
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text, encoding="utf-8")
            written.append(str(rel))
        ctx.writes += 1
        ctx.validated = None
        return {"written": written, "refused": refused, "allowed_names": ["investigator.json", "system.md", "CHANGE_SPEC.md", "tools/<name>.json"]}

    def validate_draft() -> dict:
        """Run the deterministic validator on the draft. An empty error list means it is valid."""
        errors = validator.validate_draft(ctx.draft, planned_version=ctx.planned_version, parent_version=ctx.parent_version)
        ctx.validated = errors
        ctx.emit("validation_result", "improve", ok=not errors, errors=errors[:8], source="improver")
        return {"valid": not errors, "errors": errors}

    def finish(summary: str) -> dict:
        """End the work with a valid draft. Refused while the validator still reports errors."""
        errors = validator.validate_draft(ctx.draft, planned_version=ctx.planned_version, parent_version=ctx.parent_version)
        if errors:
            ctx.validated = errors
            return {"accepted": False, "errors": errors}
        ctx.finished, ctx.summary = True, _short(summary, 600)
        return {"accepted": True}

    spec = [(list_failures, "list_failures"), (get_run_trace, "get_run_trace"), (get_evaluation, "get_evaluation"), (get_evidence_row, "get_evidence"),
            (read_version, "read_version"), (list_primitives, "list_primitives"), (dry_run_tool_spec, "dry_run_tool_spec"), (write_draft, "write_draft"),
            (validate_draft, "validate_draft"), (finish, "finish")]
    return [StructuredTool.from_function(func=logged(name, fn), name=name, description=(fn.__doc__ or name).strip(), args_schema=_schema_of(fn, name)) for fn, name in spec]


def _schema_of(fn: Callable[..., Any], name: str):
    """A pydantic args model from the function signature, so the model sees typed parameters."""
    import inspect
    from pydantic import create_model
    fields: dict[str, Any] = {}
    for p in inspect.signature(fn).parameters.values():
        ann = p.annotation if p.annotation is not inspect.Parameter.empty else str
        fields[p.name] = (ann, ... if p.default is inspect.Parameter.empty else p.default)
    return create_model(f"{name}_args", **fields)


def run_improver(ctx: ImproverContext, provider, task_text: str) -> dict:
    """Runs the agent to completion. Returns {finished, valid, errors, model_calls, summary}."""
    budget = {"n": 0}

    def on_call(n: int, response) -> None:
        ctx.emit("agent_step", "improve", agent="improver", model_call=n, thought=_short(response.content or "", 200) if response.content else None,
                 tool_requested=response.tool_call.name if response.tool_call else None)

    model = ProviderChatModel(provider=provider, max_calls=MAX_MODEL_CALLS, temperature=0.2, max_tokens=3500, budget=budget, on_call=on_call)
    agent = create_react_agent(model, build_tools(ctx), prompt=SYSTEM_PROMPT)
    ctx.emit("agent_started", "improve", agent="improver", parent=ctx.parent_version, planned=ctx.planned_version, max_steps=MAX_AGENT_STEPS, max_model_calls=MAX_MODEL_CALLS)
    error = None
    try:
        agent.invoke({"messages": [HumanMessage(content=task_text)]}, {"recursion_limit": MAX_AGENT_STEPS * 2 + 1})
    except ModelBudgetExceeded as exc:
        error = f"model budget: {exc}"
    except Exception as exc:  # noqa: BLE001 - e.g. recursion limit, provider error; the draft on disk is still checked below
        error = f"{type(exc).__name__}: {str(exc)[:200]}"
    errors = validator.validate_draft(ctx.draft, planned_version=ctx.planned_version, parent_version=ctx.parent_version)
    ctx.emit("agent_finished", "improve", agent="improver", finished=ctx.finished, valid=not errors, errors=errors[:6], model_calls=budget["n"], stopped_because=error, summary=ctx.summary)
    return {"finished": ctx.finished, "valid": not errors, "errors": errors, "model_calls": budget["n"], "summary": ctx.summary, "stopped_because": error}
