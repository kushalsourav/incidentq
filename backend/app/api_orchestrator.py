"""Orchestrator runs, their event stream, human approval, and live replays of dataset issues. Local development; public read-only mode blocks every POST."""
from __future__ import annotations
import asyncio
import json
from datetime import datetime
from typing import Literal
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sse_starlette.sse import EventSourceResponse
from . import judge
from .improvement import proposals, versions
from .live import replay
from .orchestrator import service, store

router = APIRouter()
CODES = {"not_found": 404, "invalid": 422, "conflict": 409}


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ReplayIn(_In):
    dataset: str = Field(default="petshop", max_length=20)
    scenario: str | None = Field(default=None, max_length=40, pattern=r"^[a-z0-9_]+$")  # PetShop traffic scenario; with no issue, "surprise me" picks inside it
    issue: str | None = Field(default=None, max_length=200)
    speed: float = Field(default=1.0, ge=1.0, le=120.0)
    investigator_version: str | None = Field(default=None, max_length=40)
    full_loop: bool = True
    model: Literal["auto", "openrouter", "gemini"] = "auto"
class RunIn(_In):
    mode: str = Field(max_length=20)
    incident_id: str | None = Field(default=None, max_length=200)
    replay: ReplayIn | None = None
    proposal_id: str | None = Field(default=None, max_length=64)
    heldout_petshop_cases: int = Field(default=0, ge=0, le=16)
    investigator_version: str | None = Field(default=None, max_length=40)
    full_loop: bool = True
    investigate_anyway: bool = False
    suggest_only: bool = False
    model: Literal["auto", "openrouter", "gemini"] = "auto"  # the model the agents of this run use


class DecisionIn(_In):
    reason: str = Field(default="", max_length=500)


def _fail(exc: Exception):
    raise HTTPException(CODES.get(getattr(exc, "code", "invalid"), 422), str(exc)) from exc


def _latest_by_kind(run_id: str) -> dict:
    """The last event of each kind, so a client can draw the current picture without reading every event."""
    out: dict = {}
    after = 0
    while True:
        batch = store.events_after(run_id, after, 500)
        if not batch:
            return out
        for e in batch:
            out[e["kind"]] = {"id": e["id"], "node": e["node"], "at": e["at"], **e["data"]}
            after = e["id"]


def _view(run: dict) -> dict:
    cand = run.get("candidate_version") or (run.get("state") or {}).get("candidate_version")
    info = versions.get_version(cand) if cand else None
    rep = replay.get(run["replay_id"]) if run.get("replay_id") else None
    return {**run, "latest": _latest_by_kind(run["id"]), "candidate": info, "replay": rep}


@router.post("/api/orchestrator/runs", status_code=202)
def start_run(body: RunIn):
    kind = "loop" if (body.mode != "live" or body.full_loop) else "investigation"  # judge mode: a full loop and an investigation-only run have separate daily limits
    counted = judge.reserve(kind)
    try:
        return _start_run(body)
    except BaseException:
        if counted:
            judge.refund(kind)
        raise
def _start_run(body: RunIn):
    if body.model != "auto":  # refuse early, in plain words, instead of failing inside the run
        from .investigator.provider import ProviderUnavailable, get_provider
        try:
            get_provider(choice=body.model)
        except ProviderUnavailable as exc:
            raise HTTPException(503, str(exc)) from exc
    try:
        rep = None
        incident_id, replay_id = body.incident_id, None
        if body.replay is not None:
            rep = replay.start(body.replay.dataset, body.replay.issue, body.replay.speed, body.replay.scenario)
            incident_id, replay_id = rep["incident_id"], rep["id"]
        try:
            run = service.start(body.mode, incident_id=incident_id, replay_id=replay_id, proposal_id=body.proposal_id, options={"heldout_petshop_cases": body.heldout_petshop_cases, "full_loop": body.full_loop, "investigate_anyway": body.investigate_anyway, "suggest_only": body.suggest_only, "model": body.model}, investigator_version=body.investigator_version)
        except Exception:
            if rep:
                replay.request_stop(rep["id"])
            raise
        if rep:
            replay._update(rep["id"], orchestrator_run_id=run["id"])
        return _view(run)
    except (service.OrchestratorError, replay.ReplayError) as exc:
        _fail(exc)


@router.get("/api/orchestrator/runs")
def list_runs():
    runs = store.list_runs(50)
    return {"items": [{k: r[k] for k in ("id", "created_at", "updated_at", "mode", "status", "incident_id", "active_version", "candidate_version", "proposal_id", "replay_id", "error")}
                      | {"outcome": (r.get("state") or {}).get("outcome")} for r in runs]}


