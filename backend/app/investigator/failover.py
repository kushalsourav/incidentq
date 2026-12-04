"""Model provider with a fixed failover order: OpenRouter (primary) -> Gemini key 1 -> Gemini key 2 (-> keys 3 and 4).

Rules, per model call:
- The order is fixed. There is no round-robin: the primary is tried first on every call.
- A call moves to the next key only when the key before it answered 429 or 503 (RESOURCE_EXHAUSTED is a 429), or when that key's local budget
  (requests per minute and per day, see quota.py) is used up. Any other error (a bad request, a policy breach, a timeout) is raised as it is.
- A key that answered 429 rests until its Retry-After time; with no Retry-After it rests 60 s for a per-minute limit and until midnight (Pacific time
  for Google, UTC for OpenRouter) for a daily limit. A resting key is skipped.
- When every key is resting or over budget the call raises RateLimited, which the runner records as `rate_limited`.
- The response says which provider and which key slot answered (slot number only, never the key).

Benchmarks never use this wrapper (`pinned()`): a benchmark is always measured on the one pinned OpenRouter model.
"""
from __future__ import annotations
import copy
import logging
import os
import threading
import time
from dataclasses import dataclass
from . import model_policy as mp
from . import quota
from .gemini import DEFAULT_REASONING_EFFORT, GeminiProvider
from .provider import ModelResponse, ProviderTimeout, RateLimited, ServiceUnavailable
log = logging.getLogger("incidentiq.model")
def _env_int(name: str, default: int, low: int, high: int) -> int:
    try:
        return max(low, min(high, int(float(os.environ.get(name, default)))))
    except ValueError:
        return default
def primary_limits() -> tuple[int, int]:
    return _env_int("INCIDENTIQ_MODEL_RPM", 20, 1, 6000), _env_int("INCIDENTIQ_MODEL_RPD", 1000, 1, 1_000_000)
def fallback_limits() -> tuple[int, int]:
    return _env_int("INCIDENTIQ_FALLBACK_RPM", 10, 1, 6000), _env_int("INCIDENTIQ_FALLBACK_RPD", 250, 1, 1_000_000)
def fallback_config() -> dict:
    """The fallback settings read from the environment, with the reason when the free-only policy does not allow them. Never holds a key value."""
    keys = mp.split_keys(os.environ.get("INCIDENTIQ_FALLBACK_API_KEYS"))
    model_id = (os.environ.get("INCIDENTIQ_FALLBACK_MODEL_ID") or mp.DEFAULT_FALLBACK_MODEL).strip()
    base_url = (os.environ.get("INCIDENTIQ_FALLBACK_BASE_URL") or mp.GOOGLE_BASE_URL).strip()
    effort = (os.environ.get("INCIDENTIQ_FALLBACK_REASONING_EFFORT") or DEFAULT_REASONING_EFFORT).strip().lower()
    problems = mp.fallback_problems(model_id, base_url, keys) if keys else []
    return {"keys": keys, "key_count": len(keys), "model_id": model_id, "base_url": base_url, "reasoning_effort": effort,
            "enabled": bool(keys) and not problems, "problems": problems}
def build_fallbacks() -> list[GeminiProvider]:
    cfg = fallback_config()
    if not cfg["enabled"]:
        return []
    return [GeminiProvider(cfg["model_id"], key, cfg["base_url"], key_slot=i, reasoning_effort=cfg["reasoning_effort"]) for i, key in enumerate(cfg["keys"], start=1)]
def _slot_for(registry: quota.Registry, provider) -> quota.Slot:
    """The local budget slot of one key: Gemini keys use the fallback limits and Pacific-time days, everything else the primary limits and UTC days."""
    if getattr(provider, "name", "") == "google_ai_studio":
        rpm, rpd = fallback_limits()
        return registry.slot(provider.name, provider.key_slot, rpm=rpm, rpd=rpd, tz=quota.PACIFIC)
    rpm, rpd = primary_limits()
    return registry.slot(provider.name, getattr(provider, "key_slot", 1), rpm=rpm, rpd=rpd, tz=quota.UTC)
@dataclass
class Member:
    provider: object
    slot: quota.Slot
