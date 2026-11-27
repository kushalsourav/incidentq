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


class ModelProvider(Protocol):
    name: str
    model_id: str

    def complete(self, messages: list[dict], tools: list[dict], *, temperature: float, max_tokens: int, timeout: float) -> ModelResponse: ...


REQUIRED_ENV = ("INCIDENTIQ_MODEL_PROVIDER", "INCIDENTIQ_MODEL_ID", "INCIDENTIQ_MODEL_API_KEY")


def provider_status() -> tuple[bool, str | None]:
    missing = [name for name in REQUIRED_ENV if not os.environ.get(name)]
    if missing:
        return False, "Model not configured. Set: " + ", ".join(missing)
    if os.environ["INCIDENTIQ_MODEL_PROVIDER"] != "openai_compatible":
        return False, "Unsupported INCIDENTIQ_MODEL_PROVIDER (supported: openai_compatible)"
    return True, None


def get_provider() -> ModelProvider:
    ok, reason = provider_status()
    if not ok:
        raise ProviderUnavailable(reason)
    from .openai_compatible import OpenAICompatibleProvider
    return OpenAICompatibleProvider(
        model_id=os.environ["INCIDENTIQ_MODEL_ID"],
        api_key=os.environ["INCIDENTIQ_MODEL_API_KEY"],
        base_url=os.environ.get("INCIDENTIQ_MODEL_BASE_URL", "https://api.openai.com/v1"),
    )
