"""Read-time sanitization of evaluations, comparisons and proposals written before task 6.2 (task 6.8, Requirements 10.4, 10.13, 10.14, 10.16, 10.29, 12.1).

Stored rows are append-only, so rows written by the old metric code keep outcome-naming text. The rows here are INSERTED into the temporary
database of each test in that historical shape (see tests/historical_rows.py); nothing touches backend/data. What is served to MCP, the read
API and proposals must carry no outcome-implying phrase, while failure codes, the 40 cap flag, scores, statuses and hashes stay visible and the
stored rows stay byte-identical.
"""
import json
import os
import shutil
from pathlib import Path
import anyio
import pytest
from app.evaluation import service as evaluation_service
from app.improvement import benchmark, phase1, proposals
from app.store import connect
from tests import historical_rows as H
from tests.fakes import ScriptedProvider, final, tool
from tests.leak_phrases import find_leaks
from tests.test_runner import good_script

BACKEND = Path(__file__).resolve().parents[1]


def _claim(ids):  # a diagnosis on a case whose label expects none: INSUFFICIENT_EVIDENCE critical failure, cap 40
    return ScriptedProvider([tool("search_evidence", {}), final(status="diagnosed", root_cause="backup caused outage", root_cause_evidence_ids=[ids[2]])])


def _abstain():
    return ScriptedProvider([tool("search_evidence", {}), final(status="insufficient_evidence", summary="not enough", confidence=0.3)])


@pytest.fixture
def heldout_ctrl_healthy(monkeypatch, tmp_path):
    """ctrl_healthy (case_004) with split `heldout`. Must be requested BEFORE `client`."""
    d = tmp_path / "heldout_controlled"
    shutil.copytree(BACKEND.parent / "datasets" / "controlled", d)
    manifest = d / "case_004_manifest.json"
    raw = json.loads(manifest.read_text())
    raw["split"] = "heldout"
    manifest.write_text(json.dumps(raw))
    monkeypatch.setenv("INCIDENTIQ_BENCHMARK_DIR", str(d))


class World:
    pass


@pytest.fixture
def world(client, use_provider, evidence_ids):
    """Real runs and evaluations (current code), each copied into a historical-shape evaluation row, plus a proposal and two benchmarks."""
    w = World()

    def run_and_evaluate(incident, provider):
        use_provider(provider)
        run_id = client.post(f"/api/incidents/{incident}/investigations").json()["id"]
        ev = client.post(f"/api/investigations/{run_id}/evaluations").json()
        return run_id, ev["id"]
    h, i, s = evidence_ids("ctrl_healthy"), evidence_ids("ctrl_insufficient"), evidence_ids("sample_checkout")
    w.run_fail_h, ev_fail_h = run_and_evaluate("ctrl_healthy", _claim(h))
    w.run_pass_h, ev_pass_h = run_and_evaluate("ctrl_healthy", _abstain())
    w.run_fail_i, ev_fail_i = run_and_evaluate("ctrl_insufficient", _claim(i))
    w.run_ok, ev_ok = run_and_evaluate("sample_checkout", ScriptedProvider(good_script(s)))
    w.current = {"fail_h": ev_fail_h, "pass_h": ev_pass_h, "fail_i": ev_fail_i, "ok": ev_ok}
    w.eval = {"fail_h": H.insert_historical_evaluation(ev_fail_h, "healthy"), "pass_h": H.insert_historical_evaluation(ev_pass_h, "healthy"),
              "fail_i": H.insert_historical_evaluation(ev_fail_i, "insufficient_evidence"), "ok": H.insert_historical_evaluation(ev_ok, "root_cause")}
    w.proposal = H.insert_historical_proposal(w.eval["fail_h"])
    w.base = H.insert_benchmark("v1", "2026-11-28T10:00:00+00:00", [("ctrl_healthy", w.run_pass_h, w.eval["pass_h"]), ("sample_checkout", w.run_ok, w.eval["ok"])])
    w.cand = H.insert_benchmark("v2", "2026-11-28T11:00:00+00:00", [("ctrl_healthy", w.run_fail_h, w.eval["fail_h"]), ("sample_checkout", w.run_ok, w.eval["ok"])])
    w.rows_before = H.snapshot_rows()
    return w


def _stored(evaluation_id: str) -> dict:
    with connect() as conn:
        return dict(conn.execute("SELECT * FROM evaluations WHERE id=?", (evaluation_id,)).fetchone())


