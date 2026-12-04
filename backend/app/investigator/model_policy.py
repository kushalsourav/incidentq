"""Free-only model policy for remote inference (OpenRouter `:free` variants only; zero paid inference).

Layers, from configuration to response:
1. Static check (no network): the base URL must be OpenRouter over HTTPS, or a loopback address (local test
   endpoints such as the protocol stub). The model id must be one fixed `:free` variant. Router ids such as
   `openrouter/free` or `openrouter/auto` pick a different model per request and are rejected: they are neither
   reproducible nor a fair fixed-model benchmark.
2. Catalog verification (public OpenRouter API, no key sent): the model must be listed, every price field of the
   model and of every serving endpoint must be 0, and `tools` must be a supported parameter. Results are stored
   append-only in `model_verifications`. Investigations need a passing verification younger than the TTL.
3. Request routing (in the adapter): `provider.max_price` 0, `allow_fallbacks: false`, `require_parameters: true`,
   and no `models` fallback list, so OpenRouter refuses rather than routing to a paid endpoint.
4. Response checks (in the adapter): a served model other than the requested one, or any reported cost above 0,
   fails the run.
5. Data policy: incidents from user uploads or live connectors may hold customer or production data and are not
   sent to remote free endpoints. Only controlled synthetic cases and imported public example data are allowed.

Supported policy values: `free_only` (the default). Any other value fails closed.

Fallback provider (Google AI Studio, Gemini): accepted only when all of these hold. Google offers no public catalog that proves a key is on the
free tier, so the owner states it with INCIDENTIQ_GOOGLE_FREE_TIER_ACK=yes (keys from projects with no billing attached).
- the base URL is Google's OpenAI-compatible endpoint over HTTPS (a loopback address is allowed for local test endpoints);
- the model id is one fixed name such as `gemini-3.5-flash-lite`; aliases that move to a newer model (`-latest`) are rejected;
- one to four distinct keys are configured.
Free-tier prompts may be used by Google to improve its products, so the same data policy as for OpenRouter applies to every incident
(`is_remote_free` is true for the fallback provider as well).
"""
from __future__ import annotations
import json
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse
import httpx

POLICY_ENV = "INCIDENTIQ_MODEL_POLICY"
SUPPORTED_POLICIES = ("free_only",)
OPENROUTER_HOST = "openrouter.ai"
LOOPBACK_HOSTS = {"localhost", "127.0.0.1", "::1"}
# One fixed `:free` model variant: vendor/slug:free. Path characters are restricted so the id is safe in a URL path.
FREE_MODEL_ID = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}/[a-z0-9][a-z0-9._-]{0,127}:free$", re.IGNORECASE)
ROUTER_PREFIXES = ("openrouter/",)
GOOGLE_HOST = "generativelanguage.googleapis.com"
GOOGLE_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
GOOGLE_ACK_ENV = "INCIDENTIQ_GOOGLE_FREE_TIER_ACK"
DEFAULT_FALLBACK_MODEL = "gemini-3.5-flash-lite"
MAX_FALLBACK_KEYS = 4
GEMINI_MODEL_ID = re.compile(r"^gemini-[0-9][a-z0-9.-]{0,60}$")
ALLOWED_REMOTE_SOURCE_KINDS = ("controlled-synthetic", "public-dataset")
DEFAULT_VERIFY_TTL_HOURS = 24


class PolicyViolation(Exception):
    """The configuration would allow paid or unpinned inference. Messages name the problem, never secrets."""


def policy_name() -> str:
    value = (os.environ.get(POLICY_ENV) or "free_only").strip()
    if value not in SUPPORTED_POLICIES:
        raise PolicyViolation(f"Unsupported {POLICY_ENV} (supported: {', '.join(SUPPORTED_POLICIES)})")
    return value


def endpoint_kind(base_url: str) -> str:
    parsed = urlparse(base_url or "")
    host = (parsed.hostname or "").lower()
    if host == OPENROUTER_HOST and parsed.scheme == "https":
        return "openrouter"
    if host == GOOGLE_HOST and parsed.scheme == "https":
        return "google"
    if host in LOOPBACK_HOSTS and parsed.scheme in ("http", "https"):
        return "local"
    return "other"


