"""The Repair agent: proposes, and general rules check. Nothing is executed; the outcome is a simulated plan.

It is a LangChain `create_agent` agent on the same provider chain as the improver, and it runs only after the referee marked the cause as proven. It can read, with read-only tools,
the verdict and the evidence the investigator cited, the component graph around the cause, and the metrics of the cause and its neighbours. Its only way to act is to hand in 1 to 3
proposals. `rules.py` then checks every proposal (target, evidence it read, approval), and the best one that passed becomes the plan. At most 6 model requests.
"""
from __future__ import annotations
import json
import re
from typing import Any, Callable, Literal
from langchain.agents import create_agent
from langchain.agents.middleware import AgentMiddleware, AgentState, ModelCallLimitMiddleware, hook_config
from langchain_core.messages import AIMessage, HumanMessage
from langchain_core.tools import StructuredTool
from pydantic import BaseModel, Field, ValidationError
from .. import runs_store as rs
from ..agents.llm import ModelBudgetExceeded, ProviderChatModel
from ..component_graph import load_incident_graph
from ..evidence_repo import SqliteEvidenceRepository
from ..investigator.tools import ToolError, ToolRegistry
from . import rules
Emit = Callable[..., int]
MAX_MODEL_CALLS = 8  # the free model sometimes answers with nothing at all: up to two nudges are spent before the fixed list takes over
MAX_NUDGES = 2
ACTION_TYPES = ("scale", "shift traffic", "restart", "roll back", "config change", "other")
SYSTEM_PROMPT = """You are the Repair agent of an incident-response system. The referee has already proven which component caused the incident. Propose 1 to 3 repair actions for it. Nothing you propose is run: it is shown as a simulated plan, and plain rules check every proposal afterwards.
Read first: read_verdict, read_graph and read_metrics (one component at a time: the cause or a component connected to it). Then call propose_repairs exactly once.
Each proposal needs: the action in a plain sentence (for example "Scale payforadoption from 2 to 4 tasks"), its type, the target component (the proven cause, or one directly connected to it), why (one or two sentences) with the evidence ids that support it (ids that read_verdict, read_graph or read_metrics gave you, copied exactly), whether it can be undone, risk 1 (safe) to 5, cost 1 (cheap) to 5, the blast radius (component, service or everything), and what to watch to know it worked (latency, errors or availability).
Prefer actions that can be undone and that touch only the component. Say what the evidence shows, not what you assume. Do not mention datasets, labels or anything you were not given."""
class Proposal(BaseModel):
    action: str = Field(min_length=8, max_length=200)
    action_type: Literal["scale", "shift traffic", "restart", "roll back", "config change", "other"]
    target: str = Field(min_length=1, max_length=200)
    why: str = Field(min_length=8, max_length=420)
    evidence_ids: list[str] = Field(default_factory=list, max_length=8)
    reversible: bool
    risk: int = Field(ge=1, le=5)
    cost: int = Field(ge=1, le=5)
    blast_radius: Literal["component", "service", "everything"]
    success_check: Literal["latency", "errors", "availability"]
class Proposals(BaseModel):
    proposals: list[Proposal] = Field(min_length=1, max_length=3)
def component_kind(name: str) -> str:
    """What kind of thing a PetShop component is, from its name (ECS container, Lambda function, database, load balancer ...)."""
    n = name.lower()
    m = re.search(r"_aws::([a-z]+::[a-z]+)", n)
    if m:
        return {"ecs::container": "ECS container", "ecs::fargate": "ECS service (Fargate)", "lambda::function": "Lambda function", "sqs::queue": "message queue", "apigateway::stage": "API gateway stage"}.get(m.group(1), m.group(1).replace("::", " "))
    if "::sql" in n or "rds" in n or "database" in n:
        return "database"
    if "elb" in n or "loadbalancer" in n:
        return "load balancer"
    return "client" if n.endswith("_client") else "remote endpoint" if n.endswith("_remote") else "service"
def _neighbours(incident_id: str, cause: str) -> set[str]:
    g = load_incident_graph(incident_id)
    if not g:
        return set()
    return {s for s, d in g["edges"] if d == cause} | {d for s, d in g["edges"] if s == cause}