def _mcp_tools():
    """The functions MCP registers, called directly (the same code runs over stdio). Falls back to the functions MCP wraps if `mcp` is absent."""
    try:
        from mcp_server import server
    except ImportError:
        server = None
    if server is not None:
        return {"get_evaluation": server.get_evaluation, "list_regression_failures": server.list_regression_failures, "get_proposal": server.get_proposal,
                "compare_benchmarks": server.compare_benchmarks, "list_proposals": server.list_proposals, "get_incident": server.get_incident_tool}
    return {"get_evaluation": lambda eid: json.dumps(evaluation_service.get_evaluation(eid, include_ground_truth=False)),
            "list_regression_failures": lambda limit=30: json.dumps(benchmark.regressions(limit)),
            "get_proposal": lambda pid: json.dumps({"proposal": proposals.get(pid), "kiro_task_markdown": proposals.kiro_task(pid)}),
            "compare_benchmarks": lambda a="", b="": json.dumps(benchmark.comparison(a, b)),
            "list_proposals": lambda status="": json.dumps(proposals.list_proposals(status or None)), "get_incident": lambda iid: "{}"}


# ---- the fixture really has the historical shape ----
def test_fixture_rows_have_the_historical_stored_text(world):
    fail = _stored(world.eval["fail_h"])
    text = fail["metrics_json"] + fail["failures_json"]
    assert "Run claimed a root cause where the label expects 'healthy'." in text and "Label expects 'healthy'; see insufficient_evidence_handling." in text
    assert '"expected": "healthy"' in text and "claimed" in text and H.OLD_INSUFFICIENT_CRITERIA in text
    assert "Label does not expect an absent root cause." in _stored(world.eval["ok"])["metrics_json"]
    assert "Label expects 'healthy'" in _stored(world.eval["pass_h"])["metrics_json"] and '"expected": "healthy"' in _stored(world.eval["pass_h"])["metrics_json"]
    assert "expects 'insufficient_evidence'" in _stored(world.eval["fail_i"])["metrics_json"]
    assert "labeled case expects none" in json.dumps(proposals_row(world.proposal))


def proposals_row(pid: str) -> dict:
    with connect() as conn:
        return dict(conn.execute("SELECT * FROM improvement_proposals WHERE id=?", (pid,)).fetchone())


# ---- (a) MCP tools ----
def test_mcp_get_evaluation_serves_no_outcome_text_for_historical_rows(world):
    tools = _mcp_tools()
    for key in ("fail_h", "pass_h", "fail_i", "ok"):
        served = json.loads(tools["get_evaluation"](world.eval[key]))
        assert find_leaks({k: served[k] for k in ("metrics", "failures", "score")}) == [], key
        assert "ground_truth" not in served


def test_mcp_list_regression_failures_and_get_incident_serve_no_outcome_text(world):
    tools = _mcp_tools()
    regressions = json.loads(tools["list_regression_failures"]())
    assert find_leaks(regressions) == []
    assert {f["evaluation_id"] for f in regressions["evaluation_failures"]} >= {world.eval["fail_h"], world.eval["fail_i"]}
    assert find_leaks(json.loads(tools["get_incident"]("ctrl_healthy"))["runs"]) == []


def test_mcp_compare_benchmarks_serves_no_outcome_text(world):
    tools = _mcp_tools()
    for a, b in ((world.base, world.cand), (world.cand, world.base)):
        compared = json.loads(tools["compare_benchmarks"](a, b))
        assert find_leaks(compared) == [], compared
    regressed = json.loads(tools["compare_benchmarks"](world.base, world.cand))
    row = next(r for r in regressed["cases"] if r["incident_id"] == "ctrl_healthy")
    assert row["outcome"] == "regressed" and any("INSUFFICIENT_EVIDENCE" in r for r in row["reasons"])  # dev case: the code stays visible


def test_mcp_get_proposal_and_list_proposals_serve_no_outcome_text(world):
    tools = _mcp_tools()
    got = json.loads(tools["get_proposal"](world.proposal))
    assert find_leaks(got["proposal"]["body"]) == [] and find_leaks(got["kiro_task_markdown"]) == [], got
    assert "INSUFFICIENT_EVIDENCE" in got["proposal"]["failure_codes"]
    assert find_leaks(json.loads(tools["list_proposals"]())) == []


