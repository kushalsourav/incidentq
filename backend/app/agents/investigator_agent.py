"""The Investigator agent as an orchestrator node.

The agent itself is `app.investigator.runner.execute_run`: a tool-calling loop with step limits, citations and a repair turn. It is not rewritten,
so v1 to v5 results stay comparable. This adapter creates the run, runs it in a worker thread and turns each saved step into an event as it appears.
"""
from __future__ import annotations
import json
import threading
import time
from typing import Callable
from .. import runs_store as rs
from ..improvement import versions
from ..investigator.provider import ModelProvider
from ..investigator.runner import execute_run

Emit = Callable[..., int]


def _short(text: object, n: int = 140) -> str:
    s = text if isinstance(text, str) else json.dumps(text, ensure_ascii=False, default=str)
    s = " ".join(s.split())
    return s if len(s) <= n else s[: n - 1] + "…"


def describe_step(step: dict) -> dict | None:
    """One saved step as a short event payload, or None for steps with nothing to show."""
    kind = step["kind"]
    if kind == "tool_call":
        args = json.loads(step["arguments_json"]) if step.get("arguments_json") else {}
        out = {"step": step["ordinal"], "tool": step["tool_name"], "args": _short(args, 100), "arguments": args if len(json.dumps(args)) <= 600 else {}, "evidence": len(step.get("returned_evidence_ids") or [])}
        raw = step.get("result_json") or ""
        if raw and len(raw) <= 6000:  # small results travel whole, so the screen can say what the call found
            out["result"] = json.loads(raw)
        if step.get("error"):
            out["error"] = _short(step["error"], 120)
        return out
    if kind == "model_turn":
        result = json.loads(step["result_json"]) if step.get("result_json") else {}
        text = (result.get("content") or "").strip()
        return {"step": step["ordinal"], "thought": _short(text, 160)} if text else None
    if kind == "error":
        return {"step": step["ordinal"], "error": _short(step.get("error") or "", 160)}
    return None


def run_investigator(incident_id: str, version: str, provider: ModelProvider, emit: Emit, node: str = "investigate") -> str:
    """Runs the investigator for one incident with one version. Returns the run id; the run row holds the outcome."""
    cfg = versions.config_for(version)
    run = rs.create_run(incident_id, agent_config_version=cfg.version, agent_config_hash=cfg.config_hash, provider=provider.name, model_id=provider.model_id,
                        temperature=cfg.temperature, limits=cfg.limits.as_dict(), prompt_hash=cfg.prompt_hash)
    emit("agent_started", node, agent="investigator", run_id=run["id"], version=version, tools=list(cfg.tools) + [s.name for s in cfg.tool_specs])
    worker = threading.Thread(target=execute_run, args=(run["id"], provider, cfg), daemon=True)
    worker.start()
    seen = 0
    while True:
        alive = worker.is_alive()
        steps = rs.list_steps(run["id"])
        for step in steps[seen:]:
            payload = describe_step(step)
            if payload:
                emit("agent_step", node, agent="investigator", **payload)
        seen = len(steps)
        if not alive:
            break
        time.sleep(0.6)
    final = rs.get_run(run["id"]) or {}
    answer = final.get("answer") or {}
    emit("agent_finished", node, agent="investigator", run_id=run["id"], status=final.get("status"), failure_reason=final.get("failure_reason"),
         answer_status=answer.get("status"), summary=_short(answer.get("summary") or "", 220), confidence=answer.get("confidence"),
         answered_by=final.get("answered_by") or [], pinned_provider=final.get("provider"),
         confidence_note="The model's own estimate.")
    return run["id"]