@router.get("/api/orchestrator/runs/{run_id}")
def get_run(run_id: str):
    run = store.get_run(run_id)
    if run is None:
        raise HTTPException(404, "Unknown run")
    return _view(run)


@router.get("/api/orchestrator/runs/{run_id}/events")
async def run_events(run_id: str, after: int = Query(default=0, ge=0), replay_speed: float | None = Query(default=None, ge=0.5, le=60)):
    """Server-Sent Events. A finished run streams its stored events and then an `end` event. With replay_speed the stored events are paced by their original timing."""
    if store.get_run(run_id) is None:
        raise HTTPException(404, "Unknown run")

    async def gen():
        last, prev_at = after, None
        while True:
            batch = store.events_after(run_id, last)
            for e in batch:
                if replay_speed and prev_at is not None:
                    gap = (datetime.fromisoformat(e["at"]) - prev_at).total_seconds()
                    await asyncio.sleep(max(0.0, min(gap / replay_speed, 1.5)))
                prev_at = datetime.fromisoformat(e["at"])
                last = e["id"]
                yield {"id": str(e["id"]), "event": e["kind"], "data": json.dumps(e)}
            run = store.get_run(run_id)
            if not batch and run and run["status"] in ("completed", "failed"):
                yield {"event": "end", "data": json.dumps({"status": run["status"]})}
                return
            if not batch:
                await asyncio.sleep(0.4)

    return EventSourceResponse(gen(), ping=15)


@router.post("/api/orchestrator/runs/{run_id}/approve")
def approve(run_id: str, body: DecisionIn | None = None):
    try:
        return _view(service.decide(run_id, True, (body.reason if body else "")))
    except service.OrchestratorError as exc:
        _fail(exc)


@router.post("/api/orchestrator/runs/{run_id}/reject")
def reject(run_id: str, body: DecisionIn | None = None):
    try:
        return _view(service.decide(run_id, False, (body.reason if body else "")))
    except service.OrchestratorError as exc:
        _fail(exc)


@router.post("/api/proposals/{pid}/improve-with-agent", status_code=202)
def improve_from_proposal(pid: str):
    """'Improve with agent': an improve-only run that starts from a saved proposal's failures."""
    p = proposals.get(pid)
    if p is None:
        raise HTTPException(404, "Unknown proposal")
    counted = judge.reserve("loop")
    try:
        return _view(service.start("improve_only", proposal_id=pid))
    except service.OrchestratorError as exc:
        if counted:
            judge.refund("loop")
        _fail(exc)


# ---------------------------------------------------------------- live replays
@router.get("/api/live/candidates")
def live_candidates(dataset: str = Query(default="petshop", max_length=20), scenario: str | None = Query(default=None, max_length=40, pattern=r"^[a-z0-9_]+$")):
    from .dataset_catalog import scenario_of
    items = [{"id": c["id"], "title": c["title"], "events": c["event_count"], "scenario": scenario_of(c["provenance"])} for c in replay.source_candidates(dataset, scenario)]
    used = {r["source_incident_id"] for r in replay.list_replays(500)}
    return {"dataset": dataset, "items": [{**i, "replayed": i["id"] in used} for i in items]}


@router.get("/api/catalog")
def list_catalog():
    """The four datasets with their sample incidents, and all ten incidents, each with whether it is available here and its latest saved run."""
    from . import catalog
    return catalog.listing()
@router.get("/api/live/replays")
def live_replays():
    return {"items": replay.list_replays(30)}


@router.get("/api/live/replays/{rid}")
def live_replay(rid: str):
    r = replay.get(rid)
    if r is None:
        raise HTTPException(404, "Unknown replay")
    return r


@router.post("/api/live/replays", status_code=202)
def start_live(body: ReplayIn):
    """Starts a replay and an orchestrator run in live mode on it."""
    return start_run(RunIn(mode="live", replay=body, investigator_version=body.investigator_version, full_loop=body.full_loop, model=body.model))