def test_mcp_over_stdio_serves_no_outcome_text_for_historical_rows(world):
    from tests.test_mcp_server import _session_calls
    _, (evaluation, compared, proposal) = anyio.run(_session_calls, os.environ["INCIDENTIQ_DB_PATH"], [
        ("get_evaluation", {"evaluation_id": world.eval["fail_h"]}), ("compare_benchmarks", {"baseline_benchmark_id": world.base, "candidate_benchmark_id": world.cand}),
        ("get_proposal", {"proposal_id": world.proposal})])
    assert find_leaks({k: evaluation[k] for k in ("metrics", "failures", "score")}) == [] and find_leaks(compared) == [] and find_leaks(proposal) == []


# ---- (b) read API ----
def test_read_api_evaluation_endpoints_serve_no_outcome_text(world, client):
    listed = client.get(f"/api/investigations/{world.run_fail_h}/evaluations").json()["items"]  # ground truth is never included here
    assert {e["id"] for e in listed} >= {world.eval["fail_h"]}
    assert find_leaks([{k: e[k] for k in ("metrics", "failures", "score")} for e in listed]) == []
    assert find_leaks(client.get(f"/api/benchmarks/compare?baseline={world.base}&candidate={world.cand}").json()) == []
    assert find_leaks(client.get("/api/regressions").json()) == []
    assert find_leaks(client.get(f"/api/proposals/{world.proposal}").json()) == []
    assert find_leaks(client.get("/api/proposals").json()) == []
    assert find_leaks(client.get(f"/api/proposals/{world.proposal}/kiro-task").text) == []