def is_router_id(model_id: str) -> bool:
    return model_id.lower().startswith(ROUTER_PREFIXES)


def static_problems(model_id: str, base_url: str | None) -> list[str]:
    """Configuration problems under the free-only policy (empty list means the configuration is acceptable)."""
    try:
        policy_name()
    except PolicyViolation as exc:
        return [str(exc)]
    if not base_url:
        return ["INCIDENTIQ_MODEL_BASE_URL is required under the free-only policy (https://openrouter.ai/api/v1)"]
    kind = endpoint_kind(base_url)
    if kind not in ("openrouter", "local"):
        return ["Under the free-only policy INCIDENTIQ_MODEL_BASE_URL must be https://openrouter.ai/api/v1 (or a loopback test endpoint)"]
    if kind == "local":
        return []
    problems = []
    if is_router_id(model_id):
        problems.append("Router model ids (openrouter/*) select a different model per request; pin one fixed ':free' model")
    elif not FREE_MODEL_ID.match(model_id):
        problems.append("INCIDENTIQ_MODEL_ID must be a single OpenRouter ':free' model variant (vendor/model:free)")
    return problems


# --- fallback provider (Google AI Studio) ---------------------------------------------------------------------------
def google_ack() -> bool:
    return (os.environ.get(GOOGLE_ACK_ENV) or "").strip().lower() == "yes"
def split_keys(raw: str | None) -> list[str]:
    """Comma-separated keys, whitespace trimmed, empty entries and exact duplicates dropped (a duplicate shares the same quota)."""
    out: list[str] = []
    for part in (raw or "").split(","):
        key = part.strip()
        if key and key not in out:
            out.append(key)
    return out
def fallback_problems(model_id: str, base_url: str, keys: list[str]) -> list[str]:
    """Why the Gemini fallback may not be used (empty list means it is allowed). Messages name variables, never values."""
    problems = []
    if not google_ack():
        problems.append(f"Set {GOOGLE_ACK_ENV}=yes to confirm the fallback keys belong to free-tier projects (no billing attached)")
    kind = endpoint_kind(base_url)
    if kind not in ("google", "local"):
        problems.append("The fallback base URL must be Google's OpenAI-compatible endpoint (https://generativelanguage.googleapis.com/v1beta/openai/) or a loopback test endpoint")
    if "latest" in model_id.lower() or not GEMINI_MODEL_ID.match(model_id):
        problems.append("INCIDENTIQ_FALLBACK_MODEL_ID must be one fixed Gemini model name such as gemini-3.5-flash-lite (no -latest aliases)")
    if not keys:
        problems.append("INCIDENTIQ_FALLBACK_API_KEYS holds no key")
    elif len(keys) > MAX_FALLBACK_KEYS:
        problems.append(f"INCIDENTIQ_FALLBACK_API_KEYS holds more than {MAX_FALLBACK_KEYS} keys")
    return problems
# --- served-model check -------------------------------------------------------------------------------------------

def _strip_free(model: str) -> str:
    return model[:-5] if model.lower().endswith(":free") else model


def served_model_matches(requested: str, served: str | None) -> bool:
    """True when the served model is the requested one, the same id without the `:free` suffix, or a dated
    snapshot of it (`<id>-YYYYMMDD`). Router ids never match."""
    if served is None:
        return True  # not reported; the absence is recorded on the step
    if is_router_id(served):
        return False
    base, got = _strip_free(requested).lower(), _strip_free(served).lower()
    if got == base:
        return True
    suffix = got[len(base) + 1:] if got.startswith(base + "-") else ""
    return len(suffix) == 8 and suffix.isdigit()


# --- data policy ----------------------------------------------------------------------------------------------------

def is_remote_free(provider) -> bool:
    return getattr(provider, "name", None) == "openrouter" or bool(getattr(provider, "remote_free", False))