def _investigator_ids(run_id: str | None) -> tuple[set[str], set[str]]:
    """(ids the investigator read in its run, ids its answer cited)."""
    if not run_id:
        return set(), set()
    run = rs.get_run(run_id) or {}
    read = {i for s in rs.list_steps(run_id) for i in (s.get("returned_evidence_ids") or [])}
    a = run.get("answer") or {}
    cited = set(a.get("root_cause_evidence_ids") or []) | {i for c in a.get("claims") or [] for i in c.get("evidence_ids") or []}
    return read, cited
class NudgeUntilProposed(AgentMiddleware):
    """After a model call: when the reply has no tool call (an empty reply, or only text) and nothing was handed in yet, ask once more for the next tool call, up to MAX_NUDGES times."""
    def __init__(self, out: dict, emit: Emit):
        super().__init__()
        self.out, self.emit, self.nudges = out, emit, 0
    @hook_config(can_jump_to=["model"])
    def after_model(self, state: AgentState, runtime) -> dict[str, Any] | None:
        last = state["messages"][-1] if state["messages"] else None
        if not isinstance(last, AIMessage) or last.tool_calls or self.out.get("proposals") or self.nudges >= MAX_NUDGES:
            return None
        self.nudges += 1
        self.emit("agent_step", "repair_plan", agent="repair", middleware=True, sentence=f"The model answered without calling a tool, so it was asked again ({self.nudges} of {MAX_NUDGES}).")
        return {"messages": [HumanMessage(content="Continue: call a tool. Read the verdict, the graph and the metrics if you have not, then call propose_repairs with 1 to 3 proposals.")], "jump_to": "model"}
def propose(plan: dict, evaluation: dict | None, verdict_text: str, provider, emit: Emit) -> dict:
    """Returns {"ok": bool, "checked": [...], "model_calls": n, "error": str | None, "read": int}. `ok` is False when no usable proposal came back (the caller then uses the fixed list)."""
    incident_id, cause = plan["incident_id"], plan["component"]
    run_id = (evaluation or {}).get("run_id")
    read_by_investigator, cited = _investigator_ids(run_id)
    read_ids: set[str] = set(read_by_investigator) | set(cited)  # what the investigator read; the tools below add what the repair agent reads
    neighbours = _neighbours(incident_id, cause)
    registry = ToolRegistry(incident_id, SqliteEvidenceRepository(), ["compare_windows", "component_neighbors"])
    out: dict[str, Any] = {}
    def read_verdict() -> str:
        """The verdict and what the investigator cited: the proven cause, what kind of component it is, and the evidence ids the investigator cited."""
        return json.dumps({"verdict": verdict_text, "proven_cause": cause, "component_kind": component_kind(cause), "cited_evidence_ids": sorted(cited)[:20], "note": "The cause is proven by the referee."})
    def read_graph() -> str:
        """The components directly connected to the proven cause in the recorded component graph, with the evidence id of each recorded edge."""
        try:
            r = registry.execute("component_neighbors", {"component": cause})
        except ToolError as exc:
            return json.dumps({"error": str(exc)[:200]})
        read_ids.update(r.evidence_ids)
        return json.dumps({"component": cause, "upstream": r.data.get("upstream", []), "downstream": r.data.get("downstream", []), "edges": r.data.get("edges", [])[:20],
                           "kinds": {n: component_kind(n) for n in (r.data.get("upstream", []) + r.data.get("downstream", []))[:20]}})
    def read_metrics(component: str, metric: str = "latency") -> str:
        """Before-and-during numbers for one component's metrics (for example metric 'latency' or 'availability'). The component must be the proven cause or one directly connected to it."""
        if component != cause and component not in neighbours:
            return json.dumps({"error": "Only the proven cause and the components connected to it can be read."})
        try:
            r = registry.execute("compare_windows", {"component": component, "metric": metric})
        except ToolError as exc:
            return json.dumps({"error": str(exc)[:200]})
        read_ids.update(r.evidence_ids)
        rows = [{k: row.get(k) for k in ("metric", "baseline", "peak", "ratio", "direction", "changed", "onset", "onset_evidence_id", "peak_evidence_id", "baseline_evidence_ids")} for row in r.data.get("rows", [])[:6]]
        return json.dumps({"component": component, "rows": rows})
    def propose_repairs(proposals: list[dict]) -> str:
        """Hand in 1 to 3 repair proposals. Call exactly once. Each item has: action, action_type, target, why, evidence_ids, reversible, risk, cost, blast_radius, success_check."""
        try:
            ok = Proposals(proposals=proposals)
        except (ValidationError, TypeError) as exc:
            return f"Rejected, fix and call again: {str(exc)[:300]}"
        out["proposals"] = [p.model_dump() for p in ok.proposals]
        return "Recorded."
    tools = [StructuredTool.from_function(func=f, name=f.__name__, description=(f.__doc__ or "").strip()) for f in (read_verdict, read_graph, read_metrics, propose_repairs)]
    budget = {"n": 0}
    model = ProviderChatModel(provider=provider, max_calls=MAX_MODEL_CALLS + 1, temperature=0.2, max_tokens=1400, budget=budget)
    agent = create_agent(model, tools, system_prompt=SYSTEM_PROMPT, middleware=[ModelCallLimitMiddleware(run_limit=MAX_MODEL_CALLS, exit_behavior="end"), NudgeUntilProposed(out, emit)])
    error = None
    try:
        agent.invoke({"messages": [HumanMessage(content=f"The proven cause is {cause} ({component_kind(cause)}). Propose how to repair it.")]}, {"recursion_limit": 24})
    except ModelBudgetExceeded as exc:
        error = f"model budget: {exc}"
    except Exception as exc:  # noqa: BLE001 - recorded, and the caller falls back to the fixed list
        error = f"{type(exc).__name__}: {str(exc)[:200]}"
    if not out.get("proposals"):
        return {"ok": False, "checked": [], "model_calls": budget["n"], "error": error or f"The repair agent handed in no proposal after {budget['n']} model request{'s' if budget['n'] != 1 else ''}.", "read": len(read_ids)}
    checked = rules.check(out["proposals"], cause=cause, neighbours=neighbours, read_ids=read_ids)
    return {"ok": True, "checked": checked, "model_calls": budget["n"], "error": error, "read": len(read_ids)}
