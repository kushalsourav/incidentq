"""Evidence graph and timeline endpoints. Read-only."""
from __future__ import annotations
from fastapi import APIRouter, HTTPException, Query
from .graph import service

router = APIRouter()
CODES = {"not_found": 404, "invalid": 422}


def _call(fn, *args, **kwargs):
    try:
        return fn(*args, **kwargs)
    except service.GraphError as exc:
        raise HTTPException(CODES[exc.code], str(exc)) from exc


@router.get("/api/incidents/{incident_id}/graph")
def get_graph(incident_id: str, run_id: str | None = Query(None, max_length=64), detection_run_id: str | None = Query(None, max_length=64), include_merged: bool = True,
              service_name: str | None = Query(None, alias="service", max_length=100), min_level: str | None = Query(None, max_length=10),
              since: str | None = Query(None, max_length=40), until: str | None = Query(None, max_length=40), max_nodes: int = Query(60, ge=5, le=200)):
    return _call(service.graph, incident_id, run_id=run_id, detection_run_id=detection_run_id, include_merged=include_merged, service=service_name,
                 min_level=min_level, since=since, until=until, max_nodes=max_nodes)


@router.get("/api/incidents/{incident_id}/timeline")
def get_timeline(incident_id: str, include_merged: bool = True, limit: int = Query(200, ge=1, le=500)):
    return _call(service.timeline, incident_id, include_merged, limit)
