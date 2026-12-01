"""Persistence for orchestrator runs and their events. Events are what the Live screen draws and what a finished run replays."""
from __future__ import annotations
import json
import uuid
from datetime import datetime, timezone
from typing import Any
from ..store import connect

TERMINAL = ("completed", "ended", "failed", "rejected", "blocked")  # statuses after which a run no longer changes
ACTIVE_STATUSES = ("running", "awaiting_approval")


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def create_run(mode: str, *, incident_id: str | None, active_version: str | None, proposal_id: str | None = None, replay_id: str | None = None,
               options: dict | None = None) -> dict:
    rid = f"orch_{uuid.uuid4().hex[:14]}"
    with connect() as conn:
        conn.execute("INSERT INTO orchestrator_runs (id, created_at, updated_at, mode, status, incident_id, active_version, proposal_id, replay_id, thread_id, options_json) "
                     "VALUES (?,?,?,?,?,?,?,?,?,?,?)", (rid, now(), now(), mode, "running", incident_id, active_version, proposal_id, replay_id, rid, json.dumps(options or {})))
    return get_run(rid)  # type: ignore[return-value]


def _row(r) -> dict:
    d = dict(r)
    d["options"] = json.loads(d.pop("options_json") or "{}")
    d["state"] = json.loads(d.pop("state_json") or "{}")
    return d


def get_run(rid: str) -> dict | None:
    with connect() as conn:
        r = conn.execute("SELECT * FROM orchestrator_runs WHERE id=?", (rid,)).fetchone()
    return _row(r) if r else None


def list_runs(limit: int = 50) -> list[dict]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM orchestrator_runs ORDER BY created_at DESC LIMIT ?", (min(limit, 200),)).fetchall()
    return [_row(r) for r in rows]


def update_run(rid: str, **fields: Any) -> None:
    sets, vals = ["updated_at=?"], [now()]
    for k, v in fields.items():
        if k == "state":
            k, v = "state_json", json.dumps(v, default=str)
        sets.append(f"{k}=?")
        vals.append(v)
    with connect() as conn:
        conn.execute(f"UPDATE orchestrator_runs SET {', '.join(sets)} WHERE id=?", (*vals, rid))


def add_event(rid: str, kind: str, node: str | None = None, data: dict | None = None) -> int:
    with connect() as conn:
        cur = conn.execute("INSERT INTO orchestrator_events (run_id, at, kind, node, data_json) VALUES (?,?,?,?,?)", (rid, now(), kind, node, json.dumps(data or {}, default=str)))
        return int(cur.lastrowid)


def events_after(rid: str, after: int = 0, limit: int = 500) -> list[dict]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM orchestrator_events WHERE run_id=? AND id>? ORDER BY id LIMIT ?", (rid, after, limit)).fetchall()
    return [{"id": r["id"], "at": r["at"], "kind": r["kind"], "node": r["node"], "data": json.loads(r["data_json"])} for r in rows]


def running_run() -> dict | None:
    """One orchestrator run at a time keeps benchmarks and model budget predictable."""
    with connect() as conn:
        r = conn.execute("SELECT * FROM orchestrator_runs WHERE status='running' ORDER BY created_at DESC LIMIT 1").fetchone()
    return _row(r) if r else None


def recover_interrupted() -> int:
    """Runs left 'running' by a previous process are marked failed. Runs awaiting approval stay: their checkpoint survives a restart."""
    with connect() as conn:
        cur = conn.execute("UPDATE orchestrator_runs SET status='failed', error='interrupted_by_restart', updated_at=? WHERE status='running'", (now(),))
        return cur.rowcount


class Emitter:
    """Callable handed to nodes and agents: `emit(kind, node, **data)` persists one event."""
    def __init__(self, run_id: str):
        self.run_id = run_id

    def __call__(self, kind: str, node: str | None = None, **data: Any) -> int:
        return add_event(self.run_id, kind, node, data)
