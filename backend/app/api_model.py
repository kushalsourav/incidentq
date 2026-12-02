"""Model policy endpoints: status (no network), catalog verification, and free-model request capacity.

Local development only, like the rest of the write API. Nothing here returns the API key, the key label or the base URL.
"""
from __future__ import annotations
import os
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field
from .improvement import versions
from .improvement.proposals import labeled_incidents
from .investigator import model_policy as mp
from .investigator.provider import ProviderUnavailable, get_provider, provider_status

router = APIRouter()


def model_status(model_id: str | None = None) -> dict:
    chosen = (model_id or os.environ.get("INCIDENTIQ_MODEL_ID") or "").strip() or None
    base_url = os.environ.get("INCIDENTIQ_MODEL_BASE_URL", "").strip()
    ok, reason = provider_status(chosen)
    try:
        policy = mp.policy_name()
    except mp.PolicyViolation as exc:
        policy = None
        reason = reason or str(exc)
    kind = mp.endpoint_kind(base_url) if base_url else None
    verification = mp.latest_verification(chosen, mp.OPENROUTER_HOST) if chosen and kind == "openrouter" else None
    return {"policy": policy, "model_id": chosen, "endpoint": kind, "configured": ok, "reason": reason,
            "verification": None if verification is None else {k: verification[k] for k in ("id", "verified_at", "ok", "checks", "problems")} | {"fresh": mp.is_fresh(verification)},
            "router_model": bool(chosen and mp.is_router_id(chosen))}


@router.get("/api/models")
def models():
    """The models a person can pick for a run: Automatic, OpenRouter, Gemini. Counts are this server's own. No network access, no keys."""
    from .investigator import failover
    return failover.choices()
class VerifyIn(BaseModel):
    model_id: str | None = Field(default=None, max_length=200)


@router.get("/api/model/status")
def get_model_status(model_id: str | None = Query(default=None, max_length=200)):
    return model_status(model_id)


@router.post("/api/model/verify")
def verify(body: VerifyIn):
    chosen = (body.model_id or os.environ.get("INCIDENTIQ_MODEL_ID") or "").strip()
    ok, reason = provider_status(chosen or None)
    if not ok:
        raise HTTPException(422, reason)
    base_url = os.environ["INCIDENTIQ_MODEL_BASE_URL"].strip()
    if mp.endpoint_kind(base_url) != "openrouter":
        raise HTTPException(422, "Catalog verification applies only to OpenRouter endpoints")
    record = mp.verify_model(chosen, base_url)
    return {k: record[k] for k in ("id", "model_id", "verified_at", "ok", "checks", "problems", "details")}


@router.get("/api/model/capacity")
def capacity(agent_versions: str = Query(default="v1", max_length=100), suite: str = Query(default="controlled", max_length=20),
             split: str | None = Query(default=None, max_length=20), max_cases: int | None = Query(default=None, ge=1, le=500),
             model_id: str | None = Query(default=None, max_length=200)):
    """Worst-case request estimate for benchmarking the listed versions (comma separated) against today's remaining
    free-model requests. Reading the counter does not use free-model request capacity."""
    try:
        provider = get_provider(model_id)
    except ProviderUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    cases = labeled_incidents(suite, split)
    if max_cases is not None:
        cases = cases[:max_cases]
    plan = []
    for name in [v.strip() for v in agent_versions.split(",") if v.strip()][:5]:
        try:
            cfg = versions.config_for(name)
        except versions.VersionError as exc:
            raise HTTPException(404, str(exc)) from exc
        plan.append({"agent_version": name, "cases": len(cases), "max_steps": cfg.limits.max_steps,
                     "worst_case_requests": mp.estimate_requests(len(cases), cfg.limits.max_steps)})
    needed = sum(p["worst_case_requests"] for p in plan)
    cap = provider.capacity() if hasattr(provider, "capacity") else {"available": False, "reason": "provider does not report capacity"}
    remaining = (cap.get("free_model_daily_requests") or {}).get("remaining") if cap.get("available") else None
    from .improvement.benchmark import reserve_requests
    reserve = reserve_requests()
    return {"model_id": provider.model_id, "provider": provider.name, "plan": plan, "worst_case_requests": needed, "reserve": reserve, "capacity": cap,
            "sufficient": None if remaining is None else remaining >= needed + reserve,
            "note": "Worst case assumes every case uses max_steps model requests and no 429 retries; retries add requests. "
                    "The reserve covers the lag of OpenRouter's request counter."}
