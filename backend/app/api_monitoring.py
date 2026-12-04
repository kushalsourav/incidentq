"""Public datasets, live sources, syncs and notifications. Local development only: unauthenticated."""
from __future__ import annotations
import json
import os
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from . import judge
from .api_investigations import provider_source
from .benchmark_dir import EXTERNAL_DIR, PUBLIC_DIR
from .datasets import loghub, petshop, rcaeval
from .monitoring import service as mon
from .monitoring.sync import sync_source
from .store import connect

router = APIRouter()
CODES = {"not_found": 404, "invalid": 422, "conflict": 409}


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class PetshopImportIn(_In):
    scenarios: list[str] | None = Field(default=None, max_length=10)
    splits: list[str] | None = Field(default=None, max_length=4)
    limit: int | None = Field(default=None, ge=1, le=100)


class LoghubImportIn(_In):
    systems: list[str] | None = Field(default=None, max_length=10)


class SourceIn(_In):
    kind: str = Field(max_length=30)
    name: str = Field(max_length=100)
    config: dict
    poll_interval_s: int = Field(default=300, ge=60, le=86400)
    auto_investigate: bool = False


class EnabledIn(_In):
    enabled: bool


def _err(exc: Exception):
    raise HTTPException(CODES.get(getattr(exc, "code", "invalid"), 422), str(exc)) from exc


def dataset_root(name: str) -> Path:
    env = os.environ.get(f"INCIDENTIQ_{name.upper()}_DIR")
    return Path(env) if env else EXTERNAL_DIR / name


def _fetch_record(root: Path) -> dict | None:
    p = root / "fetch_record.json"
    if not p.exists():
        return None
    rec = json.loads(p.read_text())
    return {"commit": rec.get("commit"), "fetched_at": rec.get("fetched_at"), "files": len(rec.get("files", []))}


@router.get("/api/datasets")
def list_datasets():
    with connect() as conn:
        counts = {r["k"]: r["n"] for r in conn.execute("SELECT substr(id, 1, instr(id, '_') - 1) AS k, COUNT(*) AS n FROM incidents WHERE source_kind='public-dataset' GROUP BY k")}
    ps, lh = dataset_root("petshop"), dataset_root("loghub")
    from .dataset_catalog import catalog
    return {"catalog": catalog(), "items": [
        {"id": "petshop", "name": "Amazon PetShop RCA dataset", "upstream": petshop.UPSTREAM, "commit": petshop.COMMIT, "license": petshop.LICENSE, "citation": petshop.CITATION,
         "content": "Latency, request and availability metrics from 41 components; 68 injected performance issues with root-cause labels.",
         "labels": "Root-cause labels are used by the evaluator only.", "fetched": _fetch_record(ps), "available_issues": len(petshop.discover_issues(ps / "raw")) if (ps / "raw").exists() else 0,
         "imported": counts.get("petshop", 0), "fetch_command": "python3 scripts/datasets/fetch_petshop.py"},
        {"id": "loghub", "name": "Loghub 2k log samples", "upstream": loghub.UPSTREAM, "commit": loghub.COMMIT, "license": loghub.TERMS, "citation": loghub.LOGHUB_CITATION,
         "content": "2,000-line samples of Apache, BGL, HDFS, Linux and OpenSSH logs.", "labels": "No incident-level root cause: evaluations stay unverified.",
         "fetched": _fetch_record(lh), "available_issues": sum(1 for s in loghub.SYSTEMS if (lh / "raw" / s / f"{s}_2k.log_structured.csv").exists()),
         "imported": counts.get("loghub", 0), "fetch_command": "python3 scripts/datasets/fetch_loghub.py"},
    ]}


