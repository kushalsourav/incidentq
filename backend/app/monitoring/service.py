"""Live sources: configuration, bounded syncs, freshness, rollover, notifications and bounded auto-investigation.

Every sync is recorded in `source_syncs` (append-only once finished). Events go into the source's monitoring incident
(source_kind live-<kind>), deduplicated by external id. A source is never reported healthy without a successful sync.
"""
from __future__ import annotations
import json
import logging
import os
import threading
import uuid
from datetime import datetime, timezone
from .. import runs_store as rs
from ..connectors.base import SourceError
from ..store import connect, get_incident

log = logging.getLogger("incidentiq.monitoring")
KINDS = ("cloudwatch_logs", "opensearch")
MIN_INTERVAL, MAX_INTERVAL = 60, 86_400
DEFAULT_LIMITS = {"max_events_per_sync": 2000, "max_lookback_s": 3600, "max_incident_events": 20_000}


class MonitoringError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _now_dt() -> datetime:
    return datetime.now(timezone.utc)


def _iso(dt: datetime | None = None) -> str:
    return (dt or _now_dt()).isoformat()


def connector_for(kind: str, config: dict):
    if kind == "cloudwatch_logs":
        from ..connectors.cloudwatch import CloudWatchLogsConnector
        return CloudWatchLogsConnector(config)
    if kind == "opensearch":
        from ..connectors.opensearch import OpenSearchConnector
        return OpenSearchConnector(config)
    raise MonitoringError("invalid", f"kind must be one of {', '.join(KINDS)}")


def _validate(kind: str, config: dict) -> dict:
    if kind not in KINDS:
        raise MonitoringError("invalid", f"kind must be one of {', '.join(KINDS)}")
    try:
        if kind == "cloudwatch_logs":
            from ..connectors.cloudwatch import validate_config
        else:
            from ..connectors.opensearch import validate_config
        clean = validate_config(config)
    except SourceError as exc:
        raise MonitoringError("invalid", str(exc)) from exc
    limits = {k: int(config.get(k, v)) for k, v in DEFAULT_LIMITS.items()}
    if limits["max_events_per_sync"] > limits["max_incident_events"]:
        raise MonitoringError("invalid", "max_events_per_sync cannot exceed max_incident_events")
    if not (1 <= limits["max_events_per_sync"] <= 10_000) or not (60 <= limits["max_lookback_s"] <= 7 * 86_400) or not (1000 <= limits["max_incident_events"] <= 50_000):
        raise MonitoringError("invalid", "limits out of range (events 1-10000, lookback 60 s-7 d, incident events 1000-50000)")
    return {**clean, **limits}


def _row(r) -> dict:
    d = dict(r)
    d["config"] = json.loads(d.pop("config_json"))
    d["enabled"] = bool(d["enabled"])
    d["auto_investigate"] = bool(d["auto_investigate"])
    return d


def create_source(kind: str, name: str, config: dict, poll_interval_s: int = 300, auto_investigate: bool = False) -> dict:
    name = (name or "").strip()
    if not 1 <= len(name) <= 100:
        raise MonitoringError("invalid", "name must be 1-100 characters")
    if not MIN_INTERVAL <= int(poll_interval_s) <= MAX_INTERVAL:
        raise MonitoringError("invalid", f"poll_interval_s must be between {MIN_INTERVAL} and {MAX_INTERVAL}")
    clean = _validate(kind, config)
    sid = f"src_{uuid.uuid4().hex[:12]}"
    with connect() as conn:
        conn.execute("INSERT INTO sources (id, kind, name, config_json, enabled, poll_interval_s, auto_investigate, created_at) VALUES (?,?,?,?,?,?,?,?)",
                     (sid, kind, name, json.dumps(clean, sort_keys=True), 1, int(poll_interval_s), 1 if auto_investigate else 0, _iso()))
    return get_source(sid)  # type: ignore[return-value]


def get_source(sid: str) -> dict | None:
    with connect() as conn:
        r = conn.execute("SELECT * FROM sources WHERE id=?", (sid,)).fetchone()
    if not r:
        return None
    d = _row(r)
    d.update(status(d))
    return d


def list_sources() -> list[dict]:
    with connect() as conn:
        ids = [r["id"] for r in conn.execute("SELECT id FROM sources ORDER BY created_at, id")]
    return [get_source(i) for i in ids]  # type: ignore[misc]


def set_enabled(sid: str, enabled: bool) -> dict:
    with connect() as conn:
        if conn.execute("UPDATE sources SET enabled=? WHERE id=?", (1 if enabled else 0, sid)).rowcount != 1:
            raise MonitoringError("not_found", "Source not found")
    return get_source(sid)  # type: ignore[return-value]


def list_syncs(sid: str, limit: int = 50) -> list[dict]:
    with connect() as conn:
        return [dict(r) for r in conn.execute("SELECT * FROM source_syncs WHERE source_id=? ORDER BY started_at DESC, id DESC LIMIT ?", (sid, min(limit, 200)))]


