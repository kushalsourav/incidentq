"""OpenAI-compatible chat-completions adapter with function calling (httpx). Works with OpenRouter and local endpoints.

OpenRouter specifics (https://openrouter.ai/docs/api/reference/overview, .../errors-and-debugging, .../limits):
- Errors during generation can arrive with HTTP 200, as a top-level `error` or as `choices[0].error`.
- The response `model` is the model that served the request, `provider` the serving provider, `id` the generation id.
- `usage.cost` (credits) is recorded when present.
- Free variants are limited to 20 requests per minute and a daily request cap. Requests are paced, and 429s are
  retried a bounded number of times with backoff (Retry-After, then X-RateLimit-Reset, then exponential).

Free-only policy (see model_policy.py): requests carry `provider.max_price` 0 and `allow_fallbacks: false` and never a
`models` fallback list. A served model other than the pinned one, or a reported cost above 0, raises PolicyBreach.
The API key is sent only in the Authorization header and is never logged, stored or included in errors.
"""
from __future__ import annotations
import json
import os
import random
import threading
import time
import httpx
from . import model_policy as mp
from .provider import ModelResponse, PolicyBreach, ProviderError, ProviderTimeout, RateLimited, ToolCallRequest

DEFAULT_FREE_MIN_INTERVAL_S = 3.2   # 20 requests per minute on OpenRouter free variants, with a small margin
_pace_lock = threading.Lock()
_last_request_at: dict[str, float] = {}


def _env_float(name: str, default: float, low: float, high: float) -> float:
    try:
        return max(low, min(high, float(os.environ.get(name, default))))
    except ValueError:
        return default


def _error_code(err) -> str:
    # Only the provider's error code is reported. Messages are not echoed because they may reflect request content.
    code = err.get("code") if isinstance(err, dict) else None
    return str(code) if isinstance(code, (int, str)) and len(str(code)) <= 64 else ""


def _error_text(err) -> str:
    code = _error_code(err)
    return f"error code {code}" if code else "no error code"


def _extra_calls(raw_calls: list) -> list[ToolCallRequest]:
    """The tool calls after the first. Malformed entries are skipped (they are still counted in extra_tool_calls).
    Arguments are kept only because ToolCallRequest carries them; the runner never executes these calls."""
    out = []
    for index, raw in enumerate(raw_calls[1:], start=1):
        function = raw.get("function") if isinstance(raw, dict) else None
        if not isinstance(function, dict) or not isinstance(function.get("name"), str) or not function["name"]:
            continue
        text = function.get("arguments") or "{}"
        try:
            arguments = json.loads(text)
        except (json.JSONDecodeError, TypeError):
            arguments = text
        call_id = raw.get("id") if isinstance(raw.get("id"), str) and raw.get("id") else f"call_{index}"
        out.append(ToolCallRequest(id=call_id, name=function["name"], arguments=arguments))
    return out


