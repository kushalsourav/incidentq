"""IncidentIQ MCP server (stdio) for Kiro: read-only access to incidents, evidence, investigations, evaluations,
regressions, improvement proposals, agent versions and benchmark comparisons.

Safety: no tool writes, executes commands or reads files other than the IncidentIQ database and agent config.
Label (ground-truth) text is never returned: evaluations are returned without `ground_truth`, and proposals contain
only failure codes, step numbers and evidence ids. Output sizes are bounded.
"""
from __future__ import annotations
import json
from mcp.server.fastmcp import FastMCP
from app import runs_store as rs
from app.evaluation import service as evaluation_service
from app.evidence_repo import SqliteEvidenceRepository
from app.improvement import benchmark, proposals, versions
from app.store import get_incident, initialize, list_incidents

MAX_CHARS = 60_000
mcp = FastMCP("incidentiq", instructions=(
    "Read-only IncidentIQ data for development. Use it to inspect why an investigation failed and to prepare a reviewed "
    "change to backend/agent_config/. It never returns benchmark answers; do not try to infer or hard-code them."))


def _bounded(obj) -> str:
    text = json.dumps(obj, ensure_ascii=False, default=str)
    if len(text) > MAX_CHARS:
        return json.dumps({"truncated": True, "chars": len(text), "preview": text[:MAX_CHARS]})
    return text


def _strip_labels(ev: dict) -> dict:
    ev = {k: v for k, v in ev.items() if k != "ground_truth"}
    for m in ev.get("metrics", []):
        m["details"] = {k: v for k, v in (m.get("details") or {}).items() if k not in ("expected", "claimed")}
    for f in ev.get("failures", []):
        if f["code"] == "INSUFFICIENT_EVIDENCE":
            f["message"] = "Run claimed a root cause where the labeled case expects none."
    return ev


@mcp.tool(name="list_incidents")
def list_incidents_tool(limit: int = 50) -> str:
    """List incidents (id, title, status, severity, source kind, event count)."""
    keys = ("id", "title", "status", "severity", "source_kind", "event_count", "created_at", "affected_services", "merged_into")
    return _bounded([{k: i.get(k) for k in keys} for i in list_incidents()[: max(1, min(limit, 200))]])


@mcp.tool(name="get_incident")
def get_incident_tool(incident_id: str) -> str:
    """Get one incident with its recent investigation runs and their latest evaluation summary."""
    inc = get_incident(incident_id)
    if not inc:
        return _bounded({"error": "Incident not found"})
    runs = [{"id": r["id"], "status": r["status"], "failure_reason": r["failure_reason"], "agent_config_version": r["agent_config_version"], "model_id": r["model_id"],
             "created_at": r["created_at"], "latest_evaluation": evaluation_service.latest_summary(r["id"])} for r in rs.list_runs(incident_id)[:20]]
    return _bounded({"incident": inc, "runs": runs})


@mcp.tool()
def search_evidence(incident_id: str, query: str = "", service: str = "", level: str = "", limit: int = 20) -> str:
    """Search an incident's stored evidence (text, service, level). At most 50 rows."""
    if not get_incident(incident_id):
        return _bounded({"error": "Incident not found"})
    rows = SqliteEvidenceRepository().search(incident_id, query=query or None, service=service or None, level=level or None, limit=max(1, min(limit, 50)))
    return _bounded({"count": len(rows), "rows": rows})


@mcp.tool()
def get_investigation(run_id: str) -> str:
    """Get a saved investigation run: answer, citation errors, and its tool trace (results truncated)."""
    run = rs.get_run(run_id)
    if not run:
        return _bounded({"error": "Investigation not found"})
    steps = []
    for s in rs.list_steps(run_id):
        result = s["result_json"] or ""
        steps.append({"ordinal": s["ordinal"], "kind": s["kind"], "tool": s["tool_name"], "arguments": s["arguments_json"], "error": s["error"],
                      "returned_evidence_ids": s["returned_evidence_ids"], "result_preview": result[:800]})
    return _bounded({"run": {**run, "citations": rs.list_citations(run_id)}, "steps": steps})


@mcp.tool()
def get_evaluation(evaluation_id: str) -> str:
    """Get a saved evaluation (metrics, failures with step and evidence references). Label text is never included."""
    ev = evaluation_service.get_evaluation(evaluation_id, include_ground_truth=False)
    return _bounded(_strip_labels(ev) if ev else {"error": "Evaluation not found"})


@mcp.tool()
def list_regression_failures(limit: int = 30) -> str:
    """Evaluations with critical failures (regression cases) and regressions in the latest benchmark comparison."""
    return _bounded(benchmark.regressions(max(1, min(limit, 100))))


@mcp.tool()
def list_proposals(status: str = "") -> str:
    """List improvement proposals, optionally by status (pending, applied, rejected, rolled_back)."""
    return _bounded([{k: p[k] for k in ("id", "created_at", "status", "failure_codes", "source_run_id", "source_evaluation_id", "source_agent_version", "applied_version", "incident_id")}
                     | {"title": p["body"]["title"]} for p in proposals.list_proposals(status or None)])


@mcp.tool()
def get_proposal(proposal_id: str) -> str:
    """Get an improvement proposal and its Markdown task for Kiro."""
    p = proposals.get(proposal_id)
    if not p:
        return _bounded({"error": "Proposal not found"})
    return _bounded({"proposal": p, "kiro_task_markdown": proposals.kiro_task(proposal_id)})


@mcp.tool()
def list_agent_versions() -> str:
    """List investigator versions in backend/agent_config/, the active version and the activation history."""
    return _bounded({"active_version": versions.active_version(), "versions": versions.discover(), "history": versions.history(50)})


@mcp.tool()
def compare_benchmarks(baseline_benchmark_id: str = "", candidate_benchmark_id: str = "") -> str:
    """Compare two completed benchmarks case by case. With no ids, list benchmarks instead."""
    if not baseline_benchmark_id or not candidate_benchmark_id:
        return _bounded([{k: b[k] for k in ("id", "created_at", "agent_version", "status", "model_id")} for b in benchmark.list_benchmarks()])
    try:
        return _bounded(benchmark.comparison(baseline_benchmark_id, candidate_benchmark_id))
    except benchmark.BenchmarkError as exc:
        return _bounded({"error": str(exc)})


def main() -> None:
    from app.envfile import load_env_file
    load_env_file()
    initialize()
    mcp.run("stdio")


if __name__ == "__main__":
    main()
