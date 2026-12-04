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
from langchain.agents import create_agent
from langchain.agents.middleware import AgentMiddleware, AgentState, ModelCallLimitMiddleware, ToolCallLimitMiddleware, hook_config
from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
from langchain_core.tools import StructuredTool
from .. import runs_store as rs
from ..evaluation import service as evaluation_service
from ..improvement import benchmark, compare as cmp, proposals, versions
from ..improvement.data_type import data_type, lacks_metric_tools
TOOL_DATA = {
    "search_evidence": "searches log lines and events (reads logs)", "get_evidence": "opens one evidence row", "list_services": "lists the components that have data",
    "service_summary": "summarises one component's logs and metrics (reads both)", "rank_metric_changes": "ranks which metric series changed most (reads metrics only)",
    "compare_windows": "compares one component's metrics before and after a time (reads metrics only)", "component_neighbors": "the components connected to one component (reads the graph)",
}
from ..investigator import tool_specs
from ..investigator.tools import ToolError, ToolRegistry
from ..orchestrator import validator
from ..store import get_evidence, get_incident
from .llm import ModelBudgetExceeded, ProviderChatModel

Emit = Callable[..., int]
MAX_TOOL_CALLS = 25
MAX_MODEL_CALLS = 20
MAX_EMPTY_NUDGES = 3  # the free model often answers with nothing: three nudges before the attempt ends
REMIND_AFTER_TOOL_CALLS = 4
KEEP_FULL_TOOL_RESULTS = 3
CONDENSED_CHARS = 360
MAX_DRAFT_WRITE_BYTES = 30000