class OpenAICompatibleProvider:
    def __init__(self, model_id: str, api_key: str, base_url: str, verification_id: str | None = None):
        self.model_id = model_id
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")
        self.verification_id = verification_id
        self.name = "openrouter" if self.is_openrouter else "openai_compatible"
        self.max_retries = int(_env_float("INCIDENTIQ_MODEL_MAX_RETRIES", 3, 0, 5))
        self.max_wait_s = _env_float("INCIDENTIQ_MODEL_RETRY_MAX_WAIT_S", 30.0, 0.0, 120.0)
        free = self.is_openrouter and model_id.lower().endswith(":free")
        self.min_interval_s = _env_float("INCIDENTIQ_MODEL_MIN_INTERVAL_S", DEFAULT_FREE_MIN_INTERVAL_S if free else 0.0, 0.0, 60.0)

    def __repr__(self) -> str:
        return f"OpenAICompatibleProvider(model_id={self.model_id!r}, base_url={self._base_url!r})"  # never includes the key

    @property
    def is_openrouter(self) -> bool:
        return mp.endpoint_kind(self._base_url) == "openrouter"

    def _headers(self) -> dict:
        headers = {"Authorization": f"Bearer {self._api_key}"}
        if self.is_openrouter:
            headers["X-Title"] = os.environ.get("INCIDENTIQ_APP_TITLE", "IncidentIQ")
            if os.environ.get("INCIDENTIQ_APP_URL"):
                headers["HTTP-Referer"] = os.environ["INCIDENTIQ_APP_URL"]
        return headers

    def capacity(self) -> dict:
        """Free-model daily request counter (OpenRouter only). Never includes the key."""
        return mp.key_capacity(self._api_key, self._base_url)

    def _pace(self, deadline: float | None = None) -> float:
        """Keep at least min_interval_s between requests to this model from this process. Returns seconds waited.
        Never sleeps past `deadline` (a time.monotonic() value); the caller then stops before sending."""
        if self.min_interval_s <= 0:
            return 0.0
        with _pace_lock:
            last = _last_request_at.get(self.model_id)
            wait = 0.0 if last is None else self.min_interval_s - (time.monotonic() - last)
            if wait > 0:
                if deadline is not None:
                    wait = min(wait, max(0.0, deadline - time.monotonic()))
                time.sleep(wait)
            _last_request_at[self.model_id] = time.monotonic()
        return max(0.0, wait)

    def _retry_wait(self, response: httpx.Response | None, attempt: int) -> float | None:
        """Seconds to wait before retrying a 429, or None when the limit will not clear within max_wait_s."""
        headers = response.headers if response is not None else {}
        retry_after = headers.get("retry-after")
        if retry_after:
            try:
                wait = float(retry_after)
                return wait if wait <= self.max_wait_s else None
            except ValueError:
                pass
        reset = headers.get("x-ratelimit-reset")
        if reset and headers.get("x-ratelimit-remaining") == "0":
            try:
                wait = float(reset) / 1000.0 - time.time()
                return max(0.0, wait) if wait <= self.max_wait_s else None
            except ValueError:
                pass
        return min(self.max_wait_s, 2.0 * (2 ** attempt)) * (0.8 + 0.4 * random.random())

    def _body(self, messages, tools, temperature, max_tokens, tool_choice=None) -> dict:
        body = {"model": self.model_id, "messages": messages, "temperature": temperature, "max_tokens": max_tokens,
                "tools": [{"type": "function", "function": t} for t in tools], "parallel_tool_calls": False}
        if tool_choice is not None:  # e.g. "none" for a final-answer step; the tools stay listed so earlier tool messages remain valid
            body["tool_choice"] = tool_choice
        if self.is_openrouter:
            # Refuse rather than route to a paid endpoint or a different provider; no `models` fallback list is sent.
            body["provider"] = {"allow_fallbacks": False, "max_price": {"prompt": 0, "completion": 0, "request": 0, "image": 0}}
        return body

    def complete(self, messages, tools, *, temperature, max_tokens, timeout, tool_choice=None):
        body = self._body(messages, tools, temperature, max_tokens, tool_choice)
        waited, retries = 0.0, 0
        # `timeout` bounds the whole call, including pacing and 429 back-off, so the runner's total_timeout_s holds.
        deadline = time.monotonic() + timeout
        while True:
            waited += self._pace(deadline)
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise ProviderTimeout("Model call deadline reached before the request was sent")
            try:
                response = httpx.post(f"{self._base_url}/chat/completions", json=body, timeout=remaining, headers=self._headers())
            except httpx.TimeoutException as exc:
                raise ProviderTimeout("Model call timed out") from exc
            except httpx.HTTPError as exc:
                raise ProviderError(f"Model request failed: {type(exc).__name__}") from exc
            rate_limited = response.status_code == 429
            data = None
            if not rate_limited and response.status_code < 400:
                try:
                    data = response.json()
                except ValueError as exc:
                    raise ProviderError("Model API returned a non-JSON response") from exc
                if isinstance(data, dict) and isinstance(data.get("error"), dict) and _error_code(data["error"]) == "429":
                    rate_limited = True
            if rate_limited:
                wait = self._retry_wait(response, retries)
                if retries >= self.max_retries or wait is None or waited + wait > self.max_wait_s:
                    reset = response.headers.get("x-ratelimit-reset")
                    raise RateLimited("Model API rate limit (HTTP 429) persisted after "
                                      f"{retries} retr{'y' if retries == 1 else 'ies'}" + (f"; limit resets at epoch ms {reset[:16]}" if reset else ""))
                wait = min(wait, max(0.0, deadline - time.monotonic()))  # never sleep past the call deadline
                time.sleep(wait)
                waited += wait
                retries += 1
                if time.monotonic() >= deadline:
                    raise RateLimited(f"Model API rate limit (HTTP 429) persisted until the call deadline after {retries} "
                                      f"retr{'y' if retries == 1 else 'ies'}")
                continue
            break
        if response.status_code >= 400:
            # Only the status and the provider's error code are reported: bodies may reflect request details.
            code = ""
            try:
                code = _error_code(response.json().get("error"))
            except (ValueError, AttributeError):
                pass
            raise ProviderError(f"Model API returned HTTP {response.status_code}" + (f" (error code {code})" if code and code != str(response.status_code) else ""))
        if isinstance(data, dict) and data.get("error"):
            raise ProviderError(f"Model API reported an error during generation: {_error_text(data['error'])}")
        try:
            choice = data["choices"][0]
            if choice.get("error"):
                raise ProviderError(f"Model API reported an error during generation: {_error_text(choice['error'])}")
            message = choice["message"]
            usage = data.get("usage") or {}
            cost = usage.get("cost") if isinstance(usage.get("cost"), (int, float)) and not isinstance(usage.get("cost"), bool) else None
            served = data.get("model") if isinstance(data.get("model"), str) else None
            if self.is_openrouter:
                if cost is not None and cost > 0:
                    raise PolicyBreach(f"Paid inference reported (cost {cost}); the free-only policy stops this run")
                if not mp.served_model_matches(self.model_id, served):
                    raise PolicyBreach(f"Served model {str(served)[:120]!r} differs from the pinned model {self.model_id!r}")
            call = None
            if message.get("tool_calls"):
                raw = message["tool_calls"][0]
                text = raw["function"].get("arguments") or "{}"
                try:
                    arguments = json.loads(text)
                except json.JSONDecodeError:
                    arguments = text
                call = ToolCallRequest(id=raw.get("id") or "call_0", name=raw["function"]["name"], arguments=arguments)
            extras = _extra_calls(message.get("tool_calls") or [])
            content = message.get("content")
            if isinstance(content, list):  # some providers return content parts
                content = "".join(p.get("text", "") for p in content if isinstance(p, dict))
            upstream = data.get("provider") if isinstance(data.get("provider"), str) else None
            return ModelResponse(content=content, tool_call=call, tokens_in=usage.get("prompt_tokens"), tokens_out=usage.get("completion_tokens"),
                                 served_model=served, generation_id=data.get("id") if isinstance(data.get("id"), str) else None,
                                 finish_reason=choice.get("finish_reason"), cost=cost,
                                 extra_tool_calls=max(0, len(message.get("tool_calls") or []) - 1), extra_calls=extras, upstream_provider=upstream,
                                 retries=retries, waited_s=round(waited, 3))
        except ProviderError:
            raise
        except (KeyError, IndexError, TypeError, ValueError, AttributeError) as exc:
            raise ProviderError("Model API returned an unexpected response shape") from exc
