"""Read-only Phase 1 report helper (spec `submission-freeze-readiness`, task 2.7).

Builds the stop-and-report Phase1_Report for a stored v1/v2 benchmark pair and computes the promotion guard verdict by
calling the pure `versions.check_promotion`. It only reads: no activation, no rollback, no row writes, no agent config
files touched, no model request and no credential read. Promotion stays a User decision through the activation endpoint.

    python -m app.improvement.phase1 --baseline <bid> --candidate <bid> [--requests-baseline N] [--requests-candidate N]
"""
from __future__ import annotations
import argparse
import json
import sys
from . import benchmark
from . import versions

ABSTENTION_CASES = ("ctrl_insufficient", "ctrl_healthy")
PRESERVED_CASES = ("sample_checkout", "ctrl_misleading")
PHASE1_CANDIDATE = "v2"

KNOWN_INDIRECT_LEAK = {
    "kind": "incident_id_hint",
    "incident_ids": list(ABSTENTION_CASES),
    "description": "The Controlled_Dev_Suite incident ids ctrl_insufficient and ctrl_healthy name their expected outcomes and are visible "
                   "through the MCP server and the read API. The Investigator's task message carries the title and evidence count, not the id.",
    "handling": "Disclosed as a known Indirect_Leak (Requirement 10.22); stored incident, run and evaluation rows are left unchanged.",
}
DEV_SUITE_NOTE = ("Controlled_Dev_Suite result: v2 was written after failures on these cases (from a proposal built from a protocol-stub run), "
                  "so a v2 gain on these cases does not show generalization.")


def v2_better(summary: dict | None) -> bool:
    """True only when the comparison summary has at least one improved case and zero regressed and zero incomparable cases."""
    if not summary:
        return False
    return int(summary.get("improved") or 0) >= 1 and int(summary.get("regressed") or 0) == 0 and int(summary.get("incomparable") or 0) == 0


def _load(baseline_bid: str, candidate_bid: str) -> dict:
    """Stored benchmarks (as the activation endpoint loads them), their scored views and, when both completed, the comparison."""
    base, cand = benchmark.get(baseline_bid), benchmark.get(candidate_bid)
    comparison, comparison_error = None, None
    if base and cand and base["status"] == "completed" and cand["status"] == "completed":
        comparison = benchmark.comparison(base["id"], cand["id"], withhold_heldout_outcomes=False)  # the guard classifies from stored values
    else:
        comparison_error = "Comparison not available: both benchmarks must exist and be completed"
    return {"baseline": base, "candidate": cand, "baseline_view": benchmark.view(baseline_bid) if base else None,
            "candidate_view": benchmark.view(candidate_bid) if cand else None, "comparison": comparison, "comparison_error": comparison_error}


def _verdict(loaded: dict) -> dict:
    base, cand = loaded["baseline"], loaded["candidate"]
    active = versions.active_version()
    candidate_version = cand["agent_version"] if cand else PHASE1_CANDIDATE
    # No reason is supplied: a reason given only to pass `no_improvement_needs_reason` is not allowed before a User decision.
    reasons = versions.check_promotion(active, candidate_version, base, cand, loaded["comparison"], None)
    return {"active_version": active, "candidate_version": candidate_version, "reasons": reasons, "allowed": not reasons,
            "comparison_available": loaded["comparison"] is not None, "comparison_error": loaded["comparison_error"]}


def guard_verdict(baseline_bid: str, candidate_bid: str) -> dict:
    """Loads both stored benchmarks and their comparison, then calls `versions.check_promotion` directly. Never activates."""
    return _verdict(_load(baseline_bid, candidate_bid))


def _result_kind(bm: dict | None) -> str:
    if not bm:
        return "not run"
    return "Stub_Run" if bm.get("model_id") in versions.STUB_MODEL_IDS or bm.get("provider") == "scripted" else "real-model"


def _benchmark_summary(bm: dict | None, view: dict | None, requests_used: int | None) -> dict | None:
    if not bm:
        return None
    cases = (view or bm)["cases"]
    return {"id": bm["id"], "agent_version": bm["agent_version"], "agent_config_hash": bm.get("agent_config_hash"), "status": bm["status"],
            "error": bm.get("error"), "result_kind": _result_kind(bm), "provider": bm.get("provider"), "model_id": bm.get("model_id"),
            "served_models": bm.get("served_models", []), "model_verification_id": bm.get("model_verification_id"),
            "model_snapshot_names": bm.get("model_endpoints", []), "suite": bm.get("suite"), "split": bm.get("split"),
            "created_at": bm.get("created_at"), "finished_at": bm.get("finished_at"), "requests_used": requests_used,
            "cases": [{"incident_id": c["incident_id"], "status": c["status"], "error": c.get("error"), "run_id": c.get("run_id"),
                       "evaluation_id": c.get("evaluation_id")} for c in cases]}


def _side(view: dict | None, incident: str) -> dict | None:
    case = next((c for c in (view or {}).get("cases", []) if c["incident_id"] == incident), None)
    if case is None:
        return None
    from .. import runs_store as rs
    run = rs.get_run(case["run_id"]) if case.get("run_id") else None
    answer = (run or {}).get("answer") or {}
    return {"case_status": case["status"], "error": case.get("error"), "run_id": case.get("run_id"), "evaluation_id": case.get("evaluation_id"),
            "run_status": (run or {}).get("status"), "failure_reason": (run or {}).get("failure_reason"),
            "answer_status": answer.get("status"), "root_cause_claimed": answer.get("status") == "diagnosed" if answer else None,
            "root_cause_accuracy": case.get("root_cause_accuracy"), "insufficient_evidence_handling": case.get("insufficient_evidence_handling"),
            "critical_failures": sorted(set(case.get("failures") or []) & benchmark.cmp.CRITICAL), "overall_score": case.get("score")}


