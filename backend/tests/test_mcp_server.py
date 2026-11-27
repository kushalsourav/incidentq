"""The MCP server spoken to over real stdio with the official MCP client, against a database with saved runs."""
import json
import os
import sys
from pathlib import Path
import anyio
import pytest
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from app.improvement import proposals
from tests.fakes import ScriptedProvider, final, tool

BACKEND = Path(__file__).resolve().parents[1]
EXPECTED_TOOLS = {"list_incidents", "get_incident", "search_evidence", "get_investigation", "get_evaluation", "list_regression_failures", "list_proposals",
                  "get_proposal", "list_agent_versions", "compare_benchmarks"}


async def _session_calls(db: str, calls: list[tuple[str, dict]]):
    params = StdioServerParameters(command=sys.executable, args=[str(BACKEND / "mcp_server" / "run.py")], cwd="/",  # any cwd works
                                   env={**os.environ, "INCIDENTIQ_DB_PATH": db, "INCIDENTIQ_ENV_FILE": "/nonexistent"})
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = await session.list_tools()
            results = []
            for name, args in calls:
                r = await session.call_tool(name, args)
                results.append(json.loads(r.content[0].text))
            return tools, results


def test_mcp_tools_over_stdio_are_read_only_and_never_return_labels(client, use_provider, evidence_ids, tmp_path):
    ids = evidence_ids("ctrl_healthy")
    use_provider(ScriptedProvider([tool("search_evidence", {}), final(status="diagnosed", root_cause="backup caused outage", root_cause_evidence_ids=[ids[2]])]))
    run_id = client.post("/api/incidents/ctrl_healthy/investigations").json()["id"]
    ev = client.post(f"/api/investigations/{run_id}/evaluations").json()
    pid = client.post(f"/api/evaluations/{ev['id']}/proposals").json()["id"]
    db = os.environ["INCIDENTIQ_DB_PATH"]

    tools, (incidents, incident, evidence, inv, evaluation, regressions, props, prop, agent_versions, benches, missing) = anyio.run(_session_calls, db, [
        ("list_incidents", {}), ("get_incident", {"incident_id": "ctrl_healthy"}), ("search_evidence", {"incident_id": "ctrl_healthy", "query": "latency"}),
        ("get_investigation", {"run_id": run_id}), ("get_evaluation", {"evaluation_id": ev["id"]}), ("list_regression_failures", {}),
        ("list_proposals", {}), ("get_proposal", {"proposal_id": pid}), ("list_agent_versions", {}), ("compare_benchmarks", {}), ("get_investigation", {"run_id": "run_nope"}),
    ])
    assert {t.name for t in tools.tools} == EXPECTED_TOOLS
    assert {i["id"] for i in incidents} >= {"sample_checkout", "ctrl_healthy"}
    assert incident["runs"][0]["id"] == run_id and incident["runs"][0]["latest_evaluation"]["id"] == ev["id"]
    assert evidence["count"] >= 1 and all(r["source"].startswith("file-") for r in evidence["rows"])
    assert inv["run"]["id"] == run_id and inv["steps"][1]["tool"] == "search_evidence"
    assert evaluation["id"] == ev["id"] and "INSUFFICIENT_EVIDENCE" in {f["code"] for f in evaluation["failures"]}
    assert any(f["run_id"] == run_id for f in regressions["evaluation_failures"])
    assert props[0]["id"] == pid and "## Acceptance criteria" in prop["kiro_task_markdown"]
    assert agent_versions["active_version"] == "v1" and benches == [] and missing == {"error": "Investigation not found"}
    everything = json.dumps([incidents, incident, evidence, inv, evaluation, regressions, props, prop, agent_versions])
    assert "ground_truth" not in everything and "expected_outcome" not in everything and "label expects 'healthy'" not in everything
    assert not proposals.contains_label_text(everything)
    from app.store import connect
    with connect() as c:
        assert c.execute("SELECT COUNT(*) FROM investigation_runs").fetchone()[0] == 1 and c.execute("SELECT COUNT(*) FROM improvement_proposals").fetchone()[0] == 1


def test_mcp_registration_points_at_the_entry_point():
    # Ready-to-use Kiro config. Copying it to .kiro/settings/mcp.json needs the user's approval (workspace permission rule).
    paths = [BACKEND / "mcp_server" / "kiro-mcp.json"] + [p for p in [BACKEND.parent / ".kiro" / "settings" / "mcp.json"] if p.exists()]
    for path in paths:
        _check_registration(json.loads(path.read_text()))


def _check_registration(cfg):
    server = cfg["mcpServers"]["incidentiq"]
    assert server["command"].endswith("backend/.venv/bin/python") and server["args"][-1].endswith("backend/mcp_server/run.py")
    assert set(server.get("autoApprove", [])) <= EXPECTED_TOOLS
    assert "INCIDENTIQ_MODEL_API_KEY" not in json.dumps(server)


def test_mcp_package_has_no_write_paths():
    text = (BACKEND / "mcp_server" / "server.py").read_text()
    for forbidden in ("subprocess", "os.system", "open(", ".write(", "INSERT", "UPDATE ", "DELETE", "create_run", "evaluate_run", "activate(", "rollback(", "transition("):
        assert forbidden not in text, forbidden
