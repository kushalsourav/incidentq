"""Free-only model probe (no incident data, no investigation records).

Usage (from backend/):
    .venv/bin/python -m app.model_probe                       # the configured INCIDENTIQ_MODEL_ID
    .venv/bin/python -m app.model_probe --model vendor/m:free # a comparison model (same policy applies)
    .venv/bin/python -m app.model_probe --capacity-only       # free-model daily request counter only

Steps: load backend/.env the same way the server does, apply the free-only policy and the catalog verification
(stored in model_verifications), then a two-turn exchange through the real adapter:
  turn 1 must return a call to a harmless `echo_marker` tool;
  turn 2 sends the tool result back in the runner's message format and asks for a final answer in the
  investigator's JSON answer format, which is parsed by the same parser the runner uses.
The report shows requested and served model ids, finish reasons, tokens, cost, retries and latency, and the
free-model request counter before and after. It never prints the API key, the key label, the base URL or bodies.
Uses 2 free-model requests (more only if 429 retries happen). Exit code 0 only if every check passed.
"""
from __future__ import annotations
import argparse
import json
import sys
import time
import uuid
from .envfile import load_env_file
from .investigator.provider import ProviderError, ProviderUnavailable, get_provider
from .investigator.schema import AnswerInvalid, parse_answer

TOOL = {"name": "echo_marker", "description": "Returns the marker string it is given. Used only to verify tool calling.",
        "parameters": {"type": "object", "properties": {"marker": {"type": "string"}}, "required": ["marker"], "additionalProperties": False}}
FINAL_INSTRUCTION = ('Now reply with exactly one JSON object and nothing else, in this format: '
                     '{"status": "insufficient_evidence", "summary": "<one sentence>", "next_checks": ["<one check>"], "confidence": 0.1}. '
                     'Do not include a root_cause field.')


def _turn(resp, seconds: float) -> dict:
    return {"served_model": resp.served_model, "upstream_provider": resp.upstream_provider, "finish_reason": resp.finish_reason,
            "tokens_in": resp.tokens_in, "tokens_out": resp.tokens_out, "cost": resp.cost, "seconds": round(seconds, 2),
            "tool_called": resp.tool_call.name if resp.tool_call else None, "ignored_parallel_tool_calls": resp.extra_tool_calls,
            "rate_limit_retries": resp.retries, "waited_s": resp.waited_s}


def _capacity(provider) -> dict | None:
    if not hasattr(provider, "capacity"):
        return None
    cap = provider.capacity()
    return cap.get("free_model_daily_requests") if cap.get("available") else {"unavailable": cap.get("reason")}


def probe(model_id: str | None = None, timeout: float = 60.0, capacity_only: bool = False) -> dict:
    report: dict = {"ok": False}
    try:
        provider = get_provider(model_id)
    except ProviderUnavailable as exc:
        report["error"] = str(exc)
        return report
    report.update(provider=provider.name, requested_model=provider.model_id, verification_id=getattr(provider, "verification_id", None),
                  capacity_before=_capacity(provider))
    if capacity_only:
        report["ok"] = True
        return report
    marker = f"probe-{uuid.uuid4().hex[:8]}"
    messages = [{"role": "system", "content": "You verify tool calling. Always use the provided tool when asked."},
                {"role": "user", "content": f"Call the echo_marker tool with marker \"{marker}\". Do not answer in text."}]
    try:
        t0 = time.monotonic()
        first = provider.complete(messages, [TOOL], temperature=0.0, max_tokens=400, timeout=timeout)
        report["turn1"] = _turn(first, time.monotonic() - t0)
        call = first.tool_call
        args_ok = call is not None and call.name == "echo_marker" and isinstance(call.arguments, dict) and call.arguments.get("marker") == marker
        report["turn1"]["arguments_valid"] = args_ok
        if not args_ok:
            report["error"] = "turn 1 did not return a valid echo_marker tool call"
            report["turn1"]["content_preview"] = (first.content or "")[:200]
            return report
        messages.append({"role": "assistant", "content": None, "tool_calls": [
            {"id": call.id, "type": "function", "function": {"name": call.name, "arguments": json.dumps(call.arguments, sort_keys=True)}}]})
        messages.append({"role": "tool", "tool_call_id": call.id, "content": json.dumps({"marker": marker})})
        messages.append({"role": "user", "content": FINAL_INSTRUCTION})
        t1 = time.monotonic()
        second = provider.complete(messages, [TOOL], temperature=0.0, max_tokens=600, timeout=timeout)
        report["turn2"] = _turn(second, time.monotonic() - t1)
        try:
            answer = parse_answer(second.content)
            report["turn2"]["answer_parsed"] = True
            report["turn2"]["answer_status"] = answer.status
            report["ok"] = answer.status == "insufficient_evidence"
            if not report["ok"]:
                report["error"] = "turn 2 parsed but did not follow the requested status"
        except AnswerInvalid as exc:
            report["turn2"]["answer_parsed"] = False
            report["turn2"]["parse_error"] = str(exc)[:200]
            report["turn2"]["content_preview"] = (second.content or "")[:200]
            report["error"] = "turn 2 was not a valid JSON answer"
    except ProviderError as exc:
        report["error"] = f"{type(exc).__name__}: {str(exc)[:300]}"
    finally:
        if "turn1" in report:
            report["capacity_after"] = _capacity(provider)
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--model", help="model id to probe instead of INCIDENTIQ_MODEL_ID (free-only policy still applies)")
    parser.add_argument("--capacity-only", action="store_true", help="only verify the model and read the free-model request counter")
    args = parser.parse_args(argv)
    load_env_file()
    from .store import initialize
    initialize()  # verification records are stored in the database
    report = probe(args.model, capacity_only=args.capacity_only)
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
