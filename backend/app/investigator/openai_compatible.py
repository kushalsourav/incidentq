"""OpenAI-compatible chat-completions adapter with function calling (httpx)."""
from __future__ import annotations
import json
import httpx
from .provider import ModelResponse, ProviderError, ProviderTimeout, ToolCallRequest


class OpenAICompatibleProvider:
    name = "openai_compatible"

    def __init__(self, model_id: str, api_key: str, base_url: str):
        self.model_id = model_id
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")

    def __repr__(self) -> str:
        return f"OpenAICompatibleProvider(model_id={self.model_id!r}, base_url={self._base_url!r})"  # never includes the key

    def complete(self, messages, tools, *, temperature, max_tokens, timeout):
        body = {
            "model": self.model_id, "messages": messages, "temperature": temperature, "max_tokens": max_tokens,
            "tools": [{"type": "function", "function": t} for t in tools],
            "parallel_tool_calls": False,
        }
        try:
            response = httpx.post(f"{self._base_url}/chat/completions", json=body, timeout=timeout,
                                  headers={"Authorization": f"Bearer {self._api_key}"})
        except httpx.TimeoutException as exc:
            raise ProviderTimeout("Model call timed out") from exc
        except httpx.HTTPError as exc:
            raise ProviderError(f"Model request failed: {type(exc).__name__}") from exc
        if response.status_code >= 400:
            # Do not echo the response body or headers: they may reflect request details.
            raise ProviderError(f"Model API returned HTTP {response.status_code}")
        try:
            data = response.json()
            message = data["choices"][0]["message"]
            usage = data.get("usage") or {}
            call = None
            if message.get("tool_calls"):
                raw = message["tool_calls"][0]
                text = raw["function"].get("arguments") or "{}"
                try:
                    arguments = json.loads(text)
                except json.JSONDecodeError:
                    arguments = text
                call = ToolCallRequest(id=raw["id"], name=raw["function"]["name"], arguments=arguments)
            return ModelResponse(content=message.get("content"), tool_call=call,
                                 tokens_in=usage.get("prompt_tokens"), tokens_out=usage.get("completion_tokens"))
        except (KeyError, IndexError, TypeError, ValueError) as exc:
            raise ProviderError("Model API returned an unexpected response shape") from exc
