"""Repair planning by rules. No model is called here.

Only the component the referee marked as the proven cause can be repaired. Actions are ranked: reversible first, then lowest cost, then lowest risk.
The expected status of each service is `healthy` only for the proven cause and for services recorded as depending on it that changed after it. Every other service is `unknown`.
The gate then decides whether the action may run, needs a person, or is blocked.
"""
from __future__ import annotations
import re
from datetime import datetime
from .. import health as health_mod
from ..component_graph import load_incident_graph
from ..evaluation.labels import load_label
from ..store import connect
from .catalog import CATALOG, Action

HOLD_MINUTES = 10
LATENCY_HEADROOM = 1.25


def pretty(service: str) -> str:
    return re.sub(r"[_-]+", " ", re.sub(r"_AWS::.*$", "", service))


def proven_component(incident_id: str, evaluation: dict | None) -> tuple[str | None, str | None]:
    """(component, reason it is missing). Proven means the referee verified the answer against a known cause and the root-cause check passed."""
    from ..store import get_incident
    if ((get_incident(incident_id) or {}).get("source_kind")) == "public-report":
        return None, "This is the provider's system, not yours. IncidentIQ makes no repair suggestion for a public outage."
    if not evaluation:
        return None, "Root cause not proven: there is no judged answer."
    if evaluation.get("verification_status") != "verified":
        return None, "Root cause not proven: this case has no known cause to check against, so the referee cannot prove one."
    status = {m["id"]: m["status"] for m in evaluation.get("metrics", [])}.get("root_cause_accuracy")
    if status != "pass":
        return None, "Root cause not proven: the referee did not accept the diagnosis."
    label = load_label(evaluation.get("incident_id") or incident_id)
    comp = label.root_cause.component if label and label.root_cause else None
    return (comp, None) if comp else (None, "Root cause not proven: no component was marked.")


def _has_deploy(incident_id: str, service: str) -> bool:
    with connect() as conn:
        row = conn.execute("SELECT 1 FROM evidence WHERE incident_id=? AND service=? AND (kind='change' OR lower(message) LIKE '%deploy%') LIMIT 1", (incident_id, service)).fetchone()
    return row is not None


def _callers(graph: dict | None, comp: str) -> set[str]:
    """Services recorded as depending on `comp`, directly or through other services (edges are used as recorded: source depends on target)."""
    if not graph:
        return set()
    rev: dict[str, set[str]] = {}
    for s, d in graph["edges"]:
        rev.setdefault(d, set()).add(s)
    seen, todo = set(), [comp]
    while todo:
        for s in rev.get(todo.pop(), ()):
            if s not in seen and s != comp:
                seen.add(s)
                todo.append(s)
    return seen


def rank(actions: list[tuple[Action, str]]) -> list[tuple[Action, str]]:
    return sorted(actions, key=lambda a: (not a[0].reversible, a[0].cost, a[0].risk, a[0].id))


def applicable(incident_id: str, comp: str, entry: dict | None, graph: dict | None) -> tuple[list[tuple[Action, str]], list[dict]]:
    ok: list[tuple[Action, str]] = []
    skipped: list[dict] = []
    latency = bool(entry and entry.get("kind") == "latency")
    for a in CATALOG.values():
        why = None
        if a.id == "rollback_last_deploy" and not _has_deploy(incident_id, comp):
            why = "No deploy is recorded for this component."
        elif a.id == "shift_traffic_away" and not _callers(graph, comp):
            why = "No recorded caller to move away."
        elif a.id == "raise_timeout" and not (entry and entry.get("kind") == "availability"):
            why = "It only helps when callers are failing on timeouts, which shows as lost availability."
        (skipped.append({"id": a.id, "title": a.title, "reason": why}) if why else ok.append((a, _reason(a, latency))))
    return rank(ok), skipped


def _reason(a: Action, latency: bool) -> str:
    bits = [("it can be undone" if a.reversible else "it cannot be undone"), f"cost {a.cost} of 5", f"risk {a.risk} of 5", f"it touches the {a.blast_radius}"]
    return ", ".join(bits).capitalize() + "."