def status(source: dict, now: datetime | None = None) -> dict:
    """Freshness from recorded syncs only: never_synced | fresh | stale | failing."""
    now = now or _now_dt()
    with connect() as conn:
        last = conn.execute("SELECT * FROM source_syncs WHERE source_id=? AND status != 'running' ORDER BY started_at DESC, id DESC LIMIT 1", (source["id"],)).fetchone()
        ok = conn.execute("SELECT finished_at FROM source_syncs WHERE source_id=? AND status IN ('ok','partial') ORDER BY started_at DESC, id DESC LIMIT 1", (source["id"],)).fetchone()
        running = conn.execute("SELECT 1 FROM source_syncs WHERE source_id=? AND status='running'", (source["id"],)).fetchone() is not None
    last_success = ok["finished_at"] if ok else None
    if last is not None and last["status"] == "error":
        freshness = "failing"
    elif last_success is None:
        freshness = "never_synced"
    else:
        age = (now - datetime.fromisoformat(last_success)).total_seconds()
        freshness = "fresh" if age <= 3 * source["poll_interval_s"] else "stale"
    return {"freshness": freshness, "last_success_at": last_success, "last_sync": dict(last) if last else None, "syncing": running}


def due_sources(now: datetime | None = None) -> list[dict]:
    now = now or _now_dt()
    out = []
    for s in list_sources():
        if not s["enabled"] or s["syncing"]:
            continue
        last = s["last_sync"]
        if last is None or (now - datetime.fromisoformat(last["started_at"])).total_seconds() >= s["poll_interval_s"]:
            out.append(s)
    return out


# ---------------- notifications ----------------

def notify(kind: str, severity: str, title: str, body: dict, *, incident_id: str | None = None, source_id: str | None = None, run_id: str | None = None) -> str:
    nid = f"ntf_{uuid.uuid4().hex[:16]}"
    with connect() as conn:
        conn.execute("INSERT INTO notifications (id, created_at, kind, severity, title, body_json, incident_id, source_id, run_id) VALUES (?,?,?,?,?,?,?,?,?)",
                     (nid, _iso(), kind, severity, title[:200], json.dumps(body, sort_keys=True), incident_id, source_id, run_id))
    return nid


def list_notifications(unread_only: bool = False, limit: int = 100) -> dict:
    sql = "SELECT * FROM notifications" + (" WHERE read_at IS NULL" if unread_only else "") + " ORDER BY created_at DESC, id DESC LIMIT ?"
    with connect() as conn:
        rows = conn.execute(sql, (min(limit, 500),)).fetchall()
        unread = conn.execute("SELECT COUNT(*) FROM notifications WHERE read_at IS NULL").fetchone()[0]
    items = []
    for r in rows:
        d = dict(r)
        d["body"] = json.loads(d.pop("body_json"))
        items.append(d)
    return {"items": items, "unread": unread}


def mark_read(nid: str | None = None) -> int:
    with connect() as conn:
        if nid:
            cur = conn.execute("UPDATE notifications SET read_at=? WHERE id=? AND read_at IS NULL", (_iso(), nid))
            if cur.rowcount == 0 and not conn.execute("SELECT 1 FROM notifications WHERE id=?", (nid,)).fetchone():
                raise MonitoringError("not_found", "Notification not found")
            return cur.rowcount
        return conn.execute("UPDATE notifications SET read_at=? WHERE read_at IS NULL", (_iso(),)).rowcount


# ---------------- bounded automatic investigation ----------------

def auto_investigations_today() -> int:
    day = _now_dt().strftime("%Y-%m-%d")
    with connect() as conn:
        return conn.execute("SELECT COUNT(*) FROM notifications WHERE kind='investigation_started' AND created_at LIKE ?", (f"{day}%",)).fetchone()[0]


def maybe_auto_investigate(source: dict, incident_id: str, provider_source, run_inline: bool = False) -> str | None:
    """Start an investigation when the source allows it, a model is configured, no run is active for the incident and
    fewer than INCIDENTIQ_AUTO_INVESTIGATE_DAILY_MAX (default 5) automatic investigations started today (UTC)."""
    if not source["auto_investigate"]:
        return None
    ok, _ = provider_source.status()
    if not ok or auto_investigations_today() >= int(os.environ.get("INCIDENTIQ_AUTO_INVESTIGATE_DAILY_MAX", "5")):
        return None
    from ..improvement.versions import active_config
    from ..investigator.runner import execute_run
    from ..investigator.provider import ProviderUnavailable
    try:
        provider = provider_source.get()
    except ProviderUnavailable:
        return None  # e.g. the model failed free-only verification; no fallback model is used
    config = active_config()
    from ..investigator.model_policy import incident_problem
    from ..store import get_incident
    incident = get_incident(incident_id)
    if incident is None or incident_problem(provider, incident):
        return None  # live connector data is never sent to a free remote endpoint
    try:
        run = rs.create_run(incident_id, agent_config_version=config.version, agent_config_hash=config.config_hash, provider=provider.name,
                            model_id=provider.model_id, temperature=config.temperature, limits=config.limits.as_dict(), prompt_hash=config.prompt_hash)
    except rs.ActiveRunExists:
        return None
    notify("investigation_started", "info", f"Automatic investigation started: {source['name']}", {"agent_version": config.version, "model_id": provider.model_id},
           incident_id=incident_id, source_id=source["id"], run_id=run["id"])

    def work() -> None:
        try:
            execute_run(run["id"], provider, config)
        finally:
            done = rs.get_run(run["id"]) or {}
            notify("investigation_completed", "info" if done.get("status") == "succeeded" else "warning",
                   f"Automatic investigation {done.get('status', 'unknown')}: {source['name']}",
                   {"status": done.get("status"), "failure_reason": done.get("failure_reason"), "model_id": done.get("model_id")},
                   incident_id=incident_id, source_id=source["id"], run_id=run["id"])
    if run_inline:
        work()
    else:
        threading.Thread(target=work, daemon=True, name=f"auto-investigate-{run['id']}").start()
    return run["id"]
