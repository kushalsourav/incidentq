"""Test doubles. The scripted provider exists ONLY in tests; the product API never uses it."""
from __future__ import annotations
import copy
import json
from app.investigator.provider import ModelResponse, ProviderUnavailable, ToolCallRequest


class ScriptedProvider:
    name = "scripted"
    model_id = "scripted-model"

    def __init__(self, script):
        self.script = list(script)
        self.requests: list[dict] = []

    def complete(self, messages, tools, *, temperature, max_tokens, timeout, tool_choice=None):
        self.requests.append({"messages": copy.deepcopy(messages), "tools": copy.deepcopy(tools), "timeout": timeout, "tool_choice": tool_choice})
        if not self.script:
            raise AssertionError("scripted provider exhausted")
        item = self.script.pop(0)
        if isinstance(item, Exception):
            raise item
        if callable(item):
            item = item(messages)
        return item


class FakeSource:
    def __init__(self, provider=None, reason="Model not configured. Set: TEST"):
        self.provider, self.reason = provider, reason
        self.choices = []  # the model choice of each get() call (None when the caller did not pick one)

    def status(self):
        return (True, None) if self.provider else (False, self.reason)

    def get(self, model_id=None, choice=None):
        self.choices.append(choice)
        if not self.provider:
            raise ProviderUnavailable(self.reason)
        return self.provider


def tool(name, args=None, call_id="c1"):
    return ModelResponse(tool_call=ToolCallRequest(call_id, name, {} if args is None else args), tokens_in=10, tokens_out=5)


def multi(*calls):
    """One assistant turn with several tool calls. Each call is (name, args, id). The first is `tool_call`, the rest are the ignored extras."""
    reqs = [ToolCallRequest(cid, name, {} if args is None else args) for name, args, cid in calls]
    return ModelResponse(tool_call=reqs[0], extra_calls=reqs[1:], extra_tool_calls=len(reqs) - 1, tokens_in=10, tokens_out=5)


def length(content=None, tool_call=None):
    """A response cut off by the output limit (finish_reason 'length')."""
    return ModelResponse(content=content, tool_call=tool_call, finish_reason="length", tokens_in=10, tokens_out=2000)


def final(**fields):
    return ModelResponse(content=json.dumps(fields), tokens_in=20, tokens_out=40)


def raw(text):
    return ModelResponse(content=text, tokens_in=1, tokens_out=1)
