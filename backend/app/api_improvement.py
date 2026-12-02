"""Agent versions, improvement proposals, benchmark reruns, comparison and regressions. Local development only."""
from __future__ import annotations
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, ConfigDict, Field
from . import judge
from .api_investigations import provider_source
from .improvement import benchmark, proposals, versions
from .investigator.provider import ProviderUnavailable

router = APIRouter()
CODES = {"not_found": 404, "invalid": 422, "conflict": 409, "capacity": 429}


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class BenchmarkIn(_In):
    agent_version: str = Field(max_length=40)
    suite: str = Field(default="controlled", max_length=20)
    split: str | None = Field(default=None, max_length=10)
    max_cases: int | None = Field(default=None, ge=1, le=100)
    # Optional pinned model for comparison runs; it must pass the same free-only policy. Default: INCIDENTIQ_MODEL_ID.
    model_id: str | None = Field(default=None, max_length=200)


class ActivateIn(_In):
    baseline_benchmark_id: str | None = Field(default=None, max_length=64)
    candidate_benchmark_id: str | None = Field(default=None, max_length=64)
    reason: str | None = Field(default=None, max_length=1000)
    force: bool = False


class RollbackIn(_In):
    reason: str | None = Field(default=None, max_length=1000)


class ProposalStatusIn(_In):
    status: str = Field(max_length=20)
    applied_version: str | None = Field(default=None, max_length=40)
    reason: str | None = Field(default=None, max_length=1000)


def _err(exc: Exception):
    detail = str(exc)
    if isinstance(exc, versions.VersionError) and exc.reasons:
        raise HTTPException(CODES[exc.code], {"message": detail, "reasons": exc.reasons}) from exc
    raise HTTPException(CODES[getattr(exc, "code", "invalid")], detail) from exc


@router.get("/api/agent-versions")
def list_versions():
    return {"active_version": versions.active_version(), "items": versions.discover(), "history": versions.history()}


class DryRunIn(_In):
    spec: dict
    incident_id: str = Field(max_length=200)
    arguments: dict = Field(default_factory=dict)
@router.get("/api/tool-primitives")
def tool_primitives():
    from .investigator import tool_specs
    return {"items": tool_specs.primitives_catalogue(), "limits": {"max_steps": tool_specs.MAX_STEPS, "max_output_rows": tool_specs.MAX_OUTPUT_ROWS, "max_specs_per_version": tool_specs.MAX_SPECS_PER_VERSION}}
@router.get("/api/agent-versions/{version}/tools")
def version_tools(version: str):
    """Built-in tools and spec tools of one version, with where each comes from."""
    from .investigator.tools import ToolRegistry
    v = versions.get_version(version)
    if v is None:
        raise HTTPException(404, "Unknown version")
    if not v["valid"]:
        return {"version": version, "valid": False, "error": v["error"], "items": []}
    cfg = versions.config_for(version)
    reg = ToolRegistry("none", None, list(cfg.tools), specs=cfg.tool_specs)
    src = reg.sources()
    return {"version": version, "valid": True, "items": [{"name": s["name"], "description": s["description"], "source": src[s["name"]], "parameters": s["parameters"]} for s in reg.schemas()]}
@router.post("/api/tool-specs/dry-run")
def dry_run_spec(body: DryRunIn):
    """Run a draft tool spec on one development incident and return its output. Held-out incidents are refused."""
    from .evaluation import service as evaluation_service
    from .investigator import tool_specs
    from .investigator.tools import ToolError, ToolRegistry
    from .store import get_incident
    if get_incident(body.incident_id) is None:
        raise HTTPException(404, "Unknown incident")
    if evaluation_service.is_heldout_incident(body.incident_id):
        raise HTTPException(403, "Dry runs are limited to development cases")
    try:
        spec = tool_specs.validate_spec(body.spec)
    except tool_specs.SpecError as exc:
        return {"ok": False, "stage": "validate", "error": str(exc)}
    reg = ToolRegistry(body.incident_id, specs=[spec])
    try:
        res = reg.execute(spec.name, body.arguments)
    except ToolError as exc:
        return {"ok": False, "stage": "run", "error": str(exc)}
    return {"ok": True, "name": spec.name, "output": res.data, "evidence_ids": res.evidence_ids, "truncated": res.truncated}
@router.post("/api/agent-versions/{version}/activate")
def activate(version: str, body: ActivateIn):
    try:
        base = benchmark.get(body.baseline_benchmark_id) if body.baseline_benchmark_id else None
        cand = benchmark.get(body.candidate_benchmark_id) if body.candidate_benchmark_id else None
        comp = None
        if base and cand and base["status"] == "completed" and cand["status"] == "completed":
            comp = benchmark.comparison(base["id"], cand["id"], withhold_heldout_outcomes=False)  # the guard classifies from stored values
        return versions.activate(version, base, cand, comp, body.reason, body.force)
    except (versions.VersionError, benchmark.BenchmarkError) as exc:
        _err(exc)


@router.post("/api/agent-versions/rollback")
def rollback(body: RollbackIn):
    try:
        return versions.rollback(body.reason)
    except versions.VersionError as exc:
        _err(exc)


@router.post("/api/evaluations/{evaluation_id}/proposals", status_code=201)
def create_proposal(evaluation_id: str):
    try:
        return proposals.create_from_evaluation(evaluation_id)
    except proposals.ProposalError as exc:
        _err(exc)


@router.get("/api/proposals")
def list_proposals(status: str | None = Query(None, max_length=20)):
    return {"items": proposals.list_proposals(status)}


@router.get("/api/proposals/{pid}")
def get_proposal(pid: str):
    p = proposals.get(pid)
    if not p:
        raise HTTPException(404, "Proposal not found")
    return p


@router.get("/api/proposals/{pid}/kiro-task", response_class=PlainTextResponse)
def proposal_task(pid: str):
    try:
        return proposals.kiro_task(pid)
    except proposals.ProposalError as exc:
        _err(exc)


@router.post("/api/proposals/{pid}/status")
def proposal_status(pid: str, body: ProposalStatusIn):
    try:
        return proposals.transition(pid, body.status, applied_version=body.applied_version, reason=body.reason)
    except proposals.ProposalError as exc:
        _err(exc)


@router.post("/api/benchmarks", status_code=202)
def start_benchmark(body: BenchmarkIn, background: BackgroundTasks, source=Depends(provider_source)):
    try:
        provider = source.get(body.model_id) if body.model_id else source.get()
    except ProviderUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    counted = judge.reserve("loop")  # a benchmark spends as many model requests as a loop does, so judge mode counts it as one
    try:
        bm = benchmark.create(body.agent_version, provider, body.suite, body.split, body.max_cases)
    except (versions.VersionError, benchmark.BenchmarkError) as exc:
        if counted:
            judge.refund("loop")
        _err(exc)
    background.add_task(benchmark.execute, bm["id"], provider)
    return bm


@router.get("/api/benchmarks")
def list_benchmarks():
    return {"items": benchmark.list_benchmarks()}


@router.get("/api/benchmarks/compare")
def compare_benchmarks(baseline: str = Query(..., max_length=64), candidate: str = Query(..., max_length=64)):
    try:
        return benchmark.comparison(baseline, candidate)
    except benchmark.BenchmarkError as exc:
        _err(exc)


@router.get("/api/benchmarks/{bid}")
def get_benchmark(bid: str):
    try:
        return benchmark.view(bid)
    except benchmark.BenchmarkError as exc:
        _err(exc)


@router.get("/api/regressions")
def list_regressions(limit: int = Query(50, ge=1, le=200)):
    return benchmark.regressions(limit)