SYSTEM_PROMPT = """You are the Improver agent of an incident-investigation system. Your job: write the NEXT version of the investigator agent so that it fails less often on the failure patterns you can observe.

How to work:
1. Call list_failures to see how the current version did on DEVELOPMENT cases (failure codes and metric results only). Look for patterns across cases, not one case.
1b. Each failing case says what data it had (data_type: metrics only, logs only, or both), the tools the version called (tools_called) and the tools it has (tools_available). available_tools says what every built-in tool reads. BEFORE you change wording or limits, check whether the failures come from MISSING TOOLS: for example, cases with metrics-only data and a version with no metric tools can only fail. Then the first change is to add the right built-in tools to "tools" in investigator.json (any name in available_tools), or a tool spec.
2. Call get_run_trace and get_evaluation on one or two failing runs to see what the investigator did and which check failed. Use get_evidence to look at rows it cited or missed.
3. Call read_version for the parent version and list_primitives to see which tool primitives exist.
4. Decide on a SMALL change. Prefer, in this order: a clearer instruction in system.md, an adjusted limit, a new declarative tool spec that makes a repeated, useful lookup one call. Do not rewrite the whole prompt. Do not copy case ids, titles, component names of one case, or any expected answer into the files: the instructions must be general.
5. A draft already exists: it is a copy of the parent version, so it always loads. Call read_draft to see it, then change it with write_draft (files: investigator.json, system.md, CHANGE_SPEC.md and optional tools/<name>.json). In investigator.json keep "version" as it is; if you add tool specs, list them in "tool_specs": ["tools/<name>.json", ...]. Built-in tool names in "tools" must come from available_tools. A tool spec is JSON over the primitives only; it is never executed as code. Fill in every heading of CHANGE_SPEC.md; leaving the template text is rejected.
6. For each tool spec call dry_run_tool_spec on a development case and read the output. Then call validate_draft. Fix every error it lists and validate again.
7. When validate_draft returns no errors, call finish with a one-paragraph summary.
Work quickly: list_failures already gives a digest, so call get_run_trace at most twice. If you have not written the draft after a few steps, write it.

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
    stopped_because: str | None = None
    nudges: int = 0
    reminded_at: int = -10
    notes: list[str] = field(default_factory=list)
    cases: list[dict] = field(default_factory=list)  # a shift: the banked failures, as {incident_id, run_id, evaluation_id}. They may be read although their source is held out; evaluations stay sanitized.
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
    return list(dict.fromkeys(proposals.labeled_incidents("catalog", "dev") + proposals.labeled_incidents("confirmed")))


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


def _show_draft(ctx: ImproverContext, written: list[str]) -> None:
    """Tells the screen what the draft says now: the change description as written, and how the instructions and the settings differ from the parent. The model answers in whole messages, so the draft appears
    each time it is written, not token by token."""
    import difflib
    try:
        spec = (ctx.draft / "CHANGE_SPEC.md").read_text(encoding="utf-8")[:3500] if (ctx.draft / "CHANGE_SPEC.md").is_file() else ""
        parent = versions.config_for(ctx.parent_version)
        new_prompt = (ctx.draft / "system.md").read_text(encoding="utf-8") if (ctx.draft / "system.md").is_file() else parent.system_prompt
        diff = [l for l in difflib.unified_diff(parent.system_prompt.splitlines(), new_prompt.splitlines(), lineterm="", n=0) if not l.startswith(("---", "+++", "@@"))][:60]
        changed: list[str] = []
        if (ctx.draft / "investigator.json").is_file():
            new = json.loads((ctx.draft / "investigator.json").read_text(encoding="utf-8"))
            old_limits, new_limits = parent.limits.as_dict(), new.get("limits") or {}
            changed += [f"{k}: {old_limits.get(k)} \u2192 {v}" for k, v in new_limits.items() if old_limits.get(k) != v]
            added = sorted(set(new.get("tools") or []) - set(parent.tools))
            if added:
                changed.append("tools added: " + ", ".join(added))
        changed += [f"new tool: {n}" for n in written if n.startswith("tools/")]
    except Exception:  # noqa: BLE001 - showing the draft must never stop the agent
        return
    ctx.emit("draft_written", "improve", agent="improver", spec=spec, system_diff=diff, changed=changed, files=written, write=ctx.writes)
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

    allowed = {c["incident_id"] for c in ctx.cases}
    def refuse(incident_id: str) -> str | None:
        return None if incident_id in allowed and get_incident(incident_id) is not None else _dev_only(incident_id)
    def _passes(ev: dict | None, run: dict) -> bool:
        if not run.get("answer") or not ev:
            return False
        codes = {f["code"] for f in ev.get("failures", [])}
        by = {m["id"]: m["status"] for m in ev.get("metrics", [])}
        return not (codes & cmp.CRITICAL) and (by.get("root_cause_accuracy") == "pass" or by.get("insufficient_evidence_handling") == "pass")

    def list_failures() -> dict:
        """A digest of how the parent version failed on development cases: failure codes, its last tool calls, why it stopped, citation errors."""
        failing, passing = [], 0
        pcfg = versions.config_for(ctx.parent_version)
        parent_tools = list(pcfg.tools) + [s.name for s in pcfg.tool_specs]
        for inc in ([c["incident_id"] for c in ctx.cases] if ctx.cases else dev_incident_ids()):
            runs = [r for r in rs.list_runs(inc) if r["agent_config_version"] == ctx.parent_version and r["status"] in ("succeeded", "failed", "limit_reached", "timed_out")]
            if not runs:
                continue
            run = runs[0]
            evs = evaluation_service.list_evaluations(run["id"])
            ev = evs[0] if evs else None
            if not ctx.cases and _passes(ev, run):
                passing += 1
                continue
            steps = [s for s in rs.list_steps(run["id"]) if s["kind"] == "tool_call"]
            failing.append({"incident_id": inc, "run_id": run["id"], "data_type": data_type(inc), "tools_called": sorted({s["tool_name"] for s in steps if s["tool_name"]}), "tools_available": parent_tools, "evaluation_id": ev["id"] if ev else None, "stopped": run.get("failure_reason") or run["status"],
                            "answer": (run.get("answer") or {}).get("status"), "score": (ev or {}).get("overall_score"),
                            "failure_codes": sorted({f["code"] for f in (ev or {}).get("failures", [])}),
                            "failed_checks": [m["id"] for m in (ev or {}).get("metrics", []) if m["status"] == "fail"],
                            "last_tool_calls": [{"tool": s["tool_name"], "args": _short(s["arguments_json"] or "", 80), "error": _short(s["error"] or "", 80) or None} for s in steps[-5:]],
                            "tool_calls_total": len(steps), "citation_errors": len(run.get("citation_errors") or [])})
        return {"parent_version": ctx.parent_version, "failing_dev_cases": failing, "passing_dev_cases": passing, "held_out_aggregate": heldout_pass_counts(ctx.parent_version),
                "available_tools": {n: TOOL_DATA.get(n, "") for n in sorted(tool_specs.BUILTIN_TOOLS)},
                "missing_metric_tools": bool(failing) and all(f["data_type"] == "metrics only" for f in failing) and lacks_metric_tools(list(pcfg.tools), len(pcfg.tool_specs)),
                "note": "Held-out results are shown only as pass counts. Use get_run_trace on at most two failing runs."}

    def get_run_trace(run_id: str) -> dict:
        """The last 12 steps of one development run: tool calls with short arguments and results, and the final answer."""
        run = rs.get_run(run_id)
        if not run:
            return {"error": "unknown run"}
        refused = refuse(run["incident_id"])
        if refused:
            return {"error": refused}
        steps = []
        for s in [s for s in rs.list_steps(run_id) if s["kind"] != "model_turn"]:
            item = {"n": s["ordinal"], "kind": s["kind"], "tool": s["tool_name"], "args": _short(s["arguments_json"] or "", 100), "result": _short(s["result_json"] or "", 200),
                    "evidence_ids": (s["returned_evidence_ids"] or [])[:4], "error": _short(s["error"] or "", 120) or None}
            steps.append({k: v for k, v in item.items() if v})
        a = run.get("answer") or {}
        return {"run_id": run_id, "status": run["status"], "failure_reason": run.get("failure_reason"), "steps_total": len(steps), "last_steps": steps[-12:],
                "answer": {"status": a.get("status"), "summary": _short(a.get("summary") or "", 240), "root_cause": _short(a.get("root_cause") or "", 240), "claims": [_short(c.get("text"), 120) for c in a.get("claims", [])][:5]},
                "citation_errors": run.get("citation_errors", [])[:4]}

    def get_evaluation(evaluation_id: str) -> dict:
        """The judge's metric results for a development run, without any label text."""
        ev = evaluation_service.get_evaluation(evaluation_id)
        if not ev:
            return {"error": "unknown evaluation"}
        refused = refuse(ev["incident_id"])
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
        refused = refuse(row["incident_id"])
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
        refused = refuse(incident_id)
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

    def read_draft() -> dict:
        """The files in the draft folder now. The draft starts as a copy of the parent version."""
        out = {}
        if ctx.draft.is_dir():
            for f in sorted(ctx.draft.rglob("*")):
                if f.is_file():
                    out[f.relative_to(ctx.draft).as_posix()] = f.read_text(encoding="utf-8")[:6000]
        return {"files": out}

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
        _show_draft(ctx, written)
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
            (read_version, "read_version"), (read_draft, "read_draft"), (list_primitives, "list_primitives"), (dry_run_tool_spec, "dry_run_tool_spec"), (write_draft, "write_draft"),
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