@router.get("/api/orchestrator/budget")
def budget(version: str | None = Query(default=None, max_length=40), heldout_petshop_cases: int = Query(default=0, ge=0, le=16),
           model: Literal["auto", "openrouter", "gemini"] = Query(default="auto")):
    """Free-model requests left today and what one full loop could need, so the screen can disable the loop when the budget is too low."""
    from .investigator import model_policy as mp
    from .investigator.provider import ProviderUnavailable, get_provider
    from .orchestrator import graph as g
    from .improvement import benchmark
    v = version or versions.active_version()
    try:
        provider = get_provider(choice=model)
    except ProviderUnavailable as exc:
        text = "No investigator model is set up on this machine." if "INCIDENTIQ_" in str(exc) else str(exc)[:200]
        return {"available": False, "reason": text, "version": v}
    try:
        est = g.estimate_loop(v, provider, {"heldout_petshop_cases": heldout_petshop_cases})
    except versions.VersionError as exc:
        raise HTTPException(404, str(exc)) from exc
    reserve = benchmark.reserve_requests()
    if not mp.is_remote_free(provider):
        return {"available": True, "limited": False, "version": v, "model_id": provider.model_id, "estimate": est, "reserve": reserve, "remaining": None, "sufficient_for_loop": True, "sufficient_for_investigation": True}
    cap = provider.capacity() if hasattr(provider, "capacity") else {"available": False}
    if not cap.get("available"):
        return {"available": False, "reason": "The daily request count could not be read.", "version": v, "estimate": est}
    free = cap["free_model_daily_requests"]
    remaining = free["remaining"]
    return {"available": True, "limited": True, "version": v, "model_id": provider.model_id, "estimate": est, "reserve": reserve, "remaining": remaining, "limit": free.get("limit"),
            "sufficient_for_loop": remaining >= est["total"] + reserve, "sufficient_for_investigation": remaining >= est["investigation_only"] + reserve,
            "resets_at": g.reset_words(provider)}


@router.post("/api/live/replays/{rid}/stop")
def stop_live(rid: str):
    if replay.get(rid) is None:
        raise HTTPException(404, "Unknown replay")
    replay.request_stop(rid)
    return replay.get(rid)


# ---------------------------------------------------------------- service health
@router.get("/api/incidents/{incident_id}/health")
def incident_health(incident_id: str, at: str | None = Query(default=None, max_length=40)):
    """One entry per service from the metrics that had arrived by `at` (all of them when omitted). Rules only; nothing here says why a service changed."""
    from . import health
    from .store import get_incident
    if get_incident(incident_id) is None:
        raise HTTPException(404, "Unknown incident")
    return health.compute(incident_id, at)


@router.get("/api/incidents/{incident_id}/repair-plan")
def incident_repair_plan(incident_id: str, run_id: str | None = Query(default=None, max_length=64), at: str | None = Query(default=None, max_length=40)):
    """The rule-based repair plan for a saved case: what the planner would pick if the referee proved the cause, the gate's result, and the repair agent's explanation if a run stored one.
    Nothing is executed; this only reads saved records and the metrics."""
    from . import runs_store as rs
    from .evaluation import service as evaluation_service
    from .repair import planner
    from .store import connect, get_incident
    if get_incident(incident_id) is None:
        raise HTTPException(404, "Unknown incident")
    runs = [r for r in rs.list_runs(incident_id) if r.get("answer")]
    run = next((r for r in runs if r["id"] == run_id), None) if run_id else (runs[0] if runs else None)
    ev = None
    if run:
        evs = evaluation_service.list_evaluations(run["id"])
        ev = evaluation_service.get_evaluation(evs[0]["id"], withhold_heldout_outcomes=False) if evs else None
    if at is None:  # stored cases carry the dataset's alarm row: look at the services as they were then
        with connect() as conn:
            row = conn.execute("SELECT ts_utc FROM evidence WHERE incident_id=? AND message LIKE 'Observed symptom%' LIMIT 1", (incident_id,)).fetchone()
        at = row["ts_utc"] if row and row["ts_utc"] else None
    plan = planner.plan_repair(incident_id, ev, at=at)
    explanation = None
    saved_plan = None  # a plan the repair agent proposed in a saved run (rules checked it then); shown as it was
    for r in store.list_runs(50):
        if r.get("incident_id") == incident_id:
            for e in reversed(store.events_after(r["id"], 0, 500)):
                if e["kind"] == "repair_explained" and explanation is None:
                    explanation = {**e["data"], "run_id": r["id"]}
                if e["kind"] == "repair_planned" and saved_plan is None and (e["data"].get("plan") or {}).get("source") == "agent":
                    saved_plan = e["data"]["plan"]
        if explanation or saved_plan:
            break
    if saved_plan:
        plan = saved_plan
    return {"run_id": run["id"] if run else None, "run_version": run["agent_config_version"] if run else None, "at": at, "plan": plan, "explanation": explanation}