class FailoverProvider:
    """Looks like the primary provider to the rest of the app (`name`, `model_id`, `capacity()`), and routes each call as described above."""
    remote_free = True
    def __init__(self, primary, fallbacks=(), registry: quota.Registry | None = None):
        registry = registry or quota.REGISTRY
        self.primary = primary
        self.name = primary.name
        self.model_id = primary.model_id
        self.verification_id = getattr(primary, "verification_id", None)
        providers = [(p, _slot_for(registry, p)) for p in (primary, *fallbacks)]
        self.members: list[Member] = []
        for index, (provider, slot) in enumerate(providers):
            if index < len(providers) - 1:  # a key that has a next key to fall back to hands over at the first 429; the last one keeps the bounded retries
                provider = copy.copy(provider)
                provider.max_retries = 0
            self.members.append(Member(provider, slot))
    def __repr__(self) -> str:
        return f"FailoverProvider(primary={self.primary!r}, fallbacks={len(self.members) - 1})"
    def __getattr__(self, item):  # anything else (is_openrouter, verification details) is the primary's
        if item.startswith("__") or item in ("primary", "members"):
            raise AttributeError(item)
        return getattr(self.primary, item)
    def capacity(self) -> dict:
        """OpenRouter's own counter when OpenRouter leads. For Gemini, which reports none, the count kept by this server, added up over keys that are not resting."""
        if getattr(self.primary, "name", "") != "google_ai_studio":
            return self.primary.capacity()
        shots = [m.slot.snapshot() for m in self.members]
        limit = sum(s["day_limit"] or 0 for s in shots)
        remaining = sum(s["day_remaining"] or 0 for s in shots if not s["resting_until"])
        return {"available": True, "free_model_daily_requests": {"used": max(0, limit - remaining), "limit": limit, "remaining": remaining},
                "usage_daily_credits": None, "is_free_tier": True, "source": "counted by this server"}
    def complete(self, messages, tools, *, temperature, max_tokens, timeout, tool_choice=None) -> ModelResponse:
        deadline = time.monotonic() + timeout
        extra = {"tool_choice": tool_choice} if tool_choice is not None else {}
        rate_limited = False
        last_unavailable: ServiceUnavailable | None = None
        for attempt in range(2):  # a second pass only after waiting for a per-minute budget to free up
            blocked: list[tuple[str, str]] = []
            for member in self.members:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise ProviderTimeout("Model call deadline reached before the request was sent")
                reason = member.slot.acquire()
                if reason:
                    blocked.append((member.slot.label, reason))
                    continue
                try:
                    response = member.provider.complete(messages, tools, temperature=temperature, max_tokens=max_tokens, timeout=remaining, **extra)
                except RateLimited as exc:
                    seconds = quota.rest_seconds(exc.retry_after, exc.daily, member.slot.tz)
                    member.slot.rest(seconds, "daily limit" if exc.daily and exc.retry_after is None else "rate limited")
                    log.warning("%s answered 429; resting %.0f s", member.slot.label, seconds)
                    rate_limited = True
                    continue
                except ServiceUnavailable as exc:
                    member.slot.rest(quota.rest_seconds(exc.retry_after, False, member.slot.tz), "unavailable")
                    log.warning("%s answered 503; resting", member.slot.label)
                    last_unavailable = exc
                    continue
                response.model_provider = response.model_provider or member.provider.name
                response.key_slot = response.key_slot or getattr(member.provider, "key_slot", None)
                if member is not self.members[0]:
                    log.info("model call answered by %s", member.slot.label)
                return response
            wait = self._minute_wait(blocked)
            if attempt == 0 and wait is not None and wait <= deadline - time.monotonic():
                time.sleep(wait)
                continue
            break
        if last_unavailable is not None and not rate_limited and not blocked:
            raise last_unavailable
        raise RateLimited("No model is available right now: " + self._summary(blocked), retry_after=self._earliest_free(), daily=False)
    def _minute_wait(self, blocked: list[tuple[str, str]]) -> float | None:
        """Seconds until a key that is blocked only by its per-minute budget can send again, when every blocked key is in that state."""
        if not blocked or any(reason != "minute" for _, reason in blocked):
            return None
        now = quota.clock()
        waits = [m.slot.minute_wait(now) for m in self.members if m.slot.label in {label for label, _ in blocked}]
        return min(waits) if waits else None
    def _earliest_free(self) -> float | None:
        now = quota.clock()
        times = [m.slot.rest_until - now for m in self.members if m.slot.resting(now)]
        return max(1.0, min(times)) if times else None
    def _summary(self, blocked: list[tuple[str, str]]) -> str:
        parts = []
        for member in self.members:
            now = quota.clock()
            label = member.slot.label
            why = dict(blocked).get(label)
            if member.slot.resting(now):
                parts.append(f"{label} is resting for {max(1, round(member.slot.rest_until - now))} s")
            elif why:
                parts.append(f"{label}: {'daily' if why == 'day' else 'per-minute'} budget used")
            else:
                parts.append(f"{label} answered 429")
        return "; ".join(parts)
