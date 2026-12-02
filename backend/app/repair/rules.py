"""The safety rules for repair proposals. Plain code, written once, applied to every proposal the same way. No rule is about one problem.

A proposal is checked against:
1. the cause: the target must be the proven cause or a component directly connected to it in the component graph;
2. the evidence: every proposal must cite evidence ids, and every id must be one that the investigator or the repair agent actually read in this case;
3. approval: a risk of 3 or more, a blast radius beyond the component, or an action that cannot be undone needs a person's approval.
Proposals that break rule 1 or 2 are rejected (kept, shown struck through, with the rule they broke). The rest are ordered: can be undone first, then lowest risk, then lowest cost.
Nothing is ever executed; the outcome is a simulated plan.
"""
from __future__ import annotations
from typing import Iterable
APPROVAL_RISK = 3
BLAST_TO_CATALOG = {"component": "component", "service": "service", "everything": "system"}
def check(proposals: list[dict], *, cause: str, neighbours: Iterable[str], read_ids: Iterable[str]) -> list[dict]:
    """Each proposal comes back with `status` (passed, needs_approval or rejected), `broken` (the rules it broke, in words) and `approval` (why a person must agree). Best first, rejected last."""
    near = set(neighbours) | {cause}
    read = set(read_ids)
    out: list[dict] = []
    for index, p in enumerate(proposals):
        broken: list[str] = []
        if p["target"] not in near:
            broken.append("Its target is neither the proven cause nor a component directly connected to it.")
        cited = list(p.get("evidence_ids") or [])
        if not cited:
            broken.append("It cites no evidence.")
        elif any(i not in read for i in cited):
            broken.append("It cites evidence that nobody read in this case.")
        approval: list[str] = []
        if int(p["risk"]) >= APPROVAL_RISK:
            approval.append(f"Risk is {p['risk']} of 5.")
        if p["blast_radius"] != "component":
            approval.append(f"It reaches beyond the component (the {BLAST_TO_CATALOG[p['blast_radius']]}).")
        if not p["reversible"]:
            approval.append("It cannot be undone.")
        status = "rejected" if broken else "needs_approval" if approval else "passed"
        out.append({**p, "status": status, "broken": broken, "approval": approval, "_order": index})
    out.sort(key=lambda p: (p["status"] == "rejected", not p["reversible"], int(p["risk"]), int(p["cost"]), p["_order"]))
    for p in out:
        p.pop("_order", None)
    return out
def gate_for(chosen: dict | None, checked: list[dict]) -> dict:
    """The gate result for the best proposal that passed the rules: allowed, needs a person, or blocked when every proposal broke a rule."""
    if chosen is None:
        why = sorted({b for p in checked for b in p["broken"]}) or ["The repair agent proposed nothing."]
        return {"result": "blocked", "reasons": why}
    if chosen["status"] == "needs_approval":
        return {"result": "needs_approval", "reasons": chosen["approval"]}
    return {"result": "allowed", "reasons": ["The cause is proven, the target is the cause or connected to it, the evidence was read, the action can be undone, and its risk is low."]}
