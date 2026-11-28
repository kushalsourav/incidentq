"""Minimal tool-calling probe for the configured model (no incident data, no database writes).

Usage (from backend/):  .venv/bin/python -m app.model_probe

It loads backend/.env the same way the server does, sends a two-turn exchange through the real adapter
(turn 1 must return a call to a harmless `echo_marker` tool; turn 2 sends the tool result back in the same
message format the investigator runner uses and expects a text reply), and prints a JSON report.
The report contains the requested and served model ids, finish reasons, token counts, optional cost and
latency. It never prints the API key, the base URL or response bodies. Exit code 0 only if both turns passed.
"""
from __future__ import annotations
import json
import sys
import time
import uuid
from .envfile import load_env_file
from .investigator.provider import ProviderError, ProviderUnavailable, get_provider

TOOL = {"name": "echo_marker", "description": "Returns the marker string it is given. Used only to verify tool calling.",
        "parameters": {"type": "object", "properties": {"marker": {"type": "string"}}, "required": ["marker"], "additionalProperties": False}}


def _turn(resp, seconds: float) -> dict:
    return {"served_model": resp.served_model, "finish_reason": resp.finish_reason, "tokens_in": resp.tokens_in, "tokens_out": resp.tokens_out,
            "cost": resp.cost, "seconds": round(seconds, 2), "tool_called": resp.tool_call.name if resp.tool_call else None,
            "ignored_parallel_tool_calls": resp.extra_tool_calls}


def probe(timeout: float = 60.0) -> dict:
    report: dict = {"ok": False}
    try:
        provider = get_provider()
    except ProviderUnavailable as exc:
        report["error"] = str(exc)
        return report
    report.update(provider=provider.name, requested_model=provider.model_id)
    marker = f"probe-{uuid.uuid4().hex[:8]}"
    messages = [{"role": "system", "content": "You verify tool calling. Always use the provided tool when asked."},
                {"role": "user", "content": f"Call the echo_marker tool with marker \"{marker}\". Do not answer in text."}]
    try:
        t0 = time.monotonic()
        first = provider.complete(messages, [TOOL], temperature=0.0, max_tokens=200, timeout=timeout)
        report["turn1"] = _turn(first, time.monotonic() - t0)
        call = first.tool_call
        args_ok = call is not None and call.name == "echo_marker" and isinstance(call.arguments, dict) and call.arguments.get("marker") == marker
        report["turn1"]["arguments_valid"] = args_ok
        if not args_ok:
            report["error"] = "turn 1 did not return a valid echo_marker tool call"
            return report
        messages.append({"role": "assistant", "content": None, "tool_calls": [
            {"id": call.id, "type": "function", "function": {"name": call.name, "arguments": json.dumps(call.arguments, sort_keys=True)}}]})
        messages.append({"role": "tool", "tool_call_id": call.id, "content": json.dumps({"marker": marker})})
        t1 = time.monotonic()
        second = provider.complete(messages, [TOOL], temperature=0.0, max_tokens=200, timeout=timeout)
        report["turn2"] = _turn(second, time.monotonic() - t1)
        report["turn2"]["text_reply"] = bool((second.content or "").strip())
        report["ok"] = report["turn2"]["text_reply"] or second.tool_call is not None
        if not report["ok"]:
            report["error"] = "turn 2 returned neither text nor a tool call"
    except ProviderError as exc:
        report["error"] = str(exc)[:300]
    return report


def main() -> int:
    load_env_file()
    report = probe()
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
