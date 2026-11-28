"""OpenAI-compatible chat-completions adapter with function calling (httpx). Works with OpenAI and OpenRouter.

OpenRouter specifics handled here (https://openrouter.ai/docs/api/reference/overview, .../errors-and-debugging):
- Errors that happen during generation can arrive with HTTP 200, as a top-level `error` or as `choices[0].error`.
- The response `model` is the model that actually served the request (routing can differ from the requested id), and
  `id` is the generation id usable for later cost queries. Both are recorded.
- `finish_reason` is normalized to tool_calls | stop | length | content_filter | error.
- `usage.cost` (credits) is optional and recorded when present.
The API key is sent only in the Authorization header and is never logged, stored or included in errors.
"""
from __future__ import annotations
import json
import os
import httpx
from .provider import ModelResponse, ProviderError, ProviderTimeout, ToolCallRequest


def _error_text(err) -> str:
    # Only the provider's error code is reported. Messages are not echoed because they may reflect request content.
    code = err.get("code") if isinstance(err, dict) else None
    if isinstance(code, (int, str)) and len(str(code)) <= 64:
        return f"error code {code}"
    return "no error code"


class OpenAICompatibleProvider:
    name = "openai_compatible"

    def __init__(self, model_id: str, api_key: str, base_url: str):
        self.model_id = model_id
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")

    def __repr__(self) -> str:
        return f"OpenAICompatibleProvider(model_id={self.model_id!r}, base_url={self._base_url!r})"  # never includes the key

    @property
    def is_openrouter(self) -> bool:
        return "openrouter.ai" in self._base_url

    def _headers(self) -> dict:
        headers = {"Authorization": f"Bearer {self._api_key}"}
        if self.is_openrouter:
            # Optional OpenRouter app attribution headers (no secrets).
            headers["X-Title"] = os.environ.get("INCIDENTIQ_APP_TITLE", "IncidentIQ")
            if os.environ.get("INCIDENTIQ_APP_URL"):
                headers["HTTP-Referer"] = os.environ["INCIDENTIQ_APP_URL"]
        return headers

    def complete(self, messages, tools, *, temperature, max_tokens, timeout):
        body = {
            "model": self.model_id, "messages": messages, "temperature": temperature, "max_tokens": max_tokens,
            "tools": [{"type": "function", "function": t} for t in tools],
            "parallel_tool_calls": False,
        }
        try:
            response = httpx.post(f"{self._base_url}/chat/completions", json=body, timeout=timeout, headers=self._headers())
        except httpx.TimeoutException as exc:
            raise ProviderTimeout("Model call timed out") from exc
        except httpx.HTTPError as exc:
            raise ProviderError(f"Model request failed: {type(exc).__name__}") from exc
        if response.status_code >= 400:
            # Only the status and the provider's error code are reported: bodies may reflect request details.
            code = None
            try:
                code = (response.json().get("error") or {}).get("code")
            except (ValueError, AttributeError):
                pass
            raise ProviderError(f"Model API returned HTTP {response.status_code}" + (f" (error code {code})" if code not in (None, response.status_code) else ""))
        try:
            data = response.json()
        except ValueError as exc:
            raise ProviderError("Model API returned a non-JSON response") from exc
        if isinstance(data, dict) and data.get("error"):
            raise ProviderError(f"Model API reported an error during generation: {_error_text(data['error'])}")
        try:
            choice = data["choices"][0]
            if choice.get("error"):
                raise ProviderError(f"Model API reported an error during generation: {_error_text(choice['error'])}")
            message = choice["message"]
            usage = data.get("usage") or {}
            call = None
            if message.get("tool_calls"):
                raw = message["tool_calls"][0]
                text = raw["function"].get("arguments") or "{}"
                try:
                    arguments = json.loads(text)
                except json.JSONDecodeError:
                    arguments = text
                call = ToolCallRequest(id=raw.get("id") or "call_0", name=raw["function"]["name"], arguments=arguments)
            content = message.get("content")
            if isinstance(content, list):  # some providers return content parts
                content = "".join(p.get("text", "") for p in content if isinstance(p, dict))
            return ModelResponse(content=content, tool_call=call, tokens_in=usage.get("prompt_tokens"), tokens_out=usage.get("completion_tokens"),
                                 served_model=data.get("model"), generation_id=data.get("id"), finish_reason=choice.get("finish_reason"),
                                 cost=usage.get("cost") if isinstance(usage.get("cost"), (int, float)) else None,
                                 extra_tool_calls=max(0, len(message.get("tool_calls") or []) - 1))
        except ProviderError:
            raise
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            raise ProviderError("Model API returned an unexpected response shape") from exc
