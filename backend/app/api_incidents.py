"""Detection, time-series and incident-management endpoints. Local development only: unauthenticated."""
from __future__ import annotations
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from . import incidents_mgmt as mgmt
from .detection import service as detection
from .detection.timeseries import TooManyBuckets

router = APIRouter()
CODES = {"not_found": 404, "invalid": 422, "conflict": 409}


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class StatusIn(_In):
    status: str = Field(max_length=30)
    reason: str | None = Field(default=None, max_length=500)


class SeverityIn(_In):
    severity: str = Field(max_length=20)


class ServicesIn(_In):
    services: list = Field(max_length=100)


class NoteIn(_In):
    text: str = Field(max_length=5000)


class MergeIn(_In):
    source_incident_id: str = Field(max_length=100)


def _mgmt(fn, *args):
    try:
        return fn(*args)
    except mgmt.MgmtError as exc:
        raise HTTPException(CODES[exc.code], str(exc)) from exc


def _det(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except detection.DetectionError as exc:
        raise HTTPException(CODES[exc.code], str(exc)) from exc


@router.post("/api/incidents/{incident_id}/detections", status_code=201)
def run_detection(incident_id: str):
    return _det(detection.run_detection, incident_id, actor=mgmt.USER)


@router.get("/api/incidents/{incident_id}/detections")
def list_detections(incident_id: str):
    return {"items": _det(detection.list_runs, incident_id)}


@router.get("/api/detections/{run_id}")
def get_detection(run_id: str):
    run = detection.get_run(run_id)
    if not run:
        raise HTTPException(404, "Detection run not found")
    return run


@router.get("/api/incidents/{incident_id}/timeseries")
def get_timeseries(incident_id: str, bucket_seconds: int = Query(60, ge=1, le=86400), include_merged: bool = False):
    try:
        return _det(detection.timeseries, incident_id, bucket_seconds, include_merged)
    except TooManyBuckets as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/api/incidents/{incident_id}/status")
def change_status(incident_id: str, body: StatusIn):
    return _mgmt(mgmt.set_status, incident_id, body.status, body.reason)


@router.post("/api/incidents/{incident_id}/severity")
def change_severity(incident_id: str, body: SeverityIn):
    return _mgmt(mgmt.set_severity, incident_id, body.severity)


@router.post("/api/incidents/{incident_id}/services")
def change_services(incident_id: str, body: ServicesIn):
    return _mgmt(mgmt.set_services, incident_id, body.services)


@router.post("/api/incidents/{incident_id}/notes", status_code=201)
def add_note(incident_id: str, body: NoteIn):
    return _mgmt(mgmt.add_note, incident_id, body.text)


@router.get("/api/incidents/{incident_id}/history")
def get_history(incident_id: str):
    return {"items": _mgmt(mgmt.history, incident_id)}


@router.post("/api/incidents/{incident_id}/merge")
def merge_incident(incident_id: str, body: MergeIn):
    return _mgmt(mgmt.merge, incident_id, body.source_incident_id)
