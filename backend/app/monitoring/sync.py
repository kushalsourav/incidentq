"""Bounded sync cycle for a live source: fetch, deduplicate, store (with rollover), detect, notify, and optionally
start a bounded automatic investigation. Connector errors are recorded on the sync row and never raised."""
from __future__ import annotations
import logging
import time
import uuid
from typing import Callable
from ..connectors.base import SourceError
from ..ingestion import append_evidence, insert_incident
from ..store import connect, get_incident
from .service import MonitoringError, _iso, connector_for, get_source, list_syncs, maybe_auto_investigate, notify

log = logging.getLogger("incidentiq.monitoring")


def _number(records: list[dict]) -> list[dict]:
    """Give records consecutive line numbers per source file (live connectors have no line numbers)."""
    counters: dict[str, int] = {}
    out = []
    for r in records:
        counters[r["source_file"]] = counters.get(r["source_file"], 0) + 1
        out.append({**r, "source_line": counters[r["source_file"]]})
    return out


def store_records(source: dict, records: list[dict]) -> tuple[str | None, int, int]:
    """Store records in the source's monitoring incident. Dedup by external id across all of the source's incidents
    and within the batch. Rolls over to a new incident at the evidence cap. Returns (incident id, inserted, duplicates)."""
    prefix = f"live_{source['id']}_"
    with connect() as conn:
        known = {r["external_id"] for r in conn.execute("SELECT external_id FROM evidence WHERE external_id IS NOT NULL AND incident_id LIKE ?", (prefix + "%",))}
    new, seen = [], set()
    for r in records:
        ext = r.get("external_id")
        if ext is not None and (ext in known or ext in seen):
            continue
        if ext is not None:
            seen.add(ext)
        new.append(r)
    duplicates = len(records) - len(new)
    current = source.get("current_incident_id")
    if not new:
        return current, 0, duplicates
    inc = get_incident(current) if current else None
    if inc and inc["status"] != "merged" and inc["event_count"] + len(new) <= source["config"]["max_incident_events"]:
        inserted, more_dups = append_evidence(current, new)  # type: ignore[arg-type]
        return current, inserted, duplicates + more_dups
    with connect() as conn:
        n = conn.execute("SELECT COUNT(*) FROM incidents WHERE id LIKE ?", (prefix + "%",)).fetchone()[0] + 1
    iid = f"{prefix}{n}"
    cfg = source["config"]
    provenance = {"live_source_id": source["id"], "connector": source["kind"], "authentic": True,
                  "location": cfg.get("log_group_name") or f"{cfg.get('url')}/{cfg.get('index')}",
                  "labels": "Live data has no ground truth: evaluations are unverified.", "rolled_over_from": current}
    kind = "live-cloudwatch" if source["kind"] == "cloudwatch_logs" else "live-opensearch"
    insert_incident(f"Live: {source['name']}" + (f" (#{n})" if n > 1 else ""), kind, _number(new), iid, provenance)
    with connect() as conn:
        conn.execute("UPDATE sources SET current_incident_id=? WHERE id=?", (iid, source["id"]))
    return iid, len(new), duplicates


def _detect(incident_id: str) -> tuple[list[dict], str | None]:
    """Run detection; return non-change anomalies whose ids did not appear in the incident's previous run."""
    from ..detection import service as detection
    previous = detection.list_runs(incident_id)
    seen: set[str] = set()
    if previous:
        seen = {a["id"] for a in detection.get_run(previous[0]["id"])["result"]["anomalies"]}  # type: ignore[index]
    try:
        run = detection.run_detection(incident_id, actor="monitor")
    except detection.DetectionError:
        return [], None
    return [a for a in run["result"]["anomalies"] if a["id"] not in seen and a["category"] != "change"], run["id"]


