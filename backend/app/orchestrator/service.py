"""Starts, resumes and finishes orchestrator runs. A run executes in a background thread; its state lives in the LangGraph SQLite checkpointer."""
from __future__ import annotations
import sqlite3
import threading
from pathlib import Path
from langgraph.types import Command
from ..improvement import versions
from ..store import db_path
from . import store
from .graph import build_graph
from .store import Emitter

_lock = threading.Lock()
_graph = None
_graph_path: Path | None = None


class OrchestratorError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def checkpoint_path() -> Path:
    return db_path().parent / "orchestrator_checkpoints.sqlite"


def graph():
    """The compiled graph, created once per database location (tests and demos may point the app at another database)."""
    global _graph, _graph_path
    path = checkpoint_path()
    with _lock:
        if _graph is None or _graph_path != path:
            from langgraph.checkpoint.sqlite import SqliteSaver
            path.parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(str(path), check_same_thread=False)
            _graph = build_graph(SqliteSaver(conn))
            _graph_path = path
        return _graph


def _finish(run_id: str, result: dict | None) -> None:
    """Records how a graph invocation ended: waiting for approval, or finished with an outcome."""
    emit = Emitter(run_id)
    snapshot = graph().get_state({"configurable": {"thread_id": run_id}})
    values = dict(snapshot.values or {})
    if snapshot.next and snapshot.tasks and any(t.interrupts for t in snapshot.tasks):
        store.update_run(run_id, status="awaiting_approval")
        return
    outcome = values.get("outcome") or ("failed" if values.get("halt") else "completed")
    status = "failed" if outcome == "failed" else "completed"
    store.update_run(run_id, status=status, error=values.get("error"), state={k: v for k, v in values.items() if k != "options"})
    emit("run_finished", None, outcome=outcome, status=status, message=values.get("error"), technical=values.get("technical"))


def _worker(run_id: str, payload) -> None:
    try:
        graph().invoke(payload, {"configurable": {"thread_id": run_id}, "recursion_limit": 60})
        _finish(run_id, None)
    except Exception as exc:  # noqa: BLE001
        technical = f"{type(exc).__name__}: {str(exc)[:300]}"
        plain = "The run stopped because of an internal error."
        Emitter(run_id)("failed", None, message=plain, technical=technical)
        store.update_run(run_id, status="failed", error=plain)
        Emitter(run_id)("run_finished", None, outcome="failed", status="failed", message=plain, technical=technical)


def start(mode: str, *, incident_id: str | None = None, replay_id: str | None = None, proposal_id: str | None = None, options: dict | None = None, investigator_version: str | None = None) -> dict:
    if mode not in ("live", "improve_only"):
        raise OrchestratorError("invalid", "mode must be live or improve_only")
    if mode == "live" and not incident_id:
        raise OrchestratorError("invalid", "live mode needs an incident or a replay")
    if store.running_run() or any(r["status"] == "awaiting_approval" for r in store.list_runs(20)):
        raise OrchestratorError("conflict", "Another orchestrator run is active or waiting for approval. Finish or reject it first.")
    if not (options or {}).get("shift"):
        from ..shift import store as shift_store
        if shift_store.active_shift():
            raise OrchestratorError("conflict", "A batch is running. Stop it or let it finish first.")
    active = versions.active_version()
    if investigator_version and investigator_version != active:
        info = versions.get_version(investigator_version)
        if info is None or not info["valid"]:
            raise OrchestratorError("invalid", f"Version {investigator_version} cannot be used")
        active = investigator_version  # the version under test; promotion is still judged against the version actually in use
    run = store.create_run(mode, incident_id=incident_id, active_version=active, proposal_id=proposal_id, replay_id=replay_id, options=options)
    Emitter(run["id"])("run_started", None, mode=mode, active_version=active, incident_id=incident_id, replay_id=replay_id, proposal_id=proposal_id)
    payload = {"run_id": run["id"], "mode": mode, "incident_id": incident_id, "replay_id": replay_id, "proposal_id": proposal_id, "active_version": active, "attempt": 0, "options": options or {}}
    threading.Thread(target=_worker, args=(run["id"], payload), daemon=True).start()
    return run


def decide(run_id: str, approved: bool, reason: str) -> dict:
    run = store.get_run(run_id)
    if run is None:
        raise OrchestratorError("not_found", "Unknown run")
    if run["status"] != "awaiting_approval":
        raise OrchestratorError("conflict", "This run is not waiting for approval")
    threading.Thread(target=_worker, args=(run_id, Command(resume={"approved": approved, "reason": (reason or "")[:500]})), daemon=True).start()
    return store.get_run(run_id)  # type: ignore[return-value]


def recover() -> None:
    store.recover_interrupted()