def assemble(plan: dict, result: dict) -> dict:
    """The rule-based plan with the agent's checked proposals on top: the best proposal that passed the rules is the action. `plan` already has the proven cause,
    the expected effect on each service and the success checks (limits from each service's own earlier readings), which do not depend on the action."""
    checked = result["checked"]
    usable = [p for p in checked if p["status"] != "rejected"]
    chosen = usable[0] if usable else None
    def as_action(p: dict, n: int) -> dict:
        reason = ", ".join([("it can be undone" if p["reversible"] else "it cannot be undone"), f"cost {p['cost']} of 5", f"risk {p['risk']} of 5", f"it touches the {rules.BLAST_TO_CATALOG[p['blast_radius']]}"]).capitalize() + "."
        return {"id": f"agent_{n}", "title": p["action"], "cost": p["cost"], "risk": p["risk"], "blast_radius": rules.BLAST_TO_CATALOG[p["blast_radius"]], "reversible": p["reversible"],
                "needs_approval": p["status"] == "needs_approval", "description": p["why"], "target": p["target"], "reason": reason, "action_type": p["action_type"], "evidence_ids": p["evidence_ids"]}
    action = as_action(chosen, checked.index(chosen)) if chosen else None
    gate = rules.gate_for(chosen, checked)
    alternatives = [as_action(p, checked.index(p)) for p in usable[1:3]]
    skipped = [{"id": f"agent_{i}", "title": p["action"], "reason": " ".join(p["broken"])} for i, p in enumerate(checked) if p["status"] == "rejected"]
    return {**plan, "source": "agent", "action": action, "alternatives": alternatives, "skipped": skipped, "gate": gate, "model_calls": result["model_calls"],
            "proposals": [{**p, "id": f"agent_{i}"} for i, p in enumerate(checked)], "evidence_read": result["read"],
            "rules_note": "The repair agent proposed. Plain rules checked every proposal. Nothing is executed."}