_SCENARIO = __import__("re").compile(r"^[a-z0-9_]{1,40}$")
@router.get("/api/incidents/{incident_id}/component-graph")
def component_graph(incident_id: str):
    """Component dependency graph of a PetShop case, read from the dataset's graph.csv. 404 for other cases."""
    from .store import get_incident
    inc = get_incident(incident_id)
    path = ((inc or {}).get("provenance") or {}).get("path") or ""
    parts = path.split("/")
    if not inc or inc.get("source_kind") != "public-dataset" or len(parts) < 3 or parts[0] != "dataset" or not _SCENARIO.match(parts[1]):
        raise HTTPException(404, "No component graph for this case")
    f = dataset_root("petshop") / "raw" / "dataset" / parts[1] / "graph.csv"
    if not f.is_file():
        f = PUBLIC_DIR / "petshop_graphs" / f"{parts[1]}.csv"  # committed copy used by the demo image
    if not f.is_file():
        raise HTTPException(404, "The dataset's component graph has not been downloaded")
    try:
        return petshop.parse_graph_csv(f.read_bytes()) | {"scenario": parts[1]}
    except petshop.InvalidEvidence as exc:
        raise HTTPException(422, str(exc)) from exc
@router.post("/api/datasets/petshop/import")
def import_petshop(body: PetshopImportIn):
    try:
        return petshop.import_petshop(dataset_root("petshop"), scenarios=body.scenarios, splits=body.splits, limit=body.limit)
    except FileNotFoundError as exc:
        raise HTTPException(409, str(exc)) from exc


@router.post("/api/datasets/rcaeval/import")
def import_rcaeval():
    """Imports the two RCAEval cases the product ships with (fetch them first with scripts/datasets/fetch_rcaeval.py)."""
    try:
        return rcaeval.import_rcaeval(dataset_root("rcaeval"))
    except FileNotFoundError as exc:
        raise HTTPException(409, str(exc)) from exc
@router.post("/api/datasets/loghub/import")
def import_loghub(body: LoghubImportIn):
    if body.systems and any(s not in loghub.SYSTEMS for s in body.systems):
        raise HTTPException(422, f"systems must be among {', '.join(loghub.SYSTEMS)}")
    try:
        return loghub.import_loghub(dataset_root("loghub"), body.systems)
    except FileNotFoundError as exc:
        raise HTTPException(409, str(exc)) from exc


@router.get("/api/sources")
def list_sources():
    return {"items": [_public(s) for s in mon.list_sources()], "scheduler": os.environ.get("INCIDENTIQ_SCHEDULER", "off").lower() == "on" and not judge.enabled()}


def _public(s: dict) -> dict:
    """Source config never holds secrets; for OpenSearch report only whether the password variable is set."""
    cfg = dict(s["config"])
    if cfg.get("password_env") and str(cfg["password_env"]).startswith("INCIDENTIQ_OPENSEARCH_"):
        cfg["password_env_set"] = bool(os.environ.get(cfg["password_env"]))
    return {**s, "config": cfg}


@router.post("/api/sources", status_code=201)
def create_source(body: SourceIn):
    try:
        return _public(mon.create_source(body.kind, body.name, body.config, body.poll_interval_s, body.auto_investigate))
    except mon.MonitoringError as exc:
        _err(exc)


@router.get("/api/sources/{sid}")
def get_source(sid: str):
    s = mon.get_source(sid)
    if not s:
        raise HTTPException(404, "Source not found")
    return _public(s)


@router.post("/api/sources/{sid}/enabled")
def set_enabled(sid: str, body: EnabledIn):
    try:
        return _public(mon.set_enabled(sid, body.enabled))
    except mon.MonitoringError as exc:
        _err(exc)


@router.post("/api/sources/{sid}/sync")
def sync_now(sid: str, source=Depends(provider_source)):
    try:
        return sync_source(sid, provider_source=source)
    except mon.MonitoringError as exc:
        _err(exc)


@router.get("/api/sources/{sid}/syncs")
def list_syncs(sid: str, limit: int = Query(50, ge=1, le=200)):
    if not mon.get_source(sid):
        raise HTTPException(404, "Source not found")
    return {"items": mon.list_syncs(sid, limit)}


@router.get("/api/notifications")
def notifications(unread: bool = False, limit: int = Query(100, ge=1, le=500)):
    return mon.list_notifications(unread, limit)


@router.post("/api/notifications/read-all")
def read_all():
    return {"marked": mon.mark_read(None)}


@router.post("/api/notifications/{nid}/read")
def read_one(nid: str):
    try:
        return {"marked": mon.mark_read(nid)}
    except mon.MonitoringError as exc:
        _err(exc)