def incident_problem(provider, incident: dict) -> str | None:
    """Reason why this incident must not be sent to the provider, or None."""
    if not is_remote_free(provider):
        return None
    kind = incident.get("source_kind")
    if kind in ALLOWED_REMOTE_SOURCE_KINDS:
        return None
    if kind == "public-report" and (incident.get("provenance") or {}).get("public_confirmed") is True:
        return None  # status updates the person who imported them confirmed are public (free endpoints may log prompts, so nothing private goes there)
    return (f"Incidents from source '{kind}' may contain customer or production data and are not sent to free remote inference "
            f"endpoints. Allowed sources: {', '.join(ALLOWED_REMOTE_SOURCE_KINDS)}.")


# --- catalog verification -------------------------------------------------------------------------------------------

def _zero_prices(pricing) -> tuple[bool, dict]:
    if not isinstance(pricing, dict) or not pricing:
        return False, {}
    values = {}
    for key, value in pricing.items():
        if key == "discount":
            continue
        try:
            values[key] = float(value)
        except (TypeError, ValueError):
            return False, {key: str(value)[:32]}
    return all(v == 0 for v in values.values()), values


def _api_root(base_url: str) -> str:
    return base_url.rstrip("/")


def verify_model(model_id: str, base_url: str, *, get=None, timeout: float = 20.0) -> dict:
    """Check the public OpenRouter catalog and the model's endpoints. Stores and returns the verification record.
    No API key is sent. Never raises for remote problems: failures are recorded with ok=False."""
    get = get or httpx.get
    checks: dict = {}
    problems = static_problems(model_id, base_url)
    if endpoint_kind(base_url) != "openrouter":
        problems = problems or ["Catalog verification applies only to OpenRouter"]
    details: dict = {}
    if not problems:
        root = _api_root(base_url)
        try:
            catalog = get(f"{root}/models", timeout=timeout)
            listed = None
            if catalog.status_code == 200:
                listed = next((m for m in (catalog.json().get("data") or []) if isinstance(m, dict) and m.get("id") == model_id), None)
            else:
                problems.append(f"Catalog request returned HTTP {catalog.status_code}")
            checks["listed"] = listed is not None
            if listed is not None:
                free, prices = _zero_prices(listed.get("pricing"))
                params = listed.get("supported_parameters") or []
                checks["catalog_free"], checks["catalog_tools"] = free, "tools" in params
                details.update(catalog_pricing=prices, supported_parameters=sorted(p for p in params if isinstance(p, str))[:40],
                               context_length=listed.get("context_length"), expiration_date=listed.get("expiration_date"))
            elif catalog.status_code == 200:
                problems.append("Model is not listed in the OpenRouter catalog")
            eps = get(f"{root}/models/{model_id}/endpoints", timeout=timeout)
            endpoints = (eps.json().get("data") or {}).get("endpoints") if eps.status_code == 200 else None
            if eps.status_code != 200:
                problems.append(f"Endpoints request returned HTTP {eps.status_code}")
            elif not endpoints:
                problems.append("No serving endpoints are listed for the model")
            else:
                ep_info = []
                for ep in endpoints[:20]:
                    free, prices = _zero_prices(ep.get("pricing"))
                    params = ep.get("supported_parameters") or []
                    ep_info.append({"name": str(ep.get("name"))[:120], "provider": str(ep.get("provider_name"))[:60], "free": free,
                                    "tools": "tools" in params, "pricing": prices, "max_completion_tokens": ep.get("max_completion_tokens")})
                details["endpoints"] = ep_info
                checks["endpoints_free"] = all(e["free"] for e in ep_info)
                checks["endpoints_tools"] = all(e["tools"] for e in ep_info)
        except (httpx.HTTPError, ValueError, AttributeError, TypeError) as exc:
            problems.append(f"Catalog verification failed: {type(exc).__name__}")
        for name in ("listed", "catalog_free", "catalog_tools", "endpoints_free", "endpoints_tools"):
            if checks.get(name) is False and not any(name in p for p in problems):
                problems.append(f"check failed: {name}")
    ok = not problems and all(checks.get(n) for n in ("listed", "catalog_free", "catalog_tools", "endpoints_free", "endpoints_tools"))
    return _store_verification(model_id, urlparse(base_url).hostname or "", ok, checks, problems, details)


