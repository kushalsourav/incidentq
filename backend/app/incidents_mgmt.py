"""Incident management: lifecycle state machine, severity, affected services, notes, merge links and append-only history.

The actor is the literal "local-user" (or "system"/"detector") because there is no authentication yet.
"""
from __future__ import annotations
import json
import re
from datetime import datetime, timezone
from .store import connect

STATUSES = ("imported", "detected", "investigating", "diagnosed", "reviewed", "resolved", "merged")
SEVERITIES = ("unknown", "low", "medium", "high", "critical")
TRANSITIONS: dict[str, tuple[str, ...]] = {
    "imported": ("detected", "investigating"),
    "detected": ("investigating",),
    "investigating": ("diagnosed",),
    "diagnosed": ("reviewed", "investigating"),
    "reviewed": ("resolved", "investigating"),
    "resolved": ("investigating",),
    "merged": (),
}
USER = "local-user"
MAX_SERVICES, MAX_NOTE, MAX_NOTES = 20, 2000, 200
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


class MgmtError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code  # not_found | invalid | conflict


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def add_event(conn, incident_id: str, kind: str, actor: str, data: dict) -> None:
    conn.execute("INSERT INTO incident_events (incident_id, at, kind, actor, data_json) VALUES (?,?,?,?,?)", (incident_id, _now(), kind, actor, json.dumps(data, sort_keys=True)))


def _row(conn, incident_id: str):
    row = conn.execute("SELECT id, status, severity, affected_services, merged_into FROM incidents WHERE id=?", (incident_id,)).fetchone()
    if row is None:
        raise MgmtError("not_found", "Incident not found")
    return row


def allowed_transitions(status: str) -> tuple[str, ...]:
    return TRANSITIONS.get(status, ())


def record_event(incident_id: str, kind: str, actor: str, data: dict) -> None:
    with connect() as conn:
        _row(conn, incident_id)
        add_event(conn, incident_id, kind, actor, data)


def history(incident_id: str, limit: int = 200) -> list[dict]:
    with connect() as conn:
        _row(conn, incident_id)
        rows = conn.execute("SELECT id, at, kind, actor, data_json FROM incident_events WHERE incident_id=? ORDER BY id DESC LIMIT ?", (incident_id, min(limit, 500))).fetchall()
    return [{"id": r["id"], "at": r["at"], "kind": r["kind"], "actor": r["actor"], "data": json.loads(r["data_json"])} for r in rows]


def set_status(incident_id: str, status: str, reason: str | None = None, actor: str = USER) -> dict:
    if status not in STATUSES or status == "merged":
        raise MgmtError("invalid", f"Status must be one of: {', '.join(s for s in STATUSES if s != 'merged')}")
    reason = (reason or "").strip()[:500]
    with connect() as conn:
        row = _row(conn, incident_id)
        current = row["status"]
        if status not in allowed_transitions(current):
            allowed = ", ".join(allowed_transitions(current)) or "none"
            raise MgmtError("conflict", f"Cannot change status from '{current}' to '{status}'. Allowed: {allowed}")
        conn.execute("UPDATE incidents SET status=? WHERE id=?", (status, incident_id))
        add_event(conn, incident_id, "reopened" if current == "resolved" else "status_changed", actor, {"from": current, "to": status, "reason": reason})
    return {"status": status}


def set_severity(incident_id: str, severity: str, actor: str = USER) -> dict:
    if severity not in SEVERITIES:
        raise MgmtError("invalid", f"Severity must be one of: {', '.join(SEVERITIES)}")
    with connect() as conn:
        row = _row(conn, incident_id)
        if row["status"] == "merged":
            raise MgmtError("conflict", "A merged incident cannot be changed")
        conn.execute("UPDATE incidents SET severity=? WHERE id=?", (severity, incident_id))
        add_event(conn, incident_id, "severity_changed", actor, {"from": row["severity"], "to": severity})
    return {"severity": severity}


def clean_services(services: list) -> list[str]:
    if not isinstance(services, list):
        raise MgmtError("invalid", "services must be a list of names")
    out: list[str] = []
    for item in services:
        if not isinstance(item, str):
            raise MgmtError("invalid", "Each service name must be text")
        name = item.strip()
        if not name or len(name) > 100 or _CONTROL.search(name):
            raise MgmtError("invalid", "Service names must be 1-100 printable characters")
        if name not in out:
            out.append(name)
    if len(out) > MAX_SERVICES:
        raise MgmtError("invalid", f"At most {MAX_SERVICES} affected services")
    return out


def set_services(incident_id: str, services: list, actor: str = USER) -> dict:
    cleaned = clean_services(services)
    with connect() as conn:
        row = _row(conn, incident_id)
        if row["status"] == "merged":
            raise MgmtError("conflict", "A merged incident cannot be changed")
        conn.execute("UPDATE incidents SET affected_services=? WHERE id=?", (json.dumps(cleaned), incident_id))
        add_event(conn, incident_id, "services_changed", actor, {"from": json.loads(row["affected_services"]), "to": cleaned})
    return {"affected_services": cleaned}


def add_note(incident_id: str, text: str, actor: str = USER) -> dict:
    text = (text or "").strip()
    if not text or len(text) > MAX_NOTE or _CONTROL.search(text):
        raise MgmtError("invalid", f"A note must be 1-{MAX_NOTE} printable characters")
    with connect() as conn:
        _row(conn, incident_id)
        count = conn.execute("SELECT COUNT(*) FROM incident_events WHERE incident_id=? AND kind='note'", (incident_id,)).fetchone()[0]
        if count >= MAX_NOTES:
            raise MgmtError("conflict", f"An incident can hold at most {MAX_NOTES} notes")
        add_event(conn, incident_id, "note", actor, {"text": text})
    return {"ok": True}


def merged_sources(conn, incident_id: str) -> list[str]:
    """Incident ids merged (transitively) into `incident_id`, in a stable order."""
    found: list[str] = []
    frontier = [incident_id]
    while frontier:
        nxt = []
        for parent in frontier:
            for r in conn.execute("SELECT id FROM incidents WHERE merged_into=? ORDER BY id", (parent,)):
                if r["id"] not in found and r["id"] != incident_id:
                    found.append(r["id"])
                    nxt.append(r["id"])
        frontier = nxt
    return found


def merge(target_id: str, source_id: str, actor: str = USER) -> dict:
    """Link `source` as a duplicate of `target`. No evidence, run or evaluation is moved or deleted."""
    if target_id == source_id:
        raise MgmtError("invalid", "An incident cannot be merged into itself")
    with connect() as conn:
        target, source = _row(conn, target_id), _row(conn, source_id)
        if target["status"] == "merged":
            raise MgmtError("conflict", "The target incident is itself merged; merge into its target instead")
        if source["status"] == "merged":
            raise MgmtError("conflict", "The source incident is already merged")
        if target_id in merged_sources(conn, source_id):
            raise MgmtError("conflict", "That merge would create a cycle")
        active = conn.execute("SELECT COUNT(*) FROM investigation_runs WHERE incident_id=? AND status IN ('queued','running')", (source_id,)).fetchone()[0]
        if active:
            raise MgmtError("conflict", "The source incident has an active investigation; cancel it first")
        conn.execute("UPDATE incidents SET status='merged', merged_into=? WHERE id=?", (target_id, source_id))
        add_event(conn, source_id, "merged_into", actor, {"target": target_id, "previous_status": source["status"]})
        add_event(conn, target_id, "merged_from", actor, {"source": source_id})
    return {"merged_into": target_id}
