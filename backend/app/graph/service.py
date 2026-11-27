"""Loads persisted inputs for the evidence graph and the incident timeline."""
from __future__ import annotations
import json
from .. import runs_store as rs
from ..detection import service as detection
from ..ingestion import normalize_timestamp
from ..store import connect
from .builder import LEVEL_RANK, MIN_LEVEL, build_graph


class GraphError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _iso(value: str | None, name: str) -> str | None:
    if not value:
        return None
    try:
        return normalize_timestamp(value)[0]
    except ValueError as exc:
        raise GraphError("invalid", f"{name} must be an ISO 8601 timestamp") from exc


def _evaluation_summary(run_id: str) -> dict | None:
    with connect() as conn:
        row = conn.execute("SELECT id, verification_status, metrics_json FROM evaluations WHERE run_id=? ORDER BY created_at DESC, id LIMIT 1", (run_id,)).fetchone()
    if not row:
        return None
    metrics = {m["id"]: m["status"] for m in json.loads(row["metrics_json"])["metrics"]}
    return {"id": row["id"], "verification_status": row["verification_status"], "root_cause_accuracy": metrics.get("root_cause_accuracy")}


def load_inputs(incident_id: str, run_id: str | None, detection_run_id: str | None, include_merged: bool) -> dict:
    try:
        ids = detection.included_incident_ids(incident_id, include_merged)
    except detection.DetectionError as exc:
        raise GraphError("not_found", str(exc)) from exc
    evidence = detection.load_rows(ids)
    det = None
    if detection_run_id:
        det = detection.get_run(detection_run_id)
        if not det or det["incident_id"] != incident_id:
            raise GraphError("not_found", "Detection run not found for this incident")
    else:
        runs = detection.list_runs(incident_id)
        det = detection.get_run(runs[0]["id"]) if runs else None
    run = None
    if run_id:
        run = rs.get_run(run_id)
        if not run or run["incident_id"] != incident_id:
            raise GraphError("not_found", "Investigation run not found for this incident")
    else:
        run = next((r for r in rs.list_runs(incident_id) if r["answer"]), None)
    if run:
        run = {**run, "citations": rs.list_citations(run["id"])}
    return {"incident_id": incident_id, "included_incident_ids": ids, "evidence": evidence, "detection": det, "run": run,
            "evaluation": _evaluation_summary(run["id"]) if run else None}


def graph(incident_id: str, *, run_id=None, detection_run_id=None, include_merged=True, service=None, min_level=None, since=None, until=None, max_nodes=60) -> dict:
    if min_level and min_level not in MIN_LEVEL:
        raise GraphError("invalid", f"min_level must be one of {', '.join(MIN_LEVEL)}")
    filters = {"service": service, "min_level": min_level, "since": _iso(since, "since"), "until": _iso(until, "until")}
    inputs = load_inputs(incident_id, run_id, detection_run_id, include_merged)
    out = build_graph(inputs, filters, max_nodes)
    out["included_incident_ids"] = inputs["included_incident_ids"]
    out["services"] = sorted({r["service"] for r in inputs["evidence"]})
    return out


def timeline(incident_id: str, include_merged: bool = True, limit: int = 200) -> dict:
    inputs = load_inputs(incident_id, None, None, include_merged)
    det = inputs["detection"]
    cited: set[str] = set()
    if det:
        for a in det["result"]["anomalies"]:
            cited.update(a["evidence_ids"])
    items: list[dict] = []
    for r in inputs["evidence"]:
        if LEVEL_RANK.get(r["level"], 1) >= 2 or r["id"] in cited:
            items.append({"at": r["ts_utc"], "type": "evidence", "epistemic": "observed", "ref": f"evidence:{r['id']}", "evidence_id": r["id"], "service": r["service"],
                          "level": r["level"], "label": r["message"][:200]})
    if det:
        for a in det["result"]["anomalies"]:
            items.append({"at": a["window_start"], "end": a["window_end"], "type": "change" if a["category"] == "change" else "anomaly", "epistemic": "observed",
                          "ref": f"anomaly:{det['id']}/{a['id']}", "service": a["service"], "label": a["summary"], "evidence_ids": a["evidence_ids"], "severity": a["severity"]})
        for grp in det["result"]["correlations"]:
            items.append({"at": grp["window_start"], "end": grp["window_end"], "type": "correlation", "epistemic": "correlated", "ref": f"correlation:{det['id']}/{grp['id']}",
                          "label": f"Correlated across {', '.join(grp['services'])}", "statement": grp["statement"]})
    with connect() as conn:
        runs = conn.execute("SELECT id, status, started_at, finished_at, model_id FROM investigation_runs WHERE incident_id=? ORDER BY created_at", (incident_id,)).fetchall()
        evals = conn.execute("SELECT e.id, e.run_id, e.created_at, e.verification_status, e.overall_score FROM evaluations e JOIN investigation_runs r ON r.id=e.run_id WHERE r.incident_id=? ORDER BY e.created_at", (incident_id,)).fetchall()
    for r in runs:
        items.append({"at": r["started_at"], "end": r["finished_at"], "type": "investigation", "epistemic": "inferred", "ref": f"run:{r['id']}", "run_id": r["id"],
                      "label": f"Investigation {r['status']} ({r['model_id']})"})
    for e in evals:
        items.append({"at": e["created_at"], "type": "evaluation", "epistemic": "verified" if e["verification_status"] == "verified" else "observed", "ref": f"evaluation:{e['id']}",
                      "run_id": e["run_id"], "evaluation_id": e["id"], "label": f"Evaluation ({e['verification_status']}, score {e['overall_score'] if e['overall_score'] is not None else 'n/a'})"})

    def norm(t):
        return normalize_timestamp(t)[0] if t else None
    for it in items:
        it["at"] = norm(it["at"])
        if it.get("end"):
            it["end"] = norm(it["end"])
    timed = sorted((i for i in items if i["at"]), key=lambda i: (i["at"], i["type"], i["ref"]))
    untimed = sorted((i for i in items if not i["at"]), key=lambda i: (i["type"], i["ref"]))
    limit = max(1, min(limit, 500))
    return {"items": timed[:limit], "untimed": untimed[:limit], "total": len(timed), "untimed_total": len(untimed), "limit": limit,
            "note": "Order in time is not evidence of causation."}
