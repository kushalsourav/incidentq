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
    """HTTP 429 persisted after bounded retries, or the free-model daily limit is exhausted."""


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


def get_provider(model_id: str | None = None) -> ModelProvider:
    """Build the provider for the configured (or explicitly given) model. Under the free-only policy an OpenRouter
    model needs a passing catalog verification younger than the TTL; a missing or stale one is refreshed here.
    There is no fallback: if the model fails verification, no provider is returned."""
    from . import model_policy as mp
    ok, reason = provider_status(model_id)
    if not ok:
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
    return OpenAICompatibleProvider(model_id=chosen, api_key=os.environ["INCIDENTIQ_MODEL_API_KEY"], base_url=base_url,
                                    verification_id=verification["id"] if verification else None)
