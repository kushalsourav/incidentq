"""Google AI Studio (Gemini) through its OpenAI-compatible endpoint. Used only as the fallback behind OpenRouter (see failover.py).

Gemini 3 attaches a "thought signature" to each function call it makes and refuses the next request of the same run when a function call
in the transcript has lost its signature (HTTP 400, "Function call is missing a thought_signature"). Over the OpenAI-compatible endpoint the signature
travels in `tool_calls[i].extra_content.google.thought_signature`. This adapter reads it into `ToolCallRequest.extra_content`; the runner and the
LangChain chat model keep it on the call and put it back unchanged in the next request.

A transcript can also contain calls that another model made (a run that started on OpenRouter and moved to Gemini part-way). Those have no signature, so
the first unsigned call of each assistant message gets Google's documented placeholder `skip_thought_signature_validator`, which tells Gemini
to accept it. Real signatures are never overwritten.

The key goes only in the Authorization header. It is never logged, stored or put in an error message.
"""
from __future__ import annotations
from .openai_compatible import OpenAICompatibleProvider
from .provider import ModelResponse
SIGNATURE_PLACEHOLDER = "skip_thought_signature_validator"
REASONING_EFFORTS = ("minimal", "low", "medium")
DEFAULT_REASONING_EFFORT = "low"
def _has_signature(call: dict) -> bool:
    extra = call.get("extra_content") if isinstance(call, dict) else None
    google = extra.get("google") if isinstance(extra, dict) else None
    return isinstance(google, dict) and bool(google.get("thought_signature"))
class GeminiProvider(OpenAICompatibleProvider):
    remote_free = True  # same data policy as OpenRouter's free models: free-tier prompts may be used by Google
    def __init__(self, model_id: str, api_key: str, base_url: str, key_slot: int, reasoning_effort: str = DEFAULT_REASONING_EFFORT):
        super().__init__(model_id, api_key, base_url, key_slot=key_slot)
        self.name = "google_ai_studio"
        self.min_interval_s = 0.0  # pacing comes from the local per-key budget in failover.py
        self.reasoning_effort = reasoning_effort if reasoning_effort in REASONING_EFFORTS else DEFAULT_REASONING_EFFORT
    def _prepare_messages(self, messages: list[dict]) -> list[dict]:
        out = []
        for message in messages:
            calls = message.get("tool_calls") if isinstance(message, dict) else None
            if calls and isinstance(calls[0], dict) and not _has_signature(calls[0]):
                first = {**calls[0], "extra_content": {"google": {"thought_signature": SIGNATURE_PLACEHOLDER}}}
                message = {**message, "tool_calls": [first, *calls[1:]]}
            out.append(message)
        return out
    def _body(self, messages, tools, temperature, max_tokens, tool_choice=None) -> dict:
        body = super()._body(messages, tools, temperature, max_tokens, tool_choice)
        body.pop("parallel_tool_calls", None)  # not part of Gemini's OpenAI-compatible surface; the runner executes one call per turn anyway
        body["reasoning_effort"] = self.reasoning_effort
        return body
    def complete(self, messages, tools, *, temperature, max_tokens, timeout, tool_choice=None) -> ModelResponse:
        response = super().complete(messages, tools, temperature=temperature, max_tokens=max_tokens, timeout=timeout, tool_choice=tool_choice)
        if response.served_model and response.served_model.startswith("models/"):
            response.served_model = response.served_model[len("models/"):]
        return response