def sync_source(sid: str, *, connector_factory: Callable[[str, dict], object] = connector_for, now_ms: int | None = None,
                provider_source=None, run_inline: bool = False) -> dict:
    source = get_source(sid)
    if source is None:
        raise MonitoringError("not_found", "Source not found")
    cfg = source["config"]
    end_ms = now_ms if now_ms is not None else int(time.time() * 1000)
    start_ms = max(source["cursor_ms"] or 0, end_ms - cfg["max_lookback_s"] * 1000)
    sync_id = f"sync_{uuid.uuid4().hex[:12]}"
    try:
        with connect() as conn:
            conn.execute("INSERT INTO source_syncs (id, source_id, started_at, status, window_start_ms, window_end_ms) VALUES (?,?,?,?,?,?)",
                         (sync_id, sid, _iso(), "running", start_ms, end_ms))
    except Exception as exc:  # noqa: BLE001 - the unique index allows one running sync per source
        raise MonitoringError("conflict", "A sync is already running for this source") from exc
    f: dict = {"status": "ok", "fetched": 0, "inserted": 0, "duplicates": 0, "incident_id": source.get("current_incident_id"),
               "detection_run_id": None, "error_code": None, "error": None}
    try:
        result = connector_factory(source["kind"], cfg).fetch(start_ms, end_ms, cfg["max_events_per_sync"])
        f["fetched"] = result.fetched
        if result.truncated:
            f.update(status="partial", error=f"Stopped at max_events_per_sync={cfg['max_events_per_sync']}; the next sync continues from the newest event.")
        elif result.notes:
            f["error"] = " ".join(result.notes)[:500]
        if result.records:
            iid, inserted, dups = store_records(source, result.records)
            f.update(incident_id=iid, inserted=inserted, duplicates=dups)
        if result.cursor_ms is not None:
            with connect() as conn:
                conn.execute("UPDATE sources SET cursor_ms=? WHERE id=?", (max(result.cursor_ms, source["cursor_ms"] or 0), sid))
    except SourceError as exc:
        f.update(status="error", error_code=exc.code, error=str(exc)[:500])
    except Exception as exc:  # noqa: BLE001 - recorded, never crashes the server
        log.exception("sync failed")
        f.update(status="error", error_code="unknown", error=type(exc).__name__)
    new_anomalies: list[dict] = []
    if f["status"] != "error" and f["inserted"] and f["incident_id"]:
        new_anomalies, f["detection_run_id"] = _detect(f["incident_id"])
    with connect() as conn:
        conn.execute("UPDATE source_syncs SET finished_at=?, status=?, fetched=?, inserted=?, duplicates=?, incident_id=?, detection_run_id=?, error_code=?, error=? WHERE id=?",
                     (_iso(), f["status"], f["fetched"], f["inserted"], f["duplicates"], f["incident_id"], f["detection_run_id"], f["error_code"], f["error"], sync_id))
    if f["status"] == "error":
        previous = [s for s in list_syncs(sid, 3) if s["id"] != sync_id]
        if not previous or previous[0]["status"] != "error":  # one notification per failure streak
            notify("sync_failed", "warning", f"Sync failed: {source['name']}", {"error_code": f["error_code"], "error": f["error"], "sync_id": sync_id}, source_id=sid)
    run_id = None
    if new_anomalies:
        sev = "high" if any(a["severity"] == "high" for a in new_anomalies) else "medium"
        notify("anomaly_detected", sev, f"{len(new_anomalies)} new anomal{'y' if len(new_anomalies) == 1 else 'ies'} in {source['name']}",
               {"anomalies": [{"id": a["id"], "rule_id": a["rule_id"], "summary": a["summary"], "severity": a["severity"]} for a in new_anomalies[:10]],
                "detection_run_id": f["detection_run_id"], "note": "Rule hits over live evidence, not confirmed incidents."},
               incident_id=f["incident_id"], source_id=sid)
        if provider_source is not None:
            run_id = maybe_auto_investigate(get_source(sid), f["incident_id"], provider_source, run_inline)  # type: ignore[arg-type]
    row = next(s for s in list_syncs(sid, 10) if s["id"] == sync_id)
    return {**row, "new_anomalies": len(new_anomalies), "auto_investigation_run_id": run_id}
