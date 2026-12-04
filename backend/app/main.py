"""Local FastAPI app. Unauthenticated; NOT production hardened or publicly deployable."""
from __future__ import annotations

import asyncio
import contextlib
import os
from contextlib import asynccontextmanager
from typing import Literal

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from . import judge, keepalive
from .envfile import load_env_file
from .api_graph import router as graph_router
from .api_improvement import router as improvement_router
from .api_monitoring import router as monitoring_router
from .api_model import router as model_router
from .api_orchestrator import router as orchestrator_router
from .api_shift import router as shift_router
from .api_outage import router as outage_router
from .api_import import router as import_router
from .api_incidents import router as incidents_router
from .api_investigations import health_payload, provider_source, router as investigations_router
from .cases import auto_detect, seed_controlled_cases
from .ingestion import InvalidEvidence, insert_incident, parse_evidence, MAX_BYTES
from .improvement.benchmark import recover_interrupted as recover_benchmarks
from .bodylimit import BodyLimitMiddleware
from .readonly import ReadOnlyMiddleware
from .runs_store import recover_interrupted
from .store import count_evidence, get_incident, initialize, list_evidence, list_incidents



@asynccontextmanager
async def lifespan(app: FastAPI):
    load_env_file()  # optional backend/.env; real environment variables win
    judge.seed_database()  # judge mode only: every start begins from the demo snapshot (raises, and the server does not start, if there is none)
    keepalive.install_log_filter()  # /ping is not written to the request log
    initialize()
    recover_interrupted()
    recover_benchmarks()
    from .orchestrator import service as orchestrator_service
    from .live import replay as live_replay
    orchestrator_service.recover()
    from .shift import store as shift_store
    shift_store.recover_interrupted()
    live_replay.recover_interrupted()
    seed_controlled_cases()
    judge.check_replayable()  # judge mode: refuse to start on a snapshot with nothing to replay live
    task = None
    from .monitoring import scheduler
    if scheduler.enabled():
        task = asyncio.create_task(scheduler.run_forever(provider_source))
    # Last, so it never delays start-up. It touches nothing but its own public address.
    keepalive_task = asyncio.create_task(keepalive.run_forever()) if keepalive.enabled() else None
    yield
    for running in (keepalive_task, task):
        if running:
            running.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await running


app = FastAPI(title="IncidentIQ Local API", version="0.2.0", lifespan=lifespan)
def allowed_origins() -> list[str]:
    """The local development origins plus the comma-separated INCIDENTIQ_ALLOWED_ORIGINS (for example the public address of the web app)."""
    local = ["http://localhost:3000", "http://127.0.0.1:3000"]
    extra = [o.strip().rstrip("/") for o in os.environ.get("INCIDENTIQ_ALLOWED_ORIGINS", "").split(",") if o.strip() and o.strip() != "*"]
    return local + [o for o in extra if o not in local]
app.add_middleware(CORSMiddleware, allow_origins=allowed_origins(), allow_credentials=False, allow_methods=["GET", "POST"], allow_headers=["*"])
app.add_middleware(ReadOnlyMiddleware)
app.add_middleware(judge.JudgeCodeMiddleware)  # judge mode: every write needs the judge code; checked before any body is read
app.add_middleware(BodyLimitMiddleware)  # outermost: runs before read-only and before any body parsing
app.include_router(investigations_router)
app.include_router(incidents_router)
app.include_router(graph_router)
app.include_router(improvement_router)
app.include_router(monitoring_router)
app.include_router(model_router)
app.include_router(orchestrator_router)
app.include_router(shift_router)
app.include_router(outage_router)
app.include_router(import_router)


@app.get("/ping", include_in_schema=False)
async def ping():
    """Liveness for the host's health check and the keep-alive. No database, no model, no auth, and not written to the request log."""
    return {"ok": True}
@app.post("/api/judge/check")
def judge_check():
    """Reached only with a valid judge code (or outside judge mode). The web app uses it to test a code before it keeps it for the session."""
    return {"ok": True, "judge_mode": judge.enabled()}
@app.get("/health")
def health(source=Depends(provider_source)):
    return health_payload(source)


@app.get("/api/incidents")
def incidents():
    """Every incident, each with how many investigations it has had. The Incidents page lists only the ones that were investigated."""
    from .store import connect
    with connect() as conn:
        counts = {r["incident_id"]: r["n"] for r in conn.execute("SELECT incident_id, COUNT(*) AS n FROM investigation_runs GROUP BY incident_id")}
    from . import catalog
    return {"items": [{**i, "run_count": counts.get(i["id"], 0)} for i in list_incidents() if catalog.is_visible(i)]}


@app.get("/api/incidents/{incident_id}")
def incident(incident_id: str):
    result = get_incident(incident_id)
    if not result:
        raise HTTPException(404, "Incident not found")
    return result


@app.get("/api/incidents/{incident_id}/evidence")
def evidence(incident_id: str, query: str | None = Query(None, max_length=200), limit: int = Query(200, ge=1, le=500),
             offset: int = Query(0, ge=0), order: Literal["time", "line"] = Query("line")):
    """Bounded, paginated, read-only evidence list. `truncated` is true when rows remain after this page."""
    if not get_incident(incident_id):
        raise HTTPException(404, "Incident not found")
    items = list_evidence(incident_id, query, limit, offset=offset, order=order)
    total = count_evidence(incident_id, query)
    return {"items": items, "total": total, "limit": limit, "offset": offset, "truncated": offset + len(items) < total}


@app.post("/api/incidents/upload", status_code=201)
async def upload(file: UploadFile = File(...), title: str = Form("Imported incident")):
    if not title.strip() or len(title) > 200:
        raise HTTPException(422, "Title must be 1–200 characters")
    try:
        contents = await file.read(MAX_BYTES + 1)
        records = parse_evidence(contents, file.filename or "")
        from .ingestion import redact as _redact
        created = insert_incident(_redact(title.strip()), "user-upload", records)
        auto_detect(created["id"])
        return get_incident(created["id"])
    except InvalidEvidence as exc:
        raise HTTPException(422, str(exc)) from exc
    finally:
        await file.close()