def gate(plan: dict) -> dict:
    """Allowed only for a proven cause, an action on that component, and an action that can be undone. A risk of 4 or more, or a blast radius beyond the component, needs a person."""
    reasons: list[str] = []
    a = plan.get("action")
    if not plan.get("proven"):
        reasons.append(plan.get("not_proven_reason") or "Root cause not proven.")
    if a is None:
        if plan.get("proven"):
            reasons.append("No action in the catalogue applies.")
    else:
        if a["target"] != plan.get("component"):
            reasons.append("The action does not target the proven cause.")
        if not a["reversible"]:
            reasons.append("Action can't be undone.")
    if reasons:
        return {"result": "blocked", "reasons": reasons}
    assert a is not None
    ask = []
    if a["risk"] >= 4:
        ask.append(f"Risk is {a['risk']} of 5.")
    if a["blast_radius"] != "component":
        ask.append(f"It reaches beyond the component (the {a['blast_radius']}).")
    if ask or a["needs_approval"]:
        return {"result": "needs_approval", "reasons": ask or ["The catalogue marks this action for approval."]}
    return {"result": "allowed", "reasons": ["Root cause proven, the action targets it and can be undone, and its risk is low."]}


def _minutes(a: str | None, b: str | None) -> float | None:
    try:
        return (datetime.fromisoformat((b or "").replace("Z", "+00:00")) - datetime.fromisoformat((a or "").replace("Z", "+00:00"))).total_seconds() / 60
    except ValueError:
        return None


def plan_repair(incident_id: str, evaluation: dict | None, snapshot: dict | None = None, at: str | None = None) -> dict:
    snap = snapshot or health_mod.compute(incident_id, at)
    services = {s["service"]: s for s in snap["services"]}
    comp, why_not = proven_component(incident_id, evaluation)
    if comp is not None:  # labels are lower-cased; use the name the data uses
        comp = next((n for n in services if n.lower() == comp.lower()), comp)
    base = {"incident_id": incident_id, "proven": comp is not None, "component": comp, "not_proven_reason": why_not, "health_counts": snap["counts"],
            "label": "Simulated on a dataset replay: no real system was changed, and no recovery is claimed.", "hold_minutes": HOLD_MINUTES}
    if comp is None:
        plan = {**base, "action": None, "alternatives": [], "skipped": [], "expected": [], "success_checks": []}
        plan["gate"] = gate(plan)
        return plan
    entry = services.get(comp)
    graph = load_incident_graph(incident_id)
    ranked, skipped = applicable(incident_id, comp, entry, graph)
    top = ranked[0] if ranked else None
    action = {**top[0].as_dict(), "target": comp, "reason": top[1]} if top else None
    alts = [{**a.as_dict(), "target": comp, "reason": r} for a, r in ranked[1:3]]
    callers = _callers(graph, comp)
    cause_changed = entry.get("first_changed_at") if entry else None
    expected = []
    for name, s in services.items():
        if name != comp and s["status"] == "healthy":
            continue
        if name == comp:
            expect, reason = "healthy", f"This is the proven cause. {action['title'] if action else 'A repair'} acts on it directly."
        elif name in callers and cause_changed and s["first_changed_at"] and s["first_changed_at"] > cause_changed:
            expect, reason = "healthy", f"It is recorded as depending on {pretty(comp)} and it changed after it did."
        elif name in callers:
            expect, reason = "unknown", f"Unknown: needs its own check. It depends on {pretty(comp)}, but it did not change after it."
        else:
            expect, reason = "unknown", f"Unknown: needs its own check. No recorded dependency ties it to {pretty(comp)}."
        expected.append({"service": name, "current_status": s["status"], "expected_status": expect, "reason": reason, "evidence_ids": s["evidence_ids"][:4]})
    expected.sort(key=lambda e: (e["expected_status"] != "healthy", e["service"] != comp, e["service"]))
    checks = []
    for e in expected:
        if e["expected_status"] != "healthy":
            continue
        s = services[e["service"]]
        if s["baseline_max"] is None:
            continue
        if s["kind"] == "latency":
            limit = s["baseline_max"] * LATENCY_HEADROOM * 1000
            checks.append({"service": e["service"], "metric": s["metric"], "text": f"{pretty(e['service'])} {s['metric'].replace('.', ' ')} under {limit:.0f} ms for {HOLD_MINUTES} minutes"})
        elif s["kind"] == "availability":
            checks.append({"service": e["service"], "metric": s["metric"], "text": f"{pretty(e['service'])} {s['metric'].replace('.', ' ')} back to {s['baseline_min']:.2f} or above for {HOLD_MINUTES} minutes"})
    plan = {**base, "action": action, "alternatives": alts, "skipped": skipped, "expected": expected, "success_checks": checks,
            "first_change_to_cause_minutes": _minutes(snap.get("first_changed_at"), cause_changed)}
    plan["gate"] = gate(plan)
    return plan