# ------------------------------------------------------------------ middleware
def _note(ctx: ImproverContext, sentence: str, **data: Any) -> None:
    """Every middleware action is an event the Live screen shows as a plain sentence."""
    ctx.emit("agent_step", "improve", agent="improver", middleware=True, sentence=sentence, **data)


class NudgeWhenEmpty(AgentMiddleware):
    """After a model call: if the model returned no text and no tool call, ask it to continue instead of ending the run silently."""
    def __init__(self, ctx: ImproverContext):
        super().__init__()
        self.ctx = ctx

    @hook_config(can_jump_to=["model"])
    def after_model(self, state: AgentState, runtime) -> dict[str, Any] | None:
        last = state["messages"][-1] if state["messages"] else None
        if not isinstance(last, AIMessage) or last.tool_calls or (str(last.content or "").strip()):
            return None
        if self.ctx.finished:
            return None
        if self.ctx.nudges >= MAX_EMPTY_NUDGES:
            self.ctx.stopped_because = "model_returned_nothing"
            _note(self.ctx, "The model returned nothing again, so the agent stopped.")
            return None
        self.ctx.nudges += 1
        _note(self.ctx, f"Nudged the agent to continue after an empty reply ({self.ctx.nudges} of {MAX_EMPTY_NUDGES}).")
        return {"messages": [HumanMessage(content="Continue: call a tool. When ready, call write_draft, then validate_draft, then finish.")], "jump_to": "model"}


class WriteDraftReminder(AgentMiddleware):
    """Before a model call: after several tool calls without a draft written, remind the agent to write it."""
    def __init__(self, ctx: ImproverContext):
        super().__init__()
        self.ctx = ctx

    def before_model(self, state: AgentState, runtime) -> dict[str, Any] | None:
        calls = sum(1 for m in state["messages"] if isinstance(m, ToolMessage))
        if self.ctx.writes > 0 or calls < REMIND_AFTER_TOOL_CALLS or calls - self.ctx.reminded_at < 3:
            return None
        self.ctx.reminded_at = calls
        _note(self.ctx, f"Reminded the agent to write its draft after {calls} tool calls without one.")
        return {"messages": [HumanMessage(content="Write your draft now with write_draft, then validate_draft.")]}


