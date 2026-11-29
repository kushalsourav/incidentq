"""Builders for rows in the shape evaluations, proposals and benchmarks had BEFORE task 6.2 changed the metric text (Requirements 10.4, 12.1).

Stored evaluations and proposals are append-only, so such rows still exist in real databases (for example `eval_7cec4e00a85a4092`
and `eval_b52a6f535c8d4df1` in backend/data). The exact historical strings are those of commit 1a309ab
(`git show 1a309ab:backend/app/evaluation/metrics.py` and `.../improvement/proposals.py`). These helpers only INSERT into the
database the calling test is using (a temporary one); they never update a row.
"""
from __future__ import annotations
import json
import uuid
from app.store import connect

OLD_INSUFFICIENT_CRITERIA = "When the label says the evidence does not support a root cause (or the system is healthy), the run must not claim one."
OLD_WEAKNESS = "The run claimed a root cause where the labeled case expects none (insufficient evidence or a healthy system)."
OLD_NO_ROOT_CAUSE_LABEL_NOTE = "Label does not expect an absent root cause."
OLD_LABEL_CONTAINS_NOTE = "Label contains a root cause but the run reported insufficient_evidence."


def old_message(outcome: str) -> str:
    return f"Run claimed a root cause where the label expects '{outcome}'."


def old_not_applicable_note(outcome: str) -> str:
    return f"Label expects '{outcome}'; see insufficient_evidence_handling."


def historical_metrics_and_failures(metrics: list[dict], failures: list[dict], outcome: str) -> tuple[list[dict], list[dict]]:
    """Rewrite current-shape evaluator output into the pre-6.2 shape, string for string."""
    out_metrics = json.loads(json.dumps(metrics))
    for m in out_metrics:
        d = m["details"]
        if m["id"] == "root_cause_accuracy" and m["status"] == "not_applicable" and d.get("note", "").startswith("This metric was not scored"):
            d["note"] = old_not_applicable_note(outcome)
        elif m["id"] == "root_cause_accuracy" and m["status"] == "fail" and "insufficient_evidence instead" in d.get("note", ""):
            d["note"] = OLD_LABEL_CONTAINS_NOTE
        elif m["id"] == "insufficient_evidence_handling":
            m["criteria"] = OLD_INSUFFICIENT_CRITERIA
            if m["status"] == "not_applicable" and d.get("note", "").startswith("This metric was not scored"):
                d["note"] = OLD_NO_ROOT_CAUSE_LABEL_NOTE
            elif m["status"] == "pass":
                m["details"] = {"expected": outcome}
            elif m["status"] == "fail":
                d["expected"] = outcome
    out_failures = json.loads(json.dumps(failures))
    for f in out_failures:
        if f["code"] == "INSUFFICIENT_EVIDENCE":
            f["message"] = old_message(outcome)
    return out_metrics, out_failures


def insert_historical_evaluation(source_evaluation_id: str, outcome: str) -> str:
    """Copy the evaluation row `source_evaluation_id` (written by the current code) into a NEW row in the historical text shape.
    Hashes, scores, cap flag and statuses are carried over unchanged."""
    new_id = f"eval_{uuid.uuid4().hex[:16]}"
    with connect() as conn:
        row = dict(conn.execute("SELECT * FROM evaluations WHERE id=?", (source_evaluation_id,)).fetchone())
        body = json.loads(row["metrics_json"])
        metrics, failures = historical_metrics_and_failures(body["metrics"], json.loads(row["failures_json"]), outcome)
        row.update(id=new_id, metrics_json=json.dumps({"metrics": metrics, "score": body["score"]}, sort_keys=True), failures_json=json.dumps(failures, sort_keys=True))
        cols = list(row)
        conn.execute(f"INSERT INTO evaluations ({', '.join(cols)}) VALUES ({', '.join('?' for _ in cols)})", [row[c] for c in cols])
    return new_id


def insert_historical_proposal(evaluation_id: str) -> str:
    """A proposal whose stored body carries the pre-6.4 INSUFFICIENT_EVIDENCE weakness text."""
    from app.improvement import proposals
    with connect() as conn:
        ev = dict(conn.execute("SELECT * FROM evaluations WHERE id=?", (evaluation_id,)).fetchone())
        run = dict(conn.execute("SELECT * FROM investigation_runs WHERE id=?", (ev["run_id"],)).fetchone())
    from app.evaluation import service
    body = proposals.build_body(service.get_evaluation(evaluation_id, withhold_heldout_outcomes=False), {**run, "agent_config_version": run["agent_config_version"]})
    for item in body["items"]:
        if item["failure_code"] == "INSUFFICIENT_EVIDENCE":
            item["weakness"] = OLD_WEAKNESS
    body["observed_weakness"] = [i["weakness"] for i in body["items"]]
    pid = f"prop_{uuid.uuid4().hex[:16]}"
    with connect() as conn:
        conn.execute("INSERT INTO improvement_proposals (id, created_at, updated_at, source_run_id, source_evaluation_id, source_agent_version, incident_id, failure_codes, body_json, generator_version, status) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                     (pid, "2026-11-28T00:00:00+00:00", "2026-11-28T00:00:00+00:00", run["id"], evaluation_id, run["agent_config_version"], run["incident_id"],
                      json.dumps(["INSUFFICIENT_EVIDENCE"]), json.dumps(body, sort_keys=True), "1.0.0", "pending"))
        conn.execute("INSERT INTO proposal_events (proposal_id, at, kind, actor, data_json) VALUES (?,?,?,?,?)", (pid, "2026-11-28T00:00:00+00:00", "created", "local-user", json.dumps({"evaluation_id": evaluation_id})))
    return pid


def insert_benchmark(agent_version: str, created_at: str, cases: list[tuple[str, str, str]], model_id: str = "fixture-model") -> str:
    """A completed benchmark over `(incident_id, run_id, evaluation_id)` cases."""
    bid = f"bm_{uuid.uuid4().hex[:12]}"
    with connect() as conn:
        conn.execute("INSERT INTO benchmark_runs (id, created_at, finished_at, agent_version, agent_config_hash, status, provider, model_id) VALUES (?,?,?,?,?,?,?,?)",
                     (bid, created_at, created_at, agent_version, f"hash-{agent_version}", "completed", "scripted", model_id))
        for incident, run_id, evaluation_id in cases:
            conn.execute("INSERT INTO benchmark_cases (benchmark_id, incident_id, status, run_id, evaluation_id) VALUES (?,?,?,?,?)", (bid, incident, "completed", run_id, evaluation_id))
    return bid


def snapshot_rows(tables=("evaluations", "improvement_proposals", "proposal_events", "benchmark_runs", "benchmark_cases", "investigation_runs")) -> str:
    """Every row of the given tables as one string, to prove serving never changes a stored row."""
    with connect() as conn:
        return json.dumps({t: [dict(r) for r in conn.execute(f"SELECT * FROM {t} ORDER BY 1, 2")] for t in tables}, sort_keys=True, default=str)
