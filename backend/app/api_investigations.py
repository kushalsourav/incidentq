"""Investigation and evaluation endpoints. Local development only: unauthenticated, not for public exposure."""
from __future__ import annotations
from typing import Literal
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
from . import judge, runs_store as rs
from .evaluation import service as evaluation_service
from .evaluation.scoring import EVALUATOR_VERSION
from .improvement.versions import VersionError, active_config, config_for
from .investigator.model_policy import incident_problem
from .investigator.provider import ModelProvider, ProviderUnavailable, get_provider, provider_status
from .investigator.runner import execute_run
from .store import get_evidence, get_incident

router = APIRouter()


class EnvProviderSource:
    """Default provider source: reads backend environment variables. Tests override this dependency."""

    def status(self) -> tuple[bool, str | None]:
        ok, reason = provider_status()
        if not ok:
            from .investigator.failover import fallback_config
            if fallback_config()["enabled"]:  # no OpenRouter model, but Gemini can answer
                return True, None
        return ok, reason

    def get(self, model_id: str | None = None, choice: str | None = None) -> ModelProvider:
        return get_provider(model_id, choice=choice)


def provider_source() -> EnvProviderSource:
    return EnvProviderSource()


EVAL_STATUS = {"run_not_found": 404, "run_not_terminal": 409, "run_integrity": 422, "label_invalid": 500, "label_unresolvable": 500}


class StartInvestigationIn(BaseModel):
    """Optional body. `agent_version` runs that version for this one run only; it never activates it. Omitted means the active version."""
    model_config = ConfigDict(extra="forbid")
    agent_version: str | None = Field(default=None, max_length=40)
    model: Literal["auto", "openrouter", "gemini"] | None = None  # which model answers; omitted or "auto": Gemini first, OpenRouter as backup
    @field_validator("agent_version")
    @classmethod
    def _not_null(cls, value):  # runs only when the key is sent, so an explicit null is refused instead of silently meaning "active"
        if value is None:
            raise ValueError("agent_version must be a version name such as v3 (omit the key to use the active version)")
        return value


@router.post("/api/incidents/{incident_id}/investigations", status_code=202)
def start_investigation(incident_id: str, background: BackgroundTasks, source=Depends(provider_source), body: StartInvestigationIn | None = None):
    incident = get_incident(incident_id)
    if not incident:
        raise HTTPException(404, "Incident not found")
    if incident["status"] == "merged":
        raise HTTPException(409, "This incident was merged into another; investigate the target incident")
    requested = body.agent_version if body else None
    try:
        config = config_for(requested) if requested is not None else active_config()  # an explicit version never falls back to the active one
    except VersionError as exc:
        raise HTTPException(422, str(exc)) from exc
    try:
        choice = body.model if body and body.model and body.model != "auto" else None
        provider = source.get(choice=choice) if choice else source.get()
    except ProviderUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    blocked = incident_problem(provider, incident)
    if blocked:
        raise HTTPException(403, blocked)
    counted = judge.reserve("investigation")  # judge mode: a daily limit shared by all judges (429 with a plain message when reached)
    try:
        run = rs.create_run(incident_id, agent_config_version=config.version, agent_config_hash=config.config_hash, provider=provider.name,
                            model_id=provider.model_id, temperature=config.temperature, limits=config.limits.as_dict(), prompt_hash=config.prompt_hash)
    except rs.ActiveRunExists as exc:
        if counted:
            judge.refund("investigation")
        raise HTTPException(409, "An investigation is already queued or running for this incident") from exc
    background.add_task(execute_run, run["id"], provider, config)
    return run


@router.get("/api/incidents/{incident_id}/investigations")
def list_investigations(incident_id: str):
    if not get_incident(incident_id):
        raise HTTPException(404, "Incident not found")
    items = rs.list_runs_with_replays(incident_id)  # the incident's own runs and the runs of live replays of it
    for item in items:
        item["latest_evaluation"] = evaluation_service.latest_summary(item["id"])
    return {"items": items}


def _run_or_404(run_id: str) -> dict:
    run = rs.get_run(run_id)
    if not run:
        raise HTTPException(404, "Investigation not found")
    return run


@router.get("/api/investigations/{run_id}")
def get_investigation(run_id: str):
    run = _run_or_404(run_id)
    run["citations"] = rs.list_citations(run_id)
    return run


@router.get("/api/investigations/{run_id}/steps")
def get_steps(run_id: str):
    _run_or_404(run_id)
    return {"items": rs.list_steps(run_id)}


@router.post("/api/investigations/{run_id}/cancel", status_code=202)
def cancel_investigation(run_id: str):
    _run_or_404(run_id)
    try:
        return {"state": rs.request_cancel(run_id)}
    except rs.RunNotActive as exc:
        raise HTTPException(409, "Investigation already finished") from exc


@router.post("/api/evaluations/rescore")
def rescore_stale_evaluations():
    """Owner action: score again, with the referee in use now, every run whose newest verdict came from an older referee. Old evaluations stay on record."""
    return evaluation_service.rescore_stale()
@router.post("/api/investigations/{run_id}/evaluations", status_code=201)
def evaluate(run_id: str):
    try:
        return evaluation_service.evaluate_run(run_id)
    except evaluation_service.EvaluationError as exc:
        raise HTTPException(EVAL_STATUS.get(exc.code, 500), str(exc)) from exc


@router.get("/api/investigations/{run_id}/evaluations")
def list_evaluations(run_id: str):
    _run_or_404(run_id)
    return {"items": evaluation_service.list_evaluations(run_id)}


@router.get("/api/evaluations/{evaluation_id}")
def get_evaluation(evaluation_id: str):
    result = evaluation_service.get_evaluation(evaluation_id, include_ground_truth=True)
    if not result:
        raise HTTPException(404, "Evaluation not found")
    return result


@router.get("/api/scoring-config")
def scoring_config():
    """Read-only copy of the active scoring rules (weights, critical failures, cap). Lets the UI show how a capped score was reached. Contains no case data or labels."""
    from .evaluation.scoring import load_scoring_config
    cfg = load_scoring_config()
    return {"version": cfg.version, "weights": cfg.weights, "critical_failures": list(cfg.critical_failures), "score_cap_on_critical": cfg.score_cap_on_critical}
@router.get("/api/evidence/{evidence_id}")
def evidence_by_id(evidence_id: str):
    row = get_evidence(evidence_id)
    if not row:
        raise HTTPException(404, "Evidence not found")
    return row


def health_payload(source) -> dict:
    ok, reason = source.status()
    from .readonly import enabled as read_only
    from .api_model import model_status
    from . import judge, keepalive
    from .investigator import failover
    status = model_status()
    return {"status": "ok", "phase": "m5", "ai_investigator_available": ok and not read_only(), "ai_investigator_reason": "Read-only demo instance" if read_only() else reason,
            "evaluator_version": EVALUATOR_VERSION, "read_only": read_only(), "keepalive": keepalive.status(), "judge": judge.status(), "providers": failover.status(),
            "model": {k: status[k] for k in ("policy", "model_id", "endpoint")} | {"verified": bool(status["verification"] and status["verification"]["ok"] and status["verification"]["fresh"])}}
