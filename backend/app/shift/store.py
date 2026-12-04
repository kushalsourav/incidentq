"""Persistence for shifts and their events. A shift is a saved story: what was paged, what the champion did, what was learned, what a person decided. A finished shift replays from these events."""
from __future__ import annotations
import json
import uuid
from datetime import datetime, timezone
from typing import Any
from ..store import connect
TERMINAL = ("completed", "stopped", "failed")
ACTIVE = ("running", "awaiting_decision")
def now() -> str:
    return datetime.now(timezone.utc).isoformat()
def _row(r) -> dict:
    d = dict(r)
    d["options"] = json.loads(d.pop("options_json") or "{}")
    d["state"] = json.loads(d.pop("state_json") or "{}")
    return d
def create(incidents: int, speed: float, champion: str, options: dict) -> dict:
    sid = f"shift_{uuid.uuid4().hex[:12]}"
    with connect() as conn:
        conn.execute("INSERT INTO shifts (id, created_at, updated_at, status, incidents, speed, champion_start, options_json) VALUES (?,?,?,?,?,?,?,?)",
                     (sid, now(), now(), "running", incidents, speed, champion, json.dumps(options)))
    return get(sid)  # type: ignore[return-value]
def get(sid: str) -> dict | None:
    with connect() as conn:
        r = conn.execute("SELECT * FROM shifts WHERE id=?", (sid,)).fetchone()
    return _row(r) if r else None
def list_shifts(limit: int = 30) -> list[dict]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM shifts ORDER BY created_at DESC LIMIT ?", (min(limit, 100),)).fetchall()
    return [_row(r) for r in rows]
def update(sid: str, **fields: Any) -> None:
    sets, vals = ["updated_at=?"], [now()]
    for k, v in fields.items():
        if k == "state":
            k, v = "state_json", json.dumps(v, default=str)
        sets.append(f"{k}=?")
        vals.append(v)
    with connect() as conn:
        conn.execute(f"UPDATE shifts SET {', '.join(sets)} WHERE id=?", (*vals, sid))
def add_event(sid: str, kind: str, data: dict | None = None) -> int:
    with connect() as conn:
        cur = conn.execute("INSERT INTO shift_events (shift_id, at, kind, data_json) VALUES (?,?,?,?)", (sid, now(), kind, json.dumps(data or {}, default=str)))
        return int(cur.lastrowid)
def events_after(sid: str, after: int = 0, limit: int = 500) -> list[dict]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM shift_events WHERE shift_id=? AND id>? ORDER BY id LIMIT ?", (sid, after, limit)).fetchall()
    return [{"id": r["id"], "at": r["at"], "kind": r["kind"], "data": json.loads(r["data_json"])} for r in rows]
def active_shift() -> dict | None:
    with connect() as conn:
        r = conn.execute("SELECT * FROM shifts WHERE status IN ('running','awaiting_decision') ORDER BY created_at DESC LIMIT 1").fetchone()
    return _row(r) if r else None
def recover_interrupted() -> int:
    """A shift runs in a thread of the server. After a restart nothing is driving it, so it is closed with a plain note. A promotion that was waiting for a person stays open on the Live page as a run."""
    with connect() as conn:
        cur = conn.execute("UPDATE shifts SET status='stopped', summary=?, error=?, updated_at=? WHERE status IN ('running','awaiting_decision')",
                           ("The server restarted during this batch, so it stopped here.", "The server restarted during this batch, so it stopped here.", now()))
        return cur.rowcount