def _store_verification(model_id: str, host: str, ok: bool, checks: dict, problems: list[str], details: dict) -> dict:
    from ..store import connect
    record = {"id": f"mver_{uuid.uuid4().hex[:16]}", "model_id": model_id, "host": host, "verified_at": datetime.now(timezone.utc).isoformat(),
              "ok": ok, "checks": checks, "problems": problems, "details": details}
    with connect() as conn:
        conn.execute("INSERT INTO model_verifications (id, model_id, host, verified_at, ok, checks_json, problems_json, details_json) VALUES (?,?,?,?,?,?,?,?)",
                     (record["id"], model_id, host, record["verified_at"], 1 if ok else 0, json.dumps(checks, sort_keys=True),
                      json.dumps(problems), json.dumps(details, sort_keys=True)))
    return record


def latest_verification(model_id: str, host: str) -> dict | None:
    from ..store import connect
    with connect() as conn:
        row = conn.execute("SELECT * FROM model_verifications WHERE model_id=? AND host=? ORDER BY verified_at DESC LIMIT 1", (model_id, host)).fetchone()
    if not row:
        return None
    return {"id": row["id"], "model_id": row["model_id"], "host": row["host"], "verified_at": row["verified_at"], "ok": bool(row["ok"]),
            "checks": json.loads(row["checks_json"]), "problems": json.loads(row["problems_json"]), "details": json.loads(row["details_json"])}


def verify_ttl() -> timedelta:
    try:
        hours = float(os.environ.get("INCIDENTIQ_MODEL_VERIFY_TTL_HOURS", DEFAULT_VERIFY_TTL_HOURS))
    except ValueError:
        hours = DEFAULT_VERIFY_TTL_HOURS
    return timedelta(hours=max(0.0, min(hours, 168.0)))


def is_fresh(record: dict | None) -> bool:
    if not record or not record["ok"]:
        return False
    return datetime.now(timezone.utc) - datetime.fromisoformat(record["verified_at"]) < verify_ttl()


# --- free-model capacity --------------------------------------------------------------------------------------------

def key_capacity(api_key: str, base_url: str, *, get=None, timeout: float = 15.0) -> dict:
    """Free-model daily request counter and today's credit usage from GET /key. Returns only those numbers
    (never the key label). Reading it does not count against the free-model request limit."""
    get = get or httpx.get
    if endpoint_kind(base_url) != "openrouter":
        return {"available": False, "reason": "capacity is reported only by OpenRouter"}
    try:
        r = get(f"{_api_root(base_url)}/key", headers={"Authorization": f"Bearer {api_key}"}, timeout=timeout)
    except httpx.HTTPError as exc:
        return {"available": False, "reason": f"key request failed: {type(exc).__name__}"}
    if r.status_code != 200:
        return {"available": False, "reason": f"key request returned HTTP {r.status_code}"}
    try:
        data = r.json().get("data") or {}
    except ValueError:
        return {"available": False, "reason": "key response was not JSON"}
    free = data.get("free_model_daily_requests") or {}
    out = {"available": isinstance(free.get("remaining"), (int, float)),
           "free_model_daily_requests": {k: free.get(k) for k in ("used", "limit", "remaining")},
           "usage_daily_credits": data.get("usage_daily"), "is_free_tier": data.get("is_free_tier")}
    if not out["available"]:
        out["reason"] = "free_model_daily_requests not reported"
    return out


def estimate_requests(case_count: int, max_steps: int) -> int:
    """Model requests to reserve for a benchmark, without 429 retries: one request per step, but at most TYPICAL_CAP per case. A version may be allowed 50 lookups; an investigation that really
    needs all of them is rare, and the daily allowance is enforced request by request while it runs."""
    return max(0, case_count) * max(1, min(max_steps, TYPICAL_CAP))
TYPICAL_CAP = 25
