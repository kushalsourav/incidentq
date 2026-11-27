"""Pure comparison of two benchmark views. Inputs are dicts built from stored runs and evaluations.

Only labeled (verified) cases can count as improved; a case that loses its score counts as regressed.
"""
from __future__ import annotations

from ..evaluation.scoring import load_scoring_config

SCORE_DROP = 5.0
# Same list the scoring config caps on, so comparisons and scores cannot disagree about what is critical.
CRITICAL = frozenset(load_scoring_config().critical_failures)


def case_view(case: dict, evaluation: dict | None) -> dict:
    if evaluation is None:
        return {"incident_id": case["incident_id"], "status": case["status"], "error": case.get("error"), "run_id": case.get("run_id"), "evaluation_id": None, "score": None,
                "verification": None, "root_cause_accuracy": None, "failures": [], "evaluator_version": None, "scoring_config_hash": None}
    metrics = {m["id"]: m["status"] for m in evaluation["metrics"]}
    return {"incident_id": case["incident_id"], "status": case["status"], "error": case.get("error"), "run_id": case.get("run_id"), "evaluation_id": evaluation["id"],
            "score": evaluation["overall_score"], "verification": evaluation["verification_status"], "root_cause_accuracy": metrics.get("root_cause_accuracy"),
            "insufficient_evidence_handling": metrics.get("insufficient_evidence_handling"), "failures": sorted({f["code"] for f in evaluation["failures"]}),
            "evaluator_version": evaluation["evaluator_version"], "scoring_config_hash": evaluation["scoring_config_hash"]}


def classify(a: dict | None, b: dict | None) -> tuple[str, list[str]]:
    if a is None or b is None or a["evaluation_id"] is None or b["evaluation_id"] is None:
        return "incomparable", ["missing evaluation on one side"]
    reasons: list[str] = []
    regressed = False
    if a["root_cause_accuracy"] == "pass" and b["root_cause_accuracy"] == "fail":
        regressed = True
        reasons.append("root-cause accuracy pass → fail")
    if a["score"] is not None and b["score"] is None:
        regressed = True
        reasons.append(f"candidate produced no score (baseline {a['score']:g})")
    new_critical = sorted(set(b["failures"]) - set(a["failures"]))
    new_critical = [c for c in new_critical if c in CRITICAL]
    if new_critical:
        regressed = True
        reasons.append("new critical failure(s): " + ", ".join(new_critical))
    if a["score"] is not None and b["score"] is not None and b["score"] <= a["score"] - SCORE_DROP:
        regressed = True
        reasons.append(f"score {a['score']:g} → {b['score']:g}")
    if regressed:
        return "regressed", reasons
    if b.get("verification") != "verified":
        return "unchanged", ["not counted as an improvement: no ground-truth label for this case"]
    improved_reasons = []
    if a["root_cause_accuracy"] == "fail" and b["root_cause_accuracy"] == "pass":
        improved_reasons.append("root-cause accuracy fail → pass")
    fixed = sorted(c for c in set(a["failures"]) - set(b["failures"]) if c in CRITICAL)
    if fixed:
        improved_reasons.append("critical failure(s) fixed: " + ", ".join(fixed))
    if a["score"] is not None and b["score"] is not None and b["score"] >= a["score"] + SCORE_DROP:
        improved_reasons.append(f"score {a['score']:g} → {b['score']:g}")
    if a["score"] is None and b["score"] is not None:
        improved_reasons.append(f"now scored ({b['score']:g})")
    if improved_reasons:
        return "improved", improved_reasons
    return "unchanged", []


def compare(baseline: dict, candidate: dict) -> dict:
    """baseline/candidate: {"id", "agent_version", "status", "cases": [case_view...]}"""
    a_cases = {c["incident_id"]: c for c in baseline["cases"]}
    b_cases = {c["incident_id"]: c for c in candidate["cases"]}
    rows = []
    for incident in sorted(set(a_cases) | set(b_cases)):
        a, b = a_cases.get(incident), b_cases.get(incident)
        outcome, reasons = classify(a, b)
        rows.append({"incident_id": incident, "outcome": outcome, "reasons": reasons, "baseline": a, "candidate": b})
    summary = {k: sum(1 for r in rows if r["outcome"] == k) for k in ("improved", "regressed", "unchanged", "incomparable")}
    warnings = []
    ev_versions = {c["evaluator_version"] for c in list(a_cases.values()) + list(b_cases.values()) if c.get("evaluator_version")}
    hashes = {c["scoring_config_hash"] for c in list(a_cases.values()) + list(b_cases.values()) if c.get("scoring_config_hash")}
    consistent = len(ev_versions) <= 1 and len(hashes) <= 1
    if not consistent:
        warnings.append("Evaluations were produced by different evaluator versions or scoring configs; scores may not be comparable.")
    models = {baseline.get("model_id"), candidate.get("model_id")}
    if len(models) > 1:
        warnings.append("The two benchmarks used different models; differences may come from the model, not the agent version.")
    if "protocol-stub" in models:
        warnings.append("A benchmark used the protocol stub, which ignores the prompt. This comparison checks mechanics only.")
    return {"baseline": {k: baseline.get(k) for k in ("id", "agent_version", "status", "model_id")},
            "candidate": {k: candidate.get(k) for k in ("id", "agent_version", "status", "model_id")},
            "cases": rows, "summary": summary, "warnings": warnings, "score_drop_threshold": SCORE_DROP, "consistent_scoring": consistent}