def _case_results(loaded: dict, incidents: tuple[str, ...], preserved: bool) -> list[dict]:
    out = []
    for incident in incidents:
        a, b = _side(loaded["baseline_view"], incident), _side(loaded["candidate_view"], incident)
        row = {"incident_id": incident, "baseline": a, "candidate": b}
        if preserved:
            kept = None if b is None or b["evaluation_id"] is None else b["root_cause_accuracy"] == "pass"
            row["candidate_kept_root_cause_pass"] = kept
            row["flag_regression"] = kept is False
        out.append(row)
    return out


def _values(views: list[dict | None], key: str) -> list[str]:
    return sorted({c[key] for v in views if v for c in v["cases"] if c.get(key)})


def build_report(baseline_bid: str, candidate_bid: str, requests_used: dict | None = None) -> dict:
    """Assembles the Phase1_Report fields from stored rows. `requests_used` ({"baseline": n, "candidate": n}) comes from the
    Free_Request_Allowance counter read before and after each benchmark; it is not stored in the database."""
    requests_used = requests_used or {}
    loaded = _load(baseline_bid, candidate_bid)
    verdict = _verdict(loaded)
    base, cand, comp = loaded["baseline"], loaded["candidate"], loaded["comparison"]
    views = [loaded["baseline_view"], loaded["candidate_view"]]

    incomplete = []
    for label, bid, bm in (("baseline", baseline_bid, base), ("candidate", candidate_bid, cand)):
        if bm is None:
            incomplete.append(f"{label} benchmark {bid} not found")
        elif bm["status"] != "completed":
            incomplete.append(f"{label} benchmark {bid} status {bm['status']}" + (f" ({bm['error']})" if bm.get("error") else ""))
    snapshots_equal = None
    if base and cand:
        snapshots_equal = list(base.get("model_endpoints") or []) == list(cand.get("model_endpoints") or [])
        if not snapshots_equal:
            incomplete.append("model snapshot names differ between the benchmarks: pair not comparable")
    if comp is None:
        incomplete.append("comparison not recorded")

    better = v2_better(comp["summary"]) if comp else False
    if comp is None:
        statement = "No comparison was recorded; no outcome is stated."
    elif better:
        statement = f"Measured: {comp['summary']['improved']} improved, 0 regressed, 0 incomparable, {comp['summary']['unchanged']} unchanged."
    else:
        s = comp["summary"]
        statement = (f"Measured: {s['improved']} improved, {s['regressed']} regressed, {s['incomparable']} incomparable, {s['unchanged']} unchanged. "
                     "v2 is not described as better.")

    return {
        "report": "Phase1_Report",
        "read_only": True,
        "baseline": _benchmark_summary(base, loaded["baseline_view"], requests_used.get("baseline")),
        "candidate": _benchmark_summary(cand, loaded["candidate_view"], requests_used.get("candidate")),
        "baseline_benchmark_id": baseline_bid,
        "candidate_benchmark_id": candidate_bid,
        "run_ids": _values(views, "run_id"),
        "evaluation_ids": _values(views, "evaluation_id"),
        "model_ids": sorted({bm["model_id"] for bm in (base, cand) if bm and bm.get("model_id")}),
        "model_snapshot_names": {"baseline": (base or {}).get("model_endpoints"), "candidate": (cand or {}).get("model_endpoints"), "equal": snapshots_equal},
        "evaluator_versions": _values(views, "evaluator_version"),
        "scoring_config_hashes": _values(views, "scoring_config_hash"),
        "per_case_outcomes": [{"incident_id": r["incident_id"], "outcome": r["outcome"], "reasons": r["reasons"]} for r in comp["cases"]] if comp else None,
        "comparison_summary": comp["summary"] if comp else None,
        "comparison_warnings": comp["warnings"] if comp else None,
        "consistent_scoring": comp["consistent_scoring"] if comp else None,
        "abstention_cases": _case_results(loaded, ABSTENTION_CASES, preserved=False),
        "preserved_cases": _case_results(loaded, PRESERVED_CASES, preserved=True),
        "guard": verdict,
        "v2_better": better,
        "outcome_statement": statement,
        "incomplete_steps": incomplete,
        "requests_used": {"baseline": requests_used.get("baseline"), "candidate": requests_used.get("candidate"),
                          "source": "Free_Request_Allowance counter before and after each benchmark (not stored in the database)"},
        "suite_note": DEV_SUITE_NOTE,
        "known_indirect_leaks": [KNOWN_INDIRECT_LEAK],
        "promotion_action": f"None taken. Awaiting an explicit User decision; active version stays {verdict['active_version']}.",
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.improvement.phase1", description="Print the read-only Phase1_Report as JSON.")
    parser.add_argument("--baseline", required=True, help="baseline (v1) benchmark id")
    parser.add_argument("--candidate", required=True, help="candidate (v2) benchmark id")
    parser.add_argument("--requests-baseline", type=int, default=None, help="free-model requests used by the baseline benchmark (counter before/after)")
    parser.add_argument("--requests-candidate", type=int, default=None, help="free-model requests used by the candidate benchmark (counter before/after)")
    args = parser.parse_args(argv)
    from ..store import db_path
    if not db_path().is_file():
        # connect() would create an empty database; a report helper must not create or change anything.
        print(json.dumps({"error": f"database not found: {db_path()}"}), file=sys.stderr)
        return 2
    report = build_report(args.baseline, args.candidate, {"baseline": args.requests_baseline, "candidate": args.requests_candidate})
    print(json.dumps(report, indent=2, default=str))
    return 0


if __name__ == "__main__":
    sys.exit(main())