CHOICES = ("auto", "openrouter", "gemini")
def gemini_only():
    """A provider that uses only the Gemini keys, in order (key 1, key 2, ...). Raises ProviderUnavailable in plain words when Gemini is not usable."""
    from .provider import ProviderUnavailable
    cfg = fallback_config()
    if not cfg["keys"]:
        raise ProviderUnavailable("No Gemini key has been added on this machine.")
    if not cfg["enabled"]:
        raise ProviderUnavailable("Gemini is set up, but the free-only policy does not allow it yet.")
    members = build_fallbacks()
    return FailoverProvider(members[0], members[1:])
def openrouter_only(primary):
    """The OpenRouter model alone: its local budget applies, and nothing fails over."""
    return FailoverProvider(primary, []) if mp.endpoint_kind(getattr(primary, "_base_url", "")) == "openrouter" else primary
def pinned(provider):
    """The single pinned provider behind a failover wrapper (or the provider itself). Benchmarks use this so one benchmark is one model."""
    return getattr(provider, "primary", None) or provider
def wrap_with_fallback(primary):
    """Wrap the OpenRouter provider when it is remote (it then gets its local budget) or when a fallback key is allowed. Local test endpoints stay unwrapped."""
    fallbacks = build_fallbacks()
    remote = mp.endpoint_kind(getattr(primary, "_base_url", "")) == "openrouter"
    if not fallbacks and not remote:
        return primary
    if fallbacks and remote:  # Automatic: Gemini key 1, key 2, ... first, and OpenRouter takes over when they are rate limited or used up
        return FailoverProvider(fallbacks[0], [*fallbacks[1:], primary])
    return FailoverProvider(primary, fallbacks)
def choices() -> dict:
    """The models a person can pick for a run, from configuration and this server's own counts. No network access, no keys."""
    from .provider import provider_status
    ok, _ = provider_status()
    cfg = fallback_config()
    state = status()
    slots = state["slots"]
    def left(provider: str) -> int | None:
        mine = [s for s in slots if s["provider"] == provider and s["day_remaining"] is not None]
        return sum(s["day_remaining"] for s in mine if not s["resting_until"]) if mine else None
    gemini_reason = None if cfg["enabled"] else ("No Gemini key has been added on this machine." if not cfg["keys"] else "Gemini is set up, but the free-only policy does not allow it yet.")
    both = ok and cfg["enabled"]
    out = [
        {"id": "auto", "label": "Automatic", "available": ok or cfg["enabled"], "provider": None, "model": None,
         "detail": "Gemini first. OpenRouter takes over when Gemini is rate limited." if both else ("OpenRouter" if ok else "Gemini" if cfg["enabled"] else None),
         "reason": None if (ok or cfg["enabled"]) else "No investigator model is set up on this machine."},
        {"id": "openrouter", "label": "OpenRouter", "provider": "openrouter", "model": os.environ.get("INCIDENTIQ_MODEL_ID", "").strip() or None, "available": ok,
         "reason": None if ok else "No investigator model is set up on this machine.", "remaining": left("openrouter"), "configured": ok},
        {"id": "gemini", "label": "Gemini", "provider": "google_ai_studio", "model": cfg["model_id"] if cfg["keys"] else None, "available": cfg["enabled"],
         "reason": gemini_reason, "remaining": left("google_ai_studio"), "keys": cfg["key_count"], "configured": cfg["key_count"] > 0},
    ]
    return {"default": "auto", "choices": out}
def status() -> dict:
    """What the system status shows for the model providers. No network access, no keys. Local counts only; the provider's own limit may be lower."""
    from .provider import provider_status
    ok, reason = provider_status()
    cfg = fallback_config()
    rpm, rpd = primary_limits()
    frpm, frpd = fallback_limits()
    if ok and mp.endpoint_kind(os.environ.get("INCIDENTIQ_MODEL_BASE_URL", "").strip()) == "openrouter":
        quota.REGISTRY.slot("openrouter", 1, rpm=rpm, rpd=rpd, tz=quota.UTC)
    if cfg["enabled"]:
        for number in range(1, cfg["key_count"] + 1):
            quota.REGISTRY.slot("google_ai_studio", number, rpm=frpm, rpd=frpd, tz=quota.PACIFIC)
    return {"primary_configured": ok, "fallback": {"configured": cfg["key_count"] > 0, "enabled": cfg["enabled"], "model_id": cfg["model_id"] if cfg["key_count"] else None,
                                                   "keys": cfg["key_count"], "problems": cfg["problems"]},
            "slots": quota.REGISTRY.snapshot()}
