"""Model provider interface and environment-based factory. Credentials come from backend env vars only."""
from __future__ import annotations
import os
from dataclasses import dataclass, field
from typing import Protocol


class ProviderUnavailable(Exception):
    """No usable provider configuration. The message names missing variables, never values."""


class ProviderError(Exception):
    """The provider call failed. Messages must not contain credentials."""


class ProviderTimeout(ProviderError):
    pass


@dataclass
class ToolCallRequest:
    id: str
    name: str
    arguments: object  # parsed JSON when possible, otherwise the raw string
    extra_content: dict | None = None  # provider-specific data that must be sent back unchanged with this call (Gemini 3 thought signature)


@dataclass
class ModelResponse:
    content: str | None = None
    tool_call: ToolCallRequest | None = None
    tokens_in: int | None = None
    tokens_out: int | None = None
    # Provider-reported metadata (optional; recorded per model turn for reproducibility).
    served_model: str | None = None      # model that actually served the request (may differ under routing)
    generation_id: str | None = None     # provider generation/response id
    finish_reason: str | None = None
    cost: float | None = None            # provider-reported cost when available (OpenRouter usage.cost)
    extra_tool_calls: int = 0            # tool calls beyond the first, ignored because tools run one at a time
    extra_calls: list[ToolCallRequest] = field(default_factory=list)  # the well-formed ignored calls (ids and names only matter)
    upstream_provider: str | None = None  # serving provider reported by a router such as OpenRouter
    model_provider: str | None = None    # which provider answered ("openrouter", "google_ai_studio"); set by the adapter, never by the model
    key_slot: int | None = None          # 1-based slot of the API key that was used (the slot number only, never the key)
    retries: int = 0                     # 429 retries spent on this call
    waited_s: float = 0.0                # time spent waiting on pacing and backoff


class ModelProvider(Protocol):
    name: str
    model_id: str

    def complete(self, messages: list[dict], tools: list[dict], *, temperature: float, max_tokens: int, timeout: float) -> ModelResponse:
        """Providers used with `final_answer_reserve_steps` > 0 must also accept `tool_choice="none"` (a keyword-only argument)."""
        ...


class PolicyBreach(ProviderError):
    """A response broke the free-only policy (paid cost reported or a different model served). Never retried."""


class RateLimited(ProviderError):
    """HTTP 429 persisted after bounded retries, or the free-model daily limit is exhausted.
    `retry_after` (seconds) and `daily` come from the provider's response when it said so; the failover layer uses them to rest a key."""
    def __init__(self, message: str = "", *, retry_after: float | None = None, daily: bool = False):
        super().__init__(message)
        self.retry_after = retry_after
        self.daily = daily
class ServiceUnavailable(ProviderError):
    """HTTP 503 (the provider is overloaded or down). A subclass of ProviderError, so callers that catch ProviderError behave as before."""
    def __init__(self, message: str = "", *, retry_after: float | None = None):
        super().__init__(message)
        self.retry_after = retry_after


REQUIRED_ENV = ("INCIDENTIQ_MODEL_PROVIDER", "INCIDENTIQ_MODEL_ID", "INCIDENTIQ_MODEL_API_KEY")


def _model_id(override: str | None = None) -> str:
    return (override or os.environ.get("INCIDENTIQ_MODEL_ID") or "").strip()


def provider_status(model_id: str | None = None) -> tuple[bool, str | None]:
    """Configuration check without network access. The catalog verification runs in get_provider()."""
    from .model_policy import static_problems
    missing = [name for name in REQUIRED_ENV if not os.environ.get(name) and not (name == "INCIDENTIQ_MODEL_ID" and model_id)]
    if missing:
        return False, "Model not configured. Set: " + ", ".join(missing)
    if os.environ["INCIDENTIQ_MODEL_PROVIDER"] != "openai_compatible":
        return False, "Unsupported INCIDENTIQ_MODEL_PROVIDER (supported: openai_compatible)"
    problems = static_problems(_model_id(model_id), os.environ.get("INCIDENTIQ_MODEL_BASE_URL", "").strip())
    if problems:
        return False, "Free-only model policy: " + problems[0]
    return True, None


def get_provider(model_id: str | None = None, *, allow_fallback: bool = True, choice: str | None = None) -> ModelProvider:
    """Build the provider for the configured (or explicitly given) model. Under the free-only policy an OpenRouter
    model needs a passing catalog verification younger than the TTL; a missing or stale one is refreshed here.
    There is no fallback for a model that fails verification: no provider is returned.
    When the Gemini fallback is configured and passes the free-only policy (investigator/failover.py), the OpenRouter provider is wrapped so that
    a rate-limited or exhausted primary moves the call to the next key. `choice` is the person's pick in the UI: "auto" (the default: that behaviour),
    "openrouter" (OpenRouter alone) or "gemini" (the Gemini keys alone, in order). A provider for an explicitly chosen model (`model_id`) and benchmark
    providers (`allow_fallback=False`) never fail over, so a benchmark is always measured on one pinned model."""
    from . import model_policy as mp
    from . import failover
    choice = choice or "auto"
    if choice not in failover.CHOICES:
        raise ProviderUnavailable("Unknown model choice")
    if choice == "gemini":
        return failover.gemini_only()  # the Gemini keys alone, in order; OpenRouter does not need to be set up
    ok, reason = provider_status(model_id)
    if not ok:
        if choice == "auto" and not model_id and allow_fallback and failover.fallback_config()["enabled"]:
            return failover.gemini_only()  # no OpenRouter model on this machine: automatic means Gemini
        raise ProviderUnavailable(reason)
    chosen, base_url = _model_id(model_id), os.environ["INCIDENTIQ_MODEL_BASE_URL"].strip()
    verification = None
    if mp.endpoint_kind(base_url) == "openrouter":
        host = mp.OPENROUTER_HOST
        verification = mp.latest_verification(chosen, host)
        if not mp.is_fresh(verification):
            verification = mp.verify_model(chosen, base_url)
        if not verification["ok"]:
            raise ProviderUnavailable("Model failed free-only verification: " + "; ".join(verification["problems"][:3]))
    from .openai_compatible import OpenAICompatibleProvider
    primary = OpenAICompatibleProvider(model_id=chosen, api_key=os.environ["INCIDENTIQ_MODEL_API_KEY"], base_url=base_url,
                                       verification_id=verification["id"] if verification else None)
    if not allow_fallback or model_id:
        return primary
    if choice == "openrouter":
        return failover.openrouter_only(primary)
    return failover.wrap_with_fallback(primary)