class CondenseToolResults(AgentMiddleware):
    """Before a model call: shorten all but the latest tool results. Plain code, no model call, so it costs no free-model requests."""
    def __init__(self, ctx: ImproverContext):
        super().__init__()
        self.ctx = ctx
        self.done: set[str] = set()

    def before_model(self, state: AgentState, runtime) -> dict[str, Any] | None:
        tools = [m for m in state["messages"] if isinstance(m, ToolMessage)]
        old = tools[:-KEEP_FULL_TOOL_RESULTS] if len(tools) > KEEP_FULL_TOOL_RESULTS else []
        changed = []
        for m in old:
            text = str(m.content)
            if len(text) > CONDENSED_CHARS and m.id and m.id not in self.done:
                self.done.add(m.id)
                changed.append(ToolMessage(content=text[:CONDENSED_CHARS] + " ... [older result shortened]", tool_call_id=m.tool_call_id, name=m.name, id=m.id))
        if not changed:
            return None
        _note(self.ctx, f"Shortened {len(changed)} older tool result{'s' if len(changed) != 1 else ''} to keep the next request small.")
        return {"messages": changed}


STOP_WORDS = {"model_call_limit": "Model call limits exceeded", "tool_call_limit": "Tool call limit"}


def stop_reason(ctx: ImproverContext, messages: list, error: str | None) -> str:
    """One plain code for why the agent ended."""
    if ctx.finished:
        return "finished"
    if ctx.stopped_because:
        return ctx.stopped_because
    if error:
        return "model_budget" if error.startswith("model budget") else "error"
    last = str(messages[-1].content) if messages else ""
    for code, needle in STOP_WORDS.items():
        if needle.lower() in last.lower():
            return code
    return "stopped_without_finishing"


def run_improver(ctx: ImproverContext, provider, task_text: str) -> dict:
    """Runs the agent to completion. Returns {finished, valid, errors, model_calls, summary, stopped_because}."""
    budget = {"n": 0}

    def on_call(n: int, response) -> None:
        ctx.emit("agent_step", "improve", agent="improver", model_call=n, thought=_short(response.content or "", 200) if response.content else None,
                 tool_requested=response.tool_call.name if response.tool_call else None)

    model = ProviderChatModel(provider=provider, max_calls=MAX_MODEL_CALLS + 4, temperature=0.2, max_tokens=3500, budget=budget, on_call=on_call)  # hard cap above the middleware's
    middleware = [ModelCallLimitMiddleware(run_limit=MAX_MODEL_CALLS, exit_behavior="end"), ToolCallLimitMiddleware(run_limit=MAX_TOOL_CALLS, exit_behavior="end"),
                  CondenseToolResults(ctx), WriteDraftReminder(ctx), NudgeWhenEmpty(ctx)]
    agent = create_agent(model, build_tools(ctx), system_prompt=SYSTEM_PROMPT, middleware=middleware)
    ctx.emit("agent_started", "improve", agent="improver", parent=ctx.parent_version, planned=ctx.planned_version, max_tool_calls=MAX_TOOL_CALLS, max_model_calls=MAX_MODEL_CALLS)
    error, messages = None, []
    try:
        out = agent.invoke({"messages": [HumanMessage(content=task_text)]}, {"recursion_limit": (MAX_MODEL_CALLS + MAX_TOOL_CALLS) * 2 + 10})
        messages = out.get("messages", [])
    except ModelBudgetExceeded as exc:
        error = f"model budget: {exc}"
    except Exception as exc:  # noqa: BLE001 - e.g. recursion limit or provider error; the draft on disk is still checked below
        error = f"{type(exc).__name__}: {str(exc)[:200]}"
    why = stop_reason(ctx, messages, error)
    if why in ("model_call_limit", "tool_call_limit"):
        _note(ctx, "The agent reached its limit of %s and stopped." % ("model calls" if why == "model_call_limit" else "tool calls"))
    errors = validator.validate_draft(ctx.draft, planned_version=ctx.planned_version, parent_version=ctx.parent_version)
    ctx.emit("agent_finished", "improve", agent="improver", finished=ctx.finished, valid=not errors, errors=errors[:6], model_calls=budget["n"], stopped_because=why, technical=error, summary=ctx.summary)
    return {"finished": ctx.finished, "valid": not errors, "errors": errors, "model_calls": budget["n"], "summary": ctx.summary, "stopped_because": why, "technical": error}
