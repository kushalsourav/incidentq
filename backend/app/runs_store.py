"""Durable, append-only persistence for investigation runs, trace steps and citations."""
from __future__ import annotations
import hashlib
import json
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from typing import Any
from .store import connect

TERMINAL = ("succeeded", "failed", "timed_out", "limit_reached", "cancelled")
_cancel_requests: set[str] = set()
_cancel_lock = threading.Lock()


class ActiveRunExists(Exception):
    pass


class RunNotActive(Exception):
    pass


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def create_run(incident_id: str, *, agent_config_version: str, agent_config_hash: str, provider: str, model_id: str,
               temperature: float | None, limits: dict, prompt_hash: str) -> dict:
    run_id = f"run_{uuid.uuid4().hex[:16]}"
    try:
        with connect() as conn:
            conn.execute(
                "INSERT INTO investigation_runs (id, incident_id, status, created_at, agent_config_version, agent_config_hash, provider, model_id, temperature, limits_json, prompt_hash) "
                "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                (run_id, incident_id, "queued", now(), agent_config_version, agent_config_hash, provider, model_id, temperature, json.dumps(limits, sort_keys=True), prompt_hash))
    except sqlite3.IntegrityError as exc:
        if "one_active_run" in str(exc) or "UNIQUE" in str(exc):
            raise ActiveRunExists(incident_id) from exc
        raise
    return get_run(run_id)  # type: ignore[return-value]


def mark_running(run_id: str) -> bool:
    with connect() as conn:
        cur = conn.execute("UPDATE investigation_runs SET status='running', started_at=? WHERE id=? AND status='queued'", (now(), run_id))
        return cur.rowcount == 1


def append_step(run_id: str, kind: str, *, tool_name: str | None = None, arguments: Any = None, arguments_hash: str | None = None,
                result: Any = None, result_truncated: bool = False, evidence_ids: list[str] | None = None,
                started_at: str | None = None, error: str | None = None) -> int:
    started_at = started_at or now()
    with connect() as conn:
        row = conn.execute("SELECT COALESCE(MAX(ordinal), 0) + 1 AS n FROM investigation_steps WHERE run_id=?", (run_id,)).fetchone()
        ordinal = row["n"]
        conn.execute(
            "INSERT INTO investigation_steps (run_id, ordinal, kind, tool_name, arguments_json, arguments_hash, result_json, result_truncated, returned_evidence_ids, started_at, finished_at, error) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (run_id, ordinal, kind, tool_name,
             json.dumps(arguments, sort_keys=True, ensure_ascii=False) if arguments is not None else None, arguments_hash,
             json.dumps(result, sort_keys=True, ensure_ascii=False) if result is not None else None,
             1 if result_truncated else 0, json.dumps(evidence_ids or []), started_at, now(), error))
    return ordinal


def _content_hash(steps: list[dict], answer_json: str | None, status: str) -> str:
    material = [[s["ordinal"], s["kind"], s["tool_name"], s["arguments_hash"], s["result_json"], s["error"]] for s in steps]
    return hashlib.sha256(json.dumps([material, answer_json, status], sort_keys=True).encode("utf-8")).hexdigest()


def finish_run(run_id: str, status: str, *, failure_reason: str | None = None, answer: dict | None = None,
               citations: list[tuple[str, str, bool]] | None = None, citation_errors: list[dict] | None = None,
               tokens_in: int | None = None, tokens_out: int | None = None, served_models: list[str] | None = None,
               upstream_providers: list[str] | None = None, cost_total: float | None = None, answered_by: list[dict] | None = None) -> None:
    if status not in TERMINAL:
        raise ValueError(f"{status} is not a terminal status")
    answer_json = json.dumps(answer, sort_keys=True, ensure_ascii=False) if answer is not None else None
    steps = list_steps(run_id)
    digest = _content_hash(steps, answer_json, status)
    with connect() as conn:
        cur = conn.execute(
            "UPDATE investigation_runs SET status=?, failure_reason=?, finished_at=?, answer_json=?, citation_errors_json=?, tokens_in=?, tokens_out=?, content_hash=?, "
            "served_models_json=?, upstream_providers_json=?, cost_total=?, answered_by_json=? WHERE id=? AND status IN ('queued','running')",
            (status, failure_reason, now(), answer_json, json.dumps(citation_errors or []), tokens_in, tokens_out, digest,
             json.dumps(sorted(set(served_models or []))), json.dumps(sorted(set(upstream_providers or []))), cost_total, json.dumps(answered_by or []), run_id))
        if cur.rowcount != 1:
            raise RunNotActive(run_id)
        for ref, evidence_id, valid in citations or []:
            conn.execute("INSERT OR IGNORE INTO investigation_citations (run_id, ref, evidence_id, valid) VALUES (?,?,?,?)", (run_id, ref, evidence_id, 1 if valid else 0))
    with _cancel_lock:
        _cancel_requests.discard(run_id)