def test_heldout_public_get_evaluation_serves_no_outcome_text(heldout_ctrl_healthy, world, client, monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_PUBLIC_DEMO", "on")
    r = client.get(f"/api/evaluations/{world.eval['fail_h']}")
    assert r.status_code == 200 and "ground_truth" not in r.json()
    assert find_leaks({k: r.json()[k] for k in ("metrics", "failures", "score")}) == []


# ---- (c) proposals built from a historical row ----
def test_proposal_built_from_a_historical_evaluation_names_no_outcome(world, client):
    p = client.post(f"/api/evaluations/{world.eval['fail_i']}/proposals")
    assert p.status_code == 201, p.text
    p = p.json()
    assert "INSUFFICIENT_EVIDENCE" in p["failure_codes"]
    assert find_leaks(p["body"]) == [] and find_leaks(client.get(f"/api/proposals/{p['id']}/kiro-task").text) == []


# ---- evaluation stays useful; the evaluator/owner path and stored rows are untouched ----
def test_codes_cap_scores_statuses_and_hashes_stay_visible_for_dev_cases(world):
    for key in ("fail_h", "pass_h", "fail_i", "ok"):
        stored = _stored(world.eval[key])
        served = evaluation_service.get_evaluation(world.eval[key], include_ground_truth=False)
        stored_metrics, stored_failures = json.loads(stored["metrics_json"]), json.loads(stored["failures_json"])
        assert [f["code"] for f in served["failures"]] == [f["code"] for f in stored_failures]
        assert [(m["id"], m["status"], m["value"]) for m in served["metrics"]] == [(m["id"], m["status"], m["value"]) for m in stored_metrics["metrics"]]
        assert served["score"]["scored_metrics"] == stored_metrics["score"]["scored_metrics"]
        assert served["overall_score"] == stored["overall_score"] and served["score_cap_applied"] == bool(stored["score_cap_applied"])
        for column in ("run_content_hash", "scoring_config_hash", "label_hash", "evaluator_version"):
            assert served[column] == stored[column]
    capped = evaluation_service.get_evaluation(world.eval["fail_h"], include_ground_truth=False)
    assert capped["score_cap_applied"] is True and capped["overall_score"] == 40.0 and "INSUFFICIENT_EVIDENCE" in {f["code"] for f in capped["failures"]}
    statuses = {m["id"]: m["status"] for m in capped["metrics"]}
    assert statuses["insufficient_evidence_handling"] == "fail" and statuses["root_cause_accuracy"] == "not_applicable"


def test_ground_truth_path_returns_the_stored_text_unchanged(world):
    for key in ("fail_h", "pass_h", "ok"):
        stored = _stored(world.eval[key])
        served = evaluation_service.get_evaluation(world.eval[key], include_ground_truth=True)
        assert "ground_truth" in served
        assert json.dumps({"metrics": served["metrics"], "score": served["score"]}, sort_keys=True) == stored["metrics_json"]
        assert json.dumps(served["failures"], sort_keys=True) == stored["failures_json"]
    assert "expects 'healthy'" in json.dumps(evaluation_service.get_evaluation(world.eval["fail_h"], include_ground_truth=True)["metrics"])


def test_serving_every_path_never_changes_a_stored_row(world, client):
    tools = _mcp_tools()
    for key in ("fail_h", "pass_h", "fail_i", "ok"):
        tools["get_evaluation"](world.eval[key])
        evaluation_service.get_evaluation(world.eval[key], include_ground_truth=True)
    tools["list_regression_failures"](), tools["get_proposal"](world.proposal), tools["compare_benchmarks"](world.base, world.cand)
    client.get(f"/api/benchmarks/compare?baseline={world.base}&candidate={world.cand}")
    client.get(f"/api/proposals/{world.proposal}/kiro-task")
    client.get("/api/regressions")
    assert H.snapshot_rows() == world.rows_before


# ---- residual 4: static metric criteria text ----
def test_served_metric_criteria_are_outcome_neutral_for_old_and_new_rows(world):
    for evaluation_id in (*world.eval.values(), *world.current.values()):
        served = evaluation_service.get_evaluation(evaluation_id, include_ground_truth=False)
        assert find_leaks([m["criteria"] for m in served["metrics"]]) == [], evaluation_id


def test_new_evaluator_output_criteria_are_outcome_neutral():
    from tests.leak_phrases import raw_evaluation
    assert find_leaks([m["criteria"] for m in raw_evaluation("healthy", "diagnosed_match")["metrics"]]) == []


# ---- residual 2: held-out withholding in comparison output (MCP and public API only) ----
def _heldout_case(compared: dict) -> dict:
    return next(r for r in compared["cases"] if r["incident_id"] == "ctrl_healthy")


def _no_outcome_specific(row: dict) -> None:
    text = json.dumps(row)
    assert "INSUFFICIENT_EVIDENCE" not in text and "WRONG_ROOT_CAUSE" not in text and "root-cause accuracy" not in text, row
    for side in (row["baseline"], row["candidate"]):
        assert side["root_cause_accuracy"] in (None, "withheld") and side.get("insufficient_evidence_handling") in (None, "withheld"), side
        assert not ({"INSUFFICIENT_EVIDENCE", "WRONG_ROOT_CAUSE", "MISSED_CRITICAL_EVIDENCE"} & set(side["failures"])), side


def test_heldout_comparison_is_withheld_on_mcp_and_public_api_only(heldout_ctrl_healthy, world, client):
    tools = _mcp_tools()
    served_mcp = json.loads(tools["compare_benchmarks"](world.base, world.cand))
    served_api = client.get(f"/api/benchmarks/compare?baseline={world.base}&candidate={world.cand}").json()
    for served in (served_mcp, served_api):
        _no_outcome_specific(_heldout_case(served))
        assert served["summary"] == {"improved": 0, "regressed": 1, "unchanged": 1, "incomparable": 0}  # counts and outcomes stay
        dev = next(r for r in served["cases"] if r["incident_id"] == "sample_checkout")
        assert dev["baseline"]["root_cause_accuracy"] == "pass"  # dev cases are untouched
    # the internal comparison (promotion guard, phase1 report) keeps the stored values
    internal = benchmark.comparison(world.base, world.cand, withhold_heldout_outcomes=False)
    assert any("INSUFFICIENT_EVIDENCE" in r for r in _heldout_case(internal)["reasons"])
    assert _heldout_case(internal)["candidate"]["insufficient_evidence_handling"] == "fail"
    verdict = phase1.guard_verdict(world.base, world.cand)
    assert verdict["comparison_available"] and any("regress" in r.lower() for r in verdict["reasons"]), verdict


def test_heldout_latest_regression_block_is_withheld(heldout_ctrl_healthy, world, client):
    for latest in (json.loads(_mcp_tools()["list_regression_failures"]())["latest_benchmark_regressions"], client.get("/api/regressions").json()["latest_benchmark_regressions"]):
        assert latest is not None and latest["summary"]["regressed"] == 1
        assert "INSUFFICIENT_EVIDENCE" not in json.dumps(latest) and "root-cause accuracy" not in json.dumps(latest), latest


# ---- residual 5: proposals from held-out evaluations ----
def test_proposal_from_a_heldout_evaluation_says_it_is_not_available(heldout_ctrl_healthy, world, client):
    r = client.post(f"/api/evaluations/{world.eval['fail_h']}/proposals")
    assert r.status_code == 422, r.text
    assert H.snapshot_rows() == world.rows_before  # nothing was stored
    message = r.json()["detail"].lower()
    assert "held-out" in message and "not available" in message and "no failures" not in message, message
