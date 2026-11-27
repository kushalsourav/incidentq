"""Loads evidence, runs the pure detector, persists immutable detection runs."""
from __future__ import annotations
import json
import uuid
from .. import incidents_mgmt as mgmt
from ..store import connect
from .config import DETECTOR_VERSION, DetectionConfig, load_detection_config
from .engine import detect
from .timeseries import bucketize

_COLUMNS = "id, incident_id, ts_utc, service, level, message, kind, attributes, source_line"


class DetectionError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def included_incident_ids(incident_id: str, include_merged: bool = True) -> list[str]:
    with connect() as conn:
        row = conn.execute("SELECT status FROM incidents WHERE id=?", (incident_id,)).fetchone()
        if row is None:
            raise DetectionError("not_found", "Incident not found")
        return [incident_id] + (mgmt.merged_sources(conn, incident_id) if include_merged else [])


def load_rows(incident_ids: list[str]) -> list[dict]:
    marks = ",".join("?" for _ in incident_ids)
    with connect() as conn:
        rows = conn.execute(f"SELECT {_COLUMNS} FROM evidence WHERE incident_id IN ({marks}) ORDER BY incident_id, source_line", incident_ids).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        try:
            d["attributes"] = json.loads(d["attributes"] or "{}")
        except json.JSONDecodeError:
            d["attributes"] = {}
        out.append(d)
    return out


def run_detection(incident_id: str, cfg: DetectionConfig | None = None, actor: str = "system") -> dict:
    cfg = cfg or load_detection_config()
    with connect() as conn:
        row = conn.execute("SELECT status FROM incidents WHERE id=?", (incident_id,)).fetchone()
    if row is None:
        raise DetectionError("not_found", "Incident not found")
    if row["status"] == "merged":
        raise DetectionError("conflict", "A merged incident cannot be analyzed; run detection on its target")
    ids = included_incident_ids(incident_id)
    result = detect(load_rows(ids), cfg)
    run_id = f"det_{uuid.uuid4().hex[:16]}"
    with connect() as conn:
        conn.execute(
            "INSERT INTO detection_runs (id, incident_id, created_at, detector_version, config_version, config_hash, included_incident_ids, evidence_count, anomaly_count, result_json) VALUES (?,?,?,?,?,?,?,?,?,?)",
            (run_id, incident_id, mgmt._now(), DETECTOR_VERSION, cfg.version, cfg.config_hash, json.dumps(ids), result["counts"]["evidence"], len(result["anomalies"]), json.dumps(result, sort_keys=True)))
        mgmt.add_event(conn, incident_id, "detection_run", actor, {"run_id": run_id, "anomalies": len(result["anomalies"]), "correlations": len(result["correlations"]), "included_incidents": ids})
        current = conn.execute("SELECT status FROM incidents WHERE id=?", (incident_id,)).fetchone()["status"]
        if current == "imported" and any(a["category"] != "change" for a in result["anomalies"]):
            conn.execute("UPDATE incidents SET status='detected' WHERE id=?", (incident_id,))
            mgmt.add_event(conn, incident_id, "status_changed", "detector", {"from": "imported", "to": "detected", "reason": f"detection run {run_id}"})
    return get_run(run_id)  # type: ignore[return-value]


def get_run(run_id: str) -> dict | None:
    with connect() as conn:
        r = conn.execute("SELECT * FROM detection_runs WHERE id=?", (run_id,)).fetchone()
    if r is None:
        return None
    d = dict(r)
    d["included_incident_ids"] = json.loads(d["included_incident_ids"])
    d["result"] = json.loads(d.pop("result_json"))
    return d


def list_runs(incident_id: str) -> list[dict]:
    with connect() as conn:
        if conn.execute("SELECT 1 FROM incidents WHERE id=?", (incident_id,)).fetchone() is None:
            raise DetectionError("not_found", "Incident not found")
        rows = conn.execute("SELECT id, created_at, detector_version, config_version, config_hash, included_incident_ids, evidence_count, anomaly_count FROM detection_runs WHERE incident_id=? ORDER BY created_at DESC, id", (incident_id,)).fetchall()
    return [{**dict(r), "included_incident_ids": json.loads(r["included_incident_ids"])} for r in rows]


def timeseries(incident_id: str, bucket_seconds: int, include_merged: bool = False) -> dict:
    ids = included_incident_ids(incident_id, include_merged)
    out = bucketize(load_rows(ids), bucket_seconds)
    out["included_incident_ids"] = ids
    return out
