#!/usr/bin/env python3
"""Start a real investigation through the local API, wait for it, evaluate it and print a summary.

Usage: python3 scripts/verify/investigate.py <incident_id> [--no-eval]
       python3 scripts/verify/investigate.py --run <run_id>          # summarize an existing run (and evaluate if none)
API base: env IQ_API (default http://127.0.0.1:8000). Uses only real endpoints; prints no secrets (the API has none to give).
The summary is what the stored records say; nothing is computed or filled in here.
"""
from __future__ import annotations
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

API = os.environ.get("IQ_API", "http://127.0.0.1:8000")


def req(method: str, path: str, body: dict | None = None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(API + path, data=data, method=method, headers={"content-type": "application/json"} if data else {})
    try:
        with urllib.request.urlopen(r, timeout=60) as resp:
            return resp.status, json.loads(resp.read() or b"null")
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read() or b"null")


def wait(run_id: str, limit_s: int = 600) -> dict:
    start = time.time()
    while True:
        _, run = req("GET", f"/api/investigations/{run_id}")
        if run["status"] not in ("queued", "running") or time.time() - start > limit_s:
            return run
        time.sleep(3)


def summarize(run: dict, evaluation: dict | None) -> dict:
    _, steps = req("GET", f"/api/investigations/{run['id']}/steps")
    turns, tools, errors = [], [], []
    for s in steps["items"]:
        result = json.loads(s["result_json"]) if s.get("result_json") else None
        if s["kind"] == "model_turn":
            turns.append({k: result.get(k) for k in ("tool", "finish_reason", "tokens_in", "tokens_out", "served_model", "cost", "rate_limit_retries", "waited_s") if k in result})
        elif s["kind"] == "tool_call":
            tools.append({"tool": s["tool_name"], "args": json.loads(s["arguments_json"]) if s.get("arguments_json") else None,
                          "returned": len(json.loads(s["returned_evidence_ids"])) if isinstance(s["returned_evidence_ids"], str) else len(s["returned_evidence_ids"]),
                          "error": s.get("error")})
        if s.get("error"):
            errors.append(s["error"][:200])
    answer = run.get("answer") or {}
    out = {"run_id": run["id"], "incident_id": run["incident_id"], "status": run["status"], "failure_reason": run.get("failure_reason"),
           "agent_version": run["agent_config_version"], "provider": run["provider"], "model_id": run["model_id"],
           "served_models": run.get("served_models"), "upstream_providers": run.get("upstream_providers"), "cost_total": run.get("cost_total"),
           "tokens_in": run.get("tokens_in"), "tokens_out": run.get("tokens_out"), "started_at": run.get("started_at"), "finished_at": run.get("finished_at"),
           "model_turns": len(turns), "tool_calls": len(tools), "turns": turns, "tools": tools, "errors": errors,
           "answer_status": answer.get("status"), "root_cause": answer.get("root_cause"), "confidence": answer.get("confidence"),
           "root_cause_evidence_ids": answer.get("root_cause_evidence_ids"),
           "citations": [(c["ref"], c["evidence_id"], bool(c["valid"])) for c in run.get("citations", [])], "citation_errors": run.get("citation_errors")}
    if evaluation:
        out["evaluation"] = {"id": evaluation["id"], "provider": evaluation.get("provider"), "model_id": evaluation.get("model_id"),
                             "verification_status": evaluation["verification_status"], "overall_score": evaluation["overall_score"],
                             "score_cap_applied": evaluation["score_cap_applied"], "failures": sorted({f["code"] for f in evaluation["failures"]}),
                             "metrics": {m["id"]: [m.get("status"), m.get("value")] for m in evaluation["metrics"] if "id" in m}}
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("incident", nargs="?")
    ap.add_argument("--run")
    ap.add_argument("--no-eval", action="store_true")
    args = ap.parse_args()
    if args.run:
        run_id = args.run
    else:
        code, body = req("POST", f"/api/incidents/{args.incident}/investigations")
        if code != 202:
            print(json.dumps({"start_failed": code, "detail": body}, indent=2))
            return 1
        run_id = body["id"]
    run = wait(run_id)
    _, run = req("GET", f"/api/investigations/{run_id}")
    evaluation = None
    if not args.no_eval and run["status"] not in ("queued", "running"):
        _, existing = req("GET", f"/api/investigations/{run_id}/evaluations")
        if existing["items"] and args.run:
            evaluation = existing["items"][0]
        else:
            code, evaluation = req("POST", f"/api/investigations/{run_id}/evaluations")
            if code != 201:
                evaluation = None
    print(json.dumps(summarize(run, evaluation), indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