def get_run(run_id: str) -> dict | None:
    with connect() as conn:
        row = conn.execute("SELECT * FROM investigation_runs WHERE id=?", (run_id,)).fetchone()
    if not row:
        return None
    d = dict(row)
    d["limits"] = json.loads(d.pop("limits_json"))
    answer_json = d.pop("answer_json")
    d["answer"] = json.loads(answer_json) if answer_json else None
    d["citation_errors"] = json.loads(d.pop("citation_errors_json"))
    d["served_models"] = json.loads(d.pop("served_models_json", None) or "[]")
    d["upstream_providers"] = json.loads(d.pop("upstream_providers_json", None) or "[]")
    d["answered_by"] = json.loads(d.pop("answered_by_json", None) or "[]")  # [{provider, model, key_slot, turns}]; the slot is a number, never a key
    return d


def list_runs(incident_id: str) -> list[dict]:
    with connect() as conn:
        ids = [r["id"] for r in conn.execute("SELECT id FROM investigation_runs WHERE incident_id=? ORDER BY created_at DESC, id", (incident_id,))]
    return [get_run(i) for i in ids]  # type: ignore[misc]


def list_runs_with_replays(incident_id: str) -> list[dict]:
    """The runs of an incident and of its live replays (copies of it that were streamed and investigated), newest first. A run keeps its own `incident_id`, which is the copy for a replay run."""
    with connect() as conn:
        ids = [r["id"] for r in conn.execute(
            "SELECT r.id FROM investigation_runs r JOIN incidents i ON i.id = r.incident_id WHERE i.id = ? OR json_extract(i.provenance_json, '$.replay_of') = ? ORDER BY r.created_at DESC, r.id", (incident_id, incident_id))]
    return [get_run(i) for i in ids]  # type: ignore[misc]
def list_steps(run_id: str) -> list[dict]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM investigation_steps WHERE run_id=? ORDER BY ordinal", (run_id,)).fetchall()
    out = []
    for row in rows:
        d = dict(row)
        d["returned_evidence_ids"] = json.loads(d["returned_evidence_ids"])
        out.append(d)
    return out


def list_citations(run_id: str) -> list[dict]:
    with connect() as conn:
        return [dict(r) for r in conn.execute("SELECT ref, evidence_id, valid FROM investigation_citations WHERE run_id=? ORDER BY ref, evidence_id", (run_id,))]


def request_cancel(run_id: str) -> str:
    """Cancel a queued run immediately; flag a running run. Returns the resulting state."""
    run = get_run(run_id)
    if run is None:
        raise KeyError(run_id)
    if run["status"] in TERMINAL:
        raise RunNotActive(run_id)
    if run["status"] == "queued":
        finish_run(run_id, "cancelled", failure_reason="cancelled_before_start")
        return "cancelled"
    with _cancel_lock:
        _cancel_requests.add(run_id)
    return "cancelling"


def cancel_requested(run_id: str) -> bool:
    with _cancel_lock:
        return run_id in _cancel_requests


def recover_interrupted() -> int:
    """Mark runs left queued/running by a previous process as failed. Steps already saved are kept."""
    with connect() as conn:
        ids = [r["id"] for r in conn.execute("SELECT id FROM investigation_runs WHERE status IN ('queued','running')")]
    for run_id in ids:
        finish_run(run_id, "failed", failure_reason="interrupted_by_restart")
    return len(ids)
