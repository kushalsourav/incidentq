"""Shifts: the one-button loop. Start one, watch its events, make the single decision it asks for, and replay saved ones. Local development; judge mode needs the code for every POST, and the public read-only mode blocks them."""
from __future__ import annotations
import asyncio
import json
from datetime import datetime
from typing import Literal
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sse_starlette.sse import EventSourceResponse
from . import judge
from .shift import driver, plan as shift_plan, store
router = APIRouter()
CODES = {"not_found": 404, "invalid": 422, "conflict": 409, "budget": 409, "unavailable": 503, "empty": 404, "timeout": 504}
class ShiftIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    incidents: int = Field(default=shift_plan.DEFAULT_INCIDENTS, ge=1, le=shift_plan.MAX_INCIDENTS)
    speed: float = Field(default=4.0, ge=1.0, le=120.0)
    model: Literal["auto", "openrouter", "gemini"] = "auto"
    scenario: str | None = Field(default=None, max_length=40, pattern=r"^[a-z0-9_]+$")  # PetShop traffic scenario; none means any
    pick: Literal["next", "random"] = "next"
class DecisionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    approved: bool
    reason: str = Field(default="", max_length=500)
def _view(s: dict) -> dict:
    return {k: v for k, v in s.items() if k != "options"} | {"sources": len(s["options"].get("sources", []))}
@router.get("/api/shifts/plan")
def shift_plan_view(incidents: int = Query(default=shift_plan.DEFAULT_INCIDENTS, ge=1, le=shift_plan.MAX_INCIDENTS), model: Literal["auto", "openrouter", "gemini"] = Query(default="auto"), scenario: str | None = Query(default=None, max_length=40, pattern=r"^[a-z0-9_]+$")):
    """Worst-case free-model requests of a shift, before it starts, and whether today's allowance covers them."""
    from .investigator.provider import ProviderUnavailable, get_provider
    from .improvement import versions
    try:
        provider = get_provider(choice=model)
    except ProviderUnavailable as exc:
        text = "No investigator model is set up on this machine." if "INCIDENTIQ_" in str(exc) else str(exc)[:200]
        return {"available": False, "reason": text, "incidents": incidents, "champion": versions.active_version(), "judge": _judge()}
    out = shift_plan.build(incidents, provider, choice=model)
    sources, replayed = shift_plan.pick_sources(incidents + shift_plan.SPARE_INCIDENTS, scenario)
    return {**out, "available_incidents": len(sources), "replayed_before": replayed, "judge": _judge()}
def _judge() -> dict | None:
    if not judge.enabled():
        return None
    u = judge.usage()["shift"]
    return {"shifts_used": u["used"], "shifts_limit": u["limit"]}
@router.post("/api/shifts", status_code=202)
def start_shift(body: ShiftIn):
    counted = judge.reserve("shift")
    try:
        return _view(driver.start(body.incidents, body.speed, body.model, body.scenario, body.pick == "random"))
    except driver.ShiftError as exc:
        if counted:
            judge.refund("shift")
        raise HTTPException(CODES.get(exc.code, 422), str(exc)) from exc
    except BaseException:
        if counted:
            judge.refund("shift")
        raise
class LoopIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sample: str = Field(min_length=1, max_length=120, pattern=r"^[A-Za-z0-9_\-]+$")
    model: Literal["auto", "openrouter", "gemini"] = "auto"
    speed: float = Field(default=4.0, ge=1.0, le=120.0)
@router.get("/api/loops/plan")
def loop_plan(sample: str = Query(..., max_length=120, pattern=r"^[A-Za-z0-9_\-]+$"), model: Literal["auto", "openrouter", "gemini"] = Query(default="auto")):
    """What a run of one sample can do today: the whole loop, the first three steps only, or a recording."""
    return {**driver.plan_loop(sample, model), "judge": _judge()}
@router.post("/api/loops", status_code=202)
def start_loop(body: LoopIn):
    """One sample, the whole loop (stream, investigate, referee, repair, learn, test, gate, your decision, re-runs). Watch it through the shift routes."""
    counted = judge.reserve("shift")
    try:
        return _view(driver.start_loop(body.sample, body.model, body.speed))
    except driver.ShiftError as exc:
        if counted:
            judge.refund("shift")
        raise HTTPException(CODES.get(exc.code, 422), str(exc)) from exc
    except BaseException:
        if counted:
            judge.refund("shift")
        raise
@router.get("/api/shifts")
def list_shifts():
    return {"items": [_view(s) for s in store.list_shifts(30)]}
@router.get("/api/shifts/{sid}")
def get_shift(sid: str):
    s = store.get(sid)
    if s is None:
        raise HTTPException(404, "Unknown batch")
    return _view(s)
@router.post("/api/shifts/{sid}/decision")
def decide_shift(sid: str, body: DecisionIn):
    try:
        return _view(driver.decide(sid, body.approved, body.reason))
    except driver.ShiftError as exc:
        raise HTTPException(CODES.get(exc.code, 422), str(exc)) from exc
    except Exception as exc:  # the learning run is not waiting any more
        if getattr(exc, "code", None) in CODES:
            raise HTTPException(CODES[exc.code], str(exc)) from exc
        raise
@router.post("/api/shifts/{sid}/stop")
def stop_shift(sid: str):
    s = driver.request_stop(sid)
    if s is None:
        raise HTTPException(404, "Unknown batch")
    return _view(s)
@router.get("/api/shifts/{sid}/events")
async def shift_events(sid: str, after: int = Query(default=0, ge=0), replay_speed: float | None = Query(default=None, ge=0.5, le=60)):
    """Server-Sent Events, like a run's. A finished shift streams its stored events and then an `end` event; with replay_speed they are paced by their original timing."""
    if store.get(sid) is None:
        raise HTTPException(404, "Unknown batch")
    async def gen():
        last, prev_at = after, None
        while True:
            batch = store.events_after(sid, last)
            for e in batch:
                if replay_speed and prev_at is not None:
                    gap = (datetime.fromisoformat(e["at"]) - prev_at).total_seconds()
                    await asyncio.sleep(max(0.0, min(gap / replay_speed, 1.5)))
                prev_at = datetime.fromisoformat(e["at"])
                last = e["id"]
                yield {"id": str(e["id"]), "event": e["kind"], "data": json.dumps(e)}
            s = store.get(sid)
            if not batch and s and s["status"] in store.TERMINAL:
                yield {"event": "end", "data": json.dumps({"status": s["status"]})}
                return
            if not batch:
                await asyncio.sleep(0.4)
    return EventSourceResponse(gen(), ping=15)
