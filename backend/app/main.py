"""Local FastAPI app. NOT production hardened or publicly deployable."""
from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from .ingestion import InvalidEvidence, insert_incident, parse_evidence, MAX_BYTES
from .store import get_incident, initialize, list_evidence, list_incidents

SAMPLE_PATH = Path(__file__).resolve().parents[2] / "datasets" / "controlled" / "checkout_connection_pool.jsonl"


@asynccontextmanager
async def lifespan(app: FastAPI):
    initialize()
    if not list_incidents() and SAMPLE_PATH.exists():
        records = parse_evidence(SAMPLE_PATH.read_bytes(), SAMPLE_PATH.name)
        insert_incident("Checkout timeout — controlled sample", "controlled-synthetic", records, "sample_checkout")
    yield


app = FastAPI(title="IncidentIQ Local Starter API", version="0.1.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"], allow_credentials=False, allow_methods=["GET", "POST"], allow_headers=["*"])


@app.get("/health")
def health():
    return {"status": "ok", "phase": "starter", "ai_investigator_available": False}


@app.get("/api/incidents")
def incidents():
    return {"items": list_incidents()}


@app.get("/api/incidents/{incident_id}")
def incident(incident_id: str):
    result = get_incident(incident_id)
    if not result:
        raise HTTPException(404, "Incident not found")
    return result


@app.get("/api/incidents/{incident_id}/evidence")
def evidence(incident_id: str, query: str | None = None):
    if not get_incident(incident_id):
        raise HTTPException(404, "Incident not found")
    return {"items": list_evidence(incident_id, query)}


@app.post("/api/incidents/upload", status_code=201)
async def upload(file: UploadFile = File(...), title: str = Form("Imported incident")):
    if not title.strip() or len(title) > 200:
        raise HTTPException(422, "Title must be 1–200 characters")
    try:
        contents = await file.read(MAX_BYTES + 1)
        records = parse_evidence(contents, file.filename or "")
        return insert_incident(title.strip(), "user-upload", records)
    except InvalidEvidence as exc:
        raise HTTPException(422, str(exc)) from exc
    finally:
        await file.close()
