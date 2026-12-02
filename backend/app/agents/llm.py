"""LangChain chat-model adapter over the project's own model provider.

The improver agent is a LangGraph agent, but its model calls go through the same `OpenAICompatibleProvider` as the investigator:
the same pinned model, the free-only policy, request pacing, 429 back-off and served-model checks. A model call budget is enforced here,
so a looping agent cannot spend the day's free requests.
"""
from __future__ import annotations
import json
from typing import Any, Callable, Sequence
from langchain_core.callbacks import CallbackManagerForLLMRun
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.utils.function_calling import convert_to_openai_tool
from ..investigator.provider import ModelProvider


class ModelBudgetExceeded(Exception):
    """The agent used all the model calls it was allowed."""


def _to_wire(messages: Sequence[BaseMessage]) -> list[dict]:
    out: list[dict] = []
    for m in messages:
        if isinstance(m, SystemMessage):
            out.append({"role": "system", "content": str(m.content)})
        elif isinstance(m, HumanMessage):
            out.append({"role": "user", "content": str(m.content)})
        elif isinstance(m, AIMessage):
            item: dict[str, Any] = {"role": "assistant", "content": str(m.content) if m.content else None}
            if m.tool_calls:
                extras = m.additional_kwargs.get("tool_extra_content") or {}  # e.g. Gemini thought signatures, kept per tool call id and sent back unchanged
                item["tool_calls"] = [{"id": c["id"], "type": "function", "function": {"name": c["name"], "arguments": json.dumps(c["args"], sort_keys=True, default=str)},
                                       **({"extra_content": extras[c["id"]]} if extras.get(c["id"]) else {})} for c in m.tool_calls]
            out.append(item)
        elif isinstance(m, ToolMessage):
            out.append({"role": "tool", "tool_call_id": m.tool_call_id, "content": str(m.content)})
        else:
            out.append({"role": "user", "content": str(m.content)})
    return out


class ProviderChatModel(BaseChatModel):
    """Chat model that calls `provider.complete`. One tool call per turn, like the investigator."""
    provider: Any
    max_calls: int = 20
    temperature: float = 0.0
    max_tokens: int = 3000
    call_timeout_s: float = 90.0
    on_call: Any = None  # optional callback(call_number, response) for the event stream
    budget: Any = None  # shared {'n': int} so copies made by bind_tools count together
    tools_schema: list = []

    @property
    def _llm_type(self) -> str:
        return "incidentiq-provider"

    def bind_tools(self, tools: Sequence[Any], **kwargs: Any):  # type: ignore[override]
        schemas = []
        for t in tools:
            fn = convert_to_openai_tool(t)["function"]
            schemas.append({"name": fn["name"], "description": fn.get("description", ""), "parameters": fn.get("parameters", {"type": "object", "properties": {}})})
        return self.model_copy(update={"tools_schema": schemas})

    def _generate(self, messages: list[BaseMessage], stop: list[str] | None = None, run_manager: CallbackManagerForLLMRun | None = None, **kwargs: Any) -> ChatResult:
        if self.budget is None:
            object.__setattr__(self, "budget", {"n": 0})
        if self.budget["n"] >= self.max_calls:
            raise ModelBudgetExceeded(f"the agent used its {self.max_calls} model calls")
        self.budget["n"] += 1
        response = self.provider.complete(_to_wire(messages), self.tools_schema, temperature=self.temperature, max_tokens=self.max_tokens, timeout=self.call_timeout_s)
        tool_calls = []
        if response.tool_call is not None:
            args = response.tool_call.arguments
            if not isinstance(args, dict):
                try:
                    args = json.loads(args) if isinstance(args, str) else {}
                except json.JSONDecodeError:
                    args = {}
            tool_calls = [{"id": response.tool_call.id, "name": response.tool_call.name, "args": args, "type": "tool_call"}]
        extras = {response.tool_call.id: response.tool_call.extra_content} if response.tool_call is not None and getattr(response.tool_call, "extra_content", None) else {}
        msg = AIMessage(content=response.content or "", tool_calls=tool_calls, additional_kwargs={"tool_extra_content": extras} if extras else {},
                        response_metadata={"finish_reason": response.finish_reason, "served_model": response.served_model, "tokens_in": response.tokens_in, "tokens_out": response.tokens_out,
                                           "model_provider": getattr(response, "model_provider", None), "key_slot": getattr(response, "key_slot", None)})
        if self.on_call:
            self.on_call(self.budget["n"], response)
        return ChatResult(generations=[ChatGeneration(message=msg)])
