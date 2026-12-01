"""M4: versions, proposals, benchmarks, comparison, promotion guard, rollback.

The provider here is a TEST DOUBLE that answers depending on which agent prompt it receives, so the comparison and
guard logic can be checked against known inputs. It says nothing about how a real model reacts to a prompt change.
"""
import json
import shutil
from pathlib import Path
import pytest
from app.api_investigations import provider_source
from app.evaluation.scoring import EVALUATOR_VERSION
from app.improvement import compare as cmp
from app.improvement import proposals
from app.improvement.versions import check_promotion
from app.investigator.provider import ModelResponse, ToolCallRequest
from app.main import app
from app.store import connect

REPO = Path(__file__).resolve().parents[2]
V2_MARK = "TEST-ONLY v2 prompt marker"


class PromptAwareDouble:
    """Test double: with the v1 prompt it always claims a pool root cause; with the v2 prompt it answers
    insufficient_evidence on gateway/reports incidents. Ids are taken from the tool results it receives."""
    name, model_id = "scripted", "prompt-aware-double"

    def __init__(self):
        self.calls = 0

    def complete(self, messages, tools, *, temperature, max_tokens, timeout):
        self.calls += 1
        if not any(m["role"] == "tool" for m in messages):
            return ModelResponse(tool_call=ToolCallRequest("c1", "search_evidence", {}))
        rows = json.loads([m for m in messages if m["role"] == "tool"][-1]["content"])["untrusted_evidence_data"]["rows"]
        ids = {r["source"].split(":")[1]: r["id"] for r in rows}
        task = messages[1]["content"]
        v2 = V2_MARK in messages[0]["content"]
        if v2 and ("Gateway" in task or "reports-api" in task):
            return ModelResponse(content=json.dumps({"status": "insufficient_evidence", "summary": "not enough", "confidence": 0.3}))
        if "Checkout" in task:
            return ModelResponse(content=json.dumps({"status": "diagnosed", "root_cause": "payment-api connection pool exhaustion", "root_cause_evidence_ids": [ids["2"], ids["3"]]}))
        if "Stale stock" in task:
            return ModelResponse(content=json.dumps({"status": "diagnosed", "root_cause": "expired TLS certificate in inventory-api supplier feed", "root_cause_evidence_ids": [ids["3"]]}))
        return ModelResponse(content=json.dumps({"status": "diagnosed", "root_cause": "gateway connection pool exhaustion", "root_cause_evidence_ids": [next(iter(ids.values()))]}))


@pytest.fixture
def agent_dir(tmp_path, monkeypatch):
    d = tmp_path / "agent_config"
    d.mkdir()
    for f in ("investigator.v1.json", "investigator.v1.system.md"):
        shutil.copy(REPO / "backend" / "agent_config" / f, d / f)
    cfg = json.loads((d / "investigator.v1.json").read_text())
    cfg.update(version="v2", system_prompt_file="investigator.v2.system.md")
    (d / "investigator.v2.json").write_text(json.dumps(cfg))
    (d / "investigator.v2.system.md").write_text((d / "investigator.v1.system.md").read_text() + f"\n{V2_MARK}\n")
    (d / "investigator.v9.json").write_text("{not json")
    monkeypatch.setenv("INCIDENTIQ_AGENT_CONFIG_DIR", str(d))
    return d


@pytest.fixture
def double(client):
    from tests.fakes import FakeSource
    p = PromptAwareDouble()
    app.dependency_overrides[provider_source] = lambda: FakeSource(p)
    return p


def bench(client, version):
    r = client.post("/api/benchmarks", json={"agent_version": version})
    assert r.status_code == 202, r.text
    bm = client.get(f"/api/benchmarks/{r.json()['id']}").json()
    assert bm["status"] == "completed", bm
    return bm


# ---------- versions ----------
def test_versions_are_discovered_with_hashes_and_broken_files_reported(client, agent_dir):
    data = client.get("/api/agent-versions").json()
    by = {v["version"]: v for v in data["items"]}
    assert data["active_version"] == "v1" and set(by) == {"v1", "v2", "v9"}
    assert by["v1"]["valid"] and by["v2"]["valid"] and by["v1"]["config_hash"] != by["v2"]["config_hash"] and by["v1"]["prompt_hash"] != by["v2"]["prompt_hash"]
    assert by["v9"]["valid"] is False and "JSONDecodeError" in by["v9"]["error"]


def test_new_investigations_use_the_persisted_active_version(client, agent_dir, double):
    from app.improvement import versions
    with connect() as conn:
        versions._set_active(conn, "v2")
    run_id = client.post("/api/incidents/ctrl_healthy/investigations").json()["id"]
    run = client.get(f"/api/investigations/{run_id}").json()
    assert run["agent_config_version"] == "v2" and run["answer"]["status"] == "insufficient_evidence"


# ---------- proposals ----------
def _failing_evaluation(client, double):
    run_id = client.post("/api/incidents/ctrl_healthy/investigations").json()["id"]
    return client.post(f"/api/investigations/{run_id}/evaluations").json()


def test_proposal_from_failures_has_evidence_hypothesis_targets_and_no_label_text(client, agent_dir, double):
    ev = _failing_evaluation(client, double)
    assert {f["code"] for f in ev["failures"]} >= {"INSUFFICIENT_EVIDENCE"}
    r = client.post(f"/api/evaluations/{ev['id']}/proposals")
    assert r.status_code == 201
    p = r.json()
    b = p["body"]
    assert p["status"] == "pending" and p["source_agent_version"] == "v1" and p["generator_version"] == proposals.GENERATOR_VERSION
    assert b["kind"] == "templated suggestion" and b["suspected_reason"]["label"] == "Hypothesis. Not verified."
    assert b["suggested_version"] == "v10"  # next after the highest existing version number (v9)
    assert b["target_files"] == ["backend/agent_config/investigator.v10.json", "backend/agent_config/investigator.v10.system.md"]
    assert set(b["regression_cases"]) == {"sample_checkout", "ctrl_insufficient", "ctrl_misleading", "ctrl_healthy"}
    assert b["evidence"]["evidence_ids"]  # from the evaluation failure references
    task = client.get(f"/api/proposals/{p['id']}/kiro-task").text
    assert "## Acceptance criteria" in task and "Promote only if no case regressed" in task and "do not edit `.kiro/steering/`" in task
    blob = json.dumps(p) + task
    assert not proposals.contains_label_text(blob)
    for word in ("ground_truth", "expected_outcome", "mechanism_groups", "label expects"):
        assert word not in blob


def test_proposal_requires_failures_and_existing_evaluation(client, agent_dir, double):
    run_id = client.post("/api/incidents/sample_checkout/investigations").json()["id"]
    ok = client.post(f"/api/investigations/{run_id}/evaluations").json()
    assert ok["failures"] == []
    assert client.post(f"/api/evaluations/{ok['id']}/proposals").status_code == 422
    assert client.post("/api/evaluations/eval_missing/proposals").status_code == 404


def test_proposal_lifecycle(client, agent_dir, double):
    pid = client.post(f"/api/evaluations/{_failing_evaluation(client, double)['id']}/proposals").json()["id"]
    url = f"/api/proposals/{pid}/status"
    assert client.post(url, json={"status": "applied", "applied_version": "v1"}).status_code == 422  # same as source
    assert client.post(url, json={"status": "applied", "applied_version": "v9"}).status_code == 422  # not loadable
    assert client.post(url, json={"status": "applied", "applied_version": "v404"}).status_code == 422
    assert client.post(url, json={"status": "rolled_back", "reason": "x"}).status_code == 409
    r = client.post(url, json={"status": "applied", "applied_version": "v2"})
    assert r.status_code == 200 and r.json()["status"] == "applied" and r.json()["applied_version"] == "v2"
    assert client.post(url, json={"status": "rejected", "reason": "x"}).status_code == 409
    assert client.post(url, json={"status": "rolled_back"}).status_code == 422  # reason required
    assert [h["kind"] for h in client.get(f"/api/proposals/{pid}").json()["history"]] == ["created", "applied"]
    assert client.get("/api/proposals?status=applied").json()["items"][0]["id"] == pid
    pid2 = client.post(f"/api/evaluations/{_failing_evaluation(client, double)['id']}/proposals").json()["id"]
    assert client.post(f"/api/proposals/{pid2}/status", json={"status": "rejected"}).status_code == 422
    assert client.post(f"/api/proposals/{pid2}/status", json={"status": "rejected", "reason": "not applicable"}).json()["status"] == "rejected"
    with pytest.raises(Exception):
        with connect() as c:
            c.execute("UPDATE proposal_events SET kind='x'")


# ---------- benchmarks and comparison ----------
def test_benchmark_runs_every_labeled_case_and_compare_detects_improvement(client, agent_dir, double):
    b1 = bench(client, "v1")
    assert b1["agent_version"] == "v1" and len(b1["cases"]) == 4 and all(c["status"] == "done" and c["evaluation_id"] for c in b1["cases"])
    b2 = bench(client, "v2")
    c = client.get(f"/api/benchmarks/compare?baseline={b1['id']}&candidate={b2['id']}").json()
    outcomes = {r["incident_id"]: r["outcome"] for r in c["cases"]}
    assert outcomes == {"ctrl_healthy": "improved", "ctrl_insufficient": "improved", "ctrl_misleading": "unchanged", "sample_checkout": "unchanged"}
    assert c["summary"] == {"improved": 2, "regressed": 0, "unchanged": 2, "incomparable": 0}
    healthy = next(r for r in c["cases"] if r["incident_id"] == "ctrl_healthy")
    assert "INSUFFICIENT_EVIDENCE" in " ".join(healthy["reasons"])
    # every case result points at a real stored run and evaluation
    for r in c["cases"]:
        for side in ("baseline", "candidate"):
            assert client.get(f"/api/evaluations/{r[side]['evaluation_id']}").status_code == 200
            assert client.get(f"/api/investigations/{r[side]['run_id']}").json()["agent_config_version"] == ("v1" if side == "baseline" else "v2")


def test_benchmark_errors(client, agent_dir, double):
    assert client.post("/api/benchmarks", json={"agent_version": "v404"}).status_code == 404
    assert client.post("/api/benchmarks", json={"agent_version": "v9"}).status_code == 422
    assert client.get("/api/benchmarks/bench_missing").status_code == 404
    app.dependency_overrides.clear()
    assert client.post("/api/benchmarks", json={"agent_version": "v1"}).status_code == 503  # no provider: nothing fabricated
    assert client.get("/api/benchmarks").json()["items"] == []


def test_benchmark_skips_case_with_active_run(client, agent_dir, double):
    from app import runs_store as rs
    rs.create_run("ctrl_misleading", agent_config_version="v1", agent_config_hash="h", provider="s", model_id="m", temperature=0, limits={}, prompt_hash="p")
    b = bench(client, "v1")
    case = next(c for c in b["cases"] if c["incident_id"] == "ctrl_misleading")
    assert case["status"] == "skipped" and "already active" in case["error"]


def test_compare_classification_rules():
    def cv(score, acc="pass", failures=()):
        return {"incident_id": "i", "evaluation_id": "e", "run_id": "r", "status": "done", "score": score, "root_cause_accuracy": acc, "failures": list(failures),
                "verification": "verified", "evaluator_version": "1", "scoring_config_hash": "h"}
    assert cmp.classify(cv(100), cv(40, "fail", ["WRONG_ROOT_CAUSE"]))[0] == "regressed"
    assert cmp.classify(cv(90), cv(85))[0] == "regressed"  # 5-point drop
    assert cmp.classify(cv(90), cv(86))[0] == "unchanged"
    assert cmp.classify(cv(90, failures=["TOOL_CALL_LOOP"]), cv(90))[0] == "unchanged"  # non-critical change only
    assert cmp.classify(cv(40, "fail", ["WRONG_ROOT_CAUSE"]), cv(100))[0] == "improved"
    assert cmp.classify(cv(None, "not_applicable"), cv(70))[0] == "improved"
    assert cmp.classify(None, cv(70))[0] == "incomparable"
    out = cmp.compare({"id": "a", "agent_version": "v1", "status": "completed", "model_id": "protocol-stub", "cases": [cv(1)]},
                      {"id": "b", "agent_version": "v2", "status": "completed", "model_id": "gpt-x", "cases": [{**cv(1), "evaluator_version": "2"}]})
    assert len(out["warnings"]) == 3  # evaluator differs, models differ, stub used


# ---------- promotion guard and rollback ----------
def test_guard_pure_rules():
    done = lambda v: {"id": v, "agent_version": v, "status": "completed"}  # noqa: E731
    summary = lambda imp, reg: {"summary": {"improved": imp, "regressed": reg, "unchanged": 0, "incomparable": 0}}  # noqa: E731
    assert check_promotion("v1", "v1", None, None, None, None) == ["already_active"]
    assert check_promotion("v1", "v2", None, None, None, None) == ["baseline_missing", "candidate_missing"]
    assert check_promotion("v1", "v2", done("v3"), done("v2"), summary(1, 0), None) == ["baseline_version_mismatch"]
    assert check_promotion("v1", "v2", done("v1"), {**done("v2"), "status": "running"}, None, None) == ["not_completed"]
    assert check_promotion("v1", "v2", done("v1"), done("v2"), summary(3, 1), None) == ["regressions:1"]
    assert check_promotion("v1", "v2", done("v1"), done("v2"), summary(0, 0), None) == ["no_improvement_needs_reason"]
    assert check_promotion("v1", "v2", done("v1"), done("v2"), summary(0, 0), "simpler prompt, equal results") == []
    assert check_promotion("v1", "v2", done("v1"), done("v2"), summary(2, 0), None) == []


def test_activation_guard_end_to_end_and_rollback(client, agent_dir, double):
    b1, b2 = bench(client, "v1"), bench(client, "v2")
    # blocked: no benchmarks given
    r = client.post("/api/agent-versions/v2/activate", json={})
    assert r.status_code == 409 and r.json()["detail"]["reasons"] == ["baseline_missing", "candidate_missing"]
    # blocked: swapped benchmarks (baseline is not for the active version, candidate not for v2)
    r = client.post("/api/agent-versions/v2/activate", json={"baseline_benchmark_id": b2["id"], "candidate_benchmark_id": b1["id"]})
    assert r.status_code == 409 and set(r.json()["detail"]["reasons"]) >= {"baseline_version_mismatch", "candidate_version_mismatch"}
    # allowed: improvement and no regression
    r = client.post("/api/agent-versions/v2/activate", json={"baseline_benchmark_id": b1["id"], "candidate_benchmark_id": b2["id"]})
    assert r.status_code == 200 and r.json() == {"active_version": "v2", "forced": False, "without_improvement": False}
    assert client.get("/api/agent-versions").json()["active_version"] == "v2"
    assert client.post("/api/agent-versions/v2/activate", json={}).status_code == 409  # already active
    # roll back: v1 becomes active again, applied proposals for v2 become rolled_back
    ev = _failing_evaluation_for_version(client)
    prop = client.post(f"/api/evaluations/{ev}/proposals").json()["id"]
    client.post(f"/api/proposals/{prop}/status", json={"status": "applied", "applied_version": "v2"})
    rb = client.post("/api/agent-versions/rollback", json={"reason": "regression seen in production review"})
    assert rb.status_code == 200 and rb.json()["active_version"] == "v1" and prop in rb.json()["proposals_rolled_back"]
    assert client.get(f"/api/proposals/{prop}").json()["status"] == "rolled_back"
    kinds = [h["kind"] for h in client.get("/api/agent-versions").json()["history"]]
    assert kinds[:2] == ["rolled_back", "activated"] and kinds.count("promotion_blocked") == 2
    assert client.post("/api/agent-versions/rollback", json={}).status_code == 409  # nothing earlier than v1
    with pytest.raises(Exception):
        with connect() as c:
            c.execute("DELETE FROM agent_version_events")


def _failing_evaluation_for_version(client):
    """A failing evaluation whose run used v1 (needed so the proposal may be applied as v2)."""
    from app.improvement import versions
    with connect() as conn:
        versions._set_active(conn, "v1")
    run_id = client.post("/api/incidents/ctrl_healthy/investigations").json()["id"]
    ev = client.post(f"/api/investigations/{run_id}/evaluations").json()["id"]
    with connect() as conn:
        versions._set_active(conn, "v2")
    return ev


def test_blocked_on_regression_and_forced_override(client, agent_dir, double):
    b2 = bench(client, "v2")
    from app.improvement import versions
    with connect() as conn:
        versions._set_active(conn, "v2")
    b1 = bench(client, "v1")  # v1 is worse than v2: promoting v1 over active v2 is a regression
    r = client.post("/api/agent-versions/v1/activate", json={"baseline_benchmark_id": b2["id"], "candidate_benchmark_id": b1["id"]})
    assert r.status_code == 409 and r.json()["detail"]["reasons"] == ["regressions:2"]
    assert client.post("/api/agent-versions/v1/activate", json={"baseline_benchmark_id": b2["id"], "candidate_benchmark_id": b1["id"], "force": True}).status_code == 422
    r = client.post("/api/agent-versions/v1/activate", json={"baseline_benchmark_id": b2["id"], "candidate_benchmark_id": b1["id"], "force": True, "reason": "test override"})
    assert r.status_code == 200 and r.json()["forced"] is True
    assert client.get("/api/agent-versions").json()["history"][0]["kind"] == "forced"


def test_regressions_endpoint(client, agent_dir, double):
    b2 = bench(client, "v2")
    b1 = bench(client, "v1")
    data = client.get("/api/regressions").json()
    assert any("INSUFFICIENT_EVIDENCE" in f["critical_failures"] for f in data["evaluation_failures"])
    latest = data["latest_benchmark_regressions"]
    assert latest["baseline"]["id"] == b2["id"] and latest["candidate"]["id"] == b1["id"] and len(latest["regressed"]) == 2


def test_rollback_chain_never_undoes_a_rollback(client, agent_dir, monkeypatch):
    import shutil as sh
    d = agent_dir
    cfg = json.loads((d / "investigator.v2.json").read_text())
    cfg.update(version="v3", system_prompt_file="investigator.v3.system.md")
    (d / "investigator.v3.json").write_text(json.dumps(cfg))
    sh.copy(d / "investigator.v2.system.md", d / "investigator.v3.system.md")
    from app.improvement import versions
    versions.activate("v2", None, None, None, "t", force=True)
    versions.activate("v3", None, None, None, "t", force=True)
    assert versions.rollback("r")["active_version"] == "v2"
    assert versions.rollback("r")["active_version"] == "v1"
    with pytest.raises(versions.VersionError):
        versions.rollback("r")


def test_only_one_benchmark_runs_at_a_time_and_stale_ones_fail_on_restart(client, agent_dir, double):
    from app.improvement import benchmark as bm_mod
    first = bm_mod.create("v1", double)  # created but not executed: still running
    r = client.post("/api/benchmarks", json={"agent_version": "v2"})
    assert r.status_code == 409 and "still running" in r.json()["detail"]
    assert bm_mod.recover_interrupted() == 1
    stale = client.get(f"/api/benchmarks/{first['id']}").json()
    assert stale["status"] == "failed" and stale["error"] == "interrupted_by_restart"
    assert client.post("/api/benchmarks", json={"agent_version": "v2"}).status_code == 202


# ---------- guard hardening after the reliability-reviewer review ----------
def _bm(bid, version, model="gpt-real", cases=("a", "b")):
    return {"id": bid, "agent_version": version, "status": "completed", "model_id": model, "cases": [{"incident_id": c} for c in cases]}


def _cmp(improved=1, regressed=0, incomparable=0, consistent=True):
    return {"summary": {"improved": improved, "regressed": regressed, "unchanged": 0, "incomparable": incomparable}, "consistent_scoring": consistent}


@pytest.mark.parametrize("base,cand,comparison,expected", [
    (_bm("b1", "v1", "protocol-stub"), _bm("b2", "v2", "protocol-stub"), _cmp(), ["stub_benchmark"]),
    (_bm("b1", "v1", "gpt-a"), _bm("b2", "v2", "gpt-b"), _cmp(), ["model_mismatch"]),
    (_bm("b1", "v1"), _bm("b2", "v2", cases=("a",)), _cmp(), ["case_set_mismatch"]),
    (_bm("b1", "v1"), _bm("b2", "v2"), _cmp(consistent=False), ["scoring_mismatch"]),
    (_bm("b1", "v1"), _bm("b2", "v2"), _cmp(improved=2, incomparable=1), ["incomparable:1"]),
    (_bm("b1", "v1"), _bm("b2", "v2"), _cmp(improved=2, regressed=1, incomparable=1), ["regressions:1", "incomparable:1"]),
    (_bm("b1", "v1"), _bm("b2", "v2"), None, ["comparison_missing"]),
    (_bm("b1", "v1"), _bm("b2", "v2"), _cmp(), []),
])
def test_guard_requires_matching_real_model_evidence(base, cand, comparison, expected):
    assert check_promotion("v1", "v2", base, cand, comparison, None) == expected


def test_stub_benchmarks_block_promotion_end_to_end(client, agent_dir, double):
    double.model_id = "protocol-stub"
    b1, b2 = bench(client, "v1"), bench(client, "v2")
    r = client.post("/api/agent-versions/v2/activate", json={"baseline_benchmark_id": b1["id"], "candidate_benchmark_id": b2["id"], "reason": "looks better"})
    assert r.status_code == 409 and r.json()["detail"]["reasons"] == ["stub_benchmark"]  # a reason cannot replace real evidence
    assert client.get("/api/agent-versions").json()["active_version"] == "v1"


def test_reason_only_activation_is_recorded_as_without_improvement(client, agent_dir, double):
    from app.improvement import versions
    b1 = bench(client, "v1")
    (agent_dir / "investigator.v2.system.md").write_text((agent_dir / "investigator.v1.system.md").read_text() + "\nsame behavior\n")
    b2 = bench(client, "v2")
    c = client.get(f"/api/benchmarks/compare?baseline={b1['id']}&candidate={b2['id']}").json()
    assert c["summary"]["improved"] == 0 and c["summary"]["regressed"] == 0
    r = client.post("/api/agent-versions/v2/activate", json={"baseline_benchmark_id": b1["id"], "candidate_benchmark_id": b2["id"], "reason": "smaller prompt, equal results"})
    assert r.status_code == 200 and r.json() == {"active_version": "v2", "forced": False, "without_improvement": True}
    assert versions.history()[0]["kind"] == "activated_without_improvement"
    assert versions.rollback("undo")["active_version"] == "v1"  # rollback follows this kind too


def test_compare_flags_lost_scores_and_ignores_unlabeled_gains():
    def cv(score, acc="pass", verification="verified", failures=()):
        return {"incident_id": "i", "evaluation_id": "e", "run_id": "r", "status": "done", "score": score, "root_cause_accuracy": acc, "failures": list(failures),
                "verification": verification, "evaluator_version": "1", "scoring_config_hash": "h"}
    out, why = cmp.classify(cv(80), cv(None, "not_applicable"))
    assert out == "regressed" and "no score" in why[0]
    out, why = cmp.classify(cv(40, "unverified", "unverified"), cv(95, "unverified", "unverified"))
    assert out == "unchanged" and "no ground-truth label" in why[0]
    from app.evaluation.scoring import load_scoring_config
    assert cmp.CRITICAL == frozenset(load_scoring_config().critical_failures)
    assert cmp.compare({"id": "a", "agent_version": "v1", "status": "completed", "model_id": "m", "cases": [cv(1)]},
                       {"id": "b", "agent_version": "v2", "status": "completed", "model_id": "m", "cases": [{**cv(1), "scoring_config_hash": "other"}]})["consistent_scoring"] is False


# ---------- read-only Phase 1 report helper (spec submission-freeze-readiness, task 2.7) ----------
def _db_state() -> tuple[str, str]:
    """Every table's rows plus the database file hash: a read-only helper must leave both unchanged."""
    import hashlib
    from app.store import db_path
    with connect() as conn:
        tables = [r["name"] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
        rows = json.dumps({t: [dict(r) for r in conn.execute(f"SELECT * FROM {t}")] for t in tables}, default=str, sort_keys=True)
    return rows, hashlib.sha256(db_path().read_bytes()).hexdigest()


def _dir_state(d: Path) -> dict:
    import hashlib
    return {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(d.iterdir()) if p.is_file()}


@pytest.fixture
def no_version_writes(monkeypatch):
    """Fails the test if anything calls versions.activate or versions.rollback; records check_promotion calls."""
    from app.improvement import versions
    calls = []
    real_check = versions.check_promotion
    def forbidden(*a, **k):
        raise AssertionError("phase1 must never activate or roll back a version")
    def spy_check(*a, **k):
        calls.append(a)
        return real_check(*a, **k)
    monkeypatch.setattr(versions, "activate", forbidden)
    monkeypatch.setattr(versions, "rollback", forbidden)
    monkeypatch.setattr(versions, "check_promotion", spy_check)
    return calls


@pytest.mark.parametrize("summary,expected", [
    ({"improved": 1, "regressed": 0, "unchanged": 3, "incomparable": 0}, True),
    ({"improved": 4, "regressed": 0, "unchanged": 0, "incomparable": 0}, True),
    ({"improved": 0, "regressed": 0, "unchanged": 4, "incomparable": 0}, False),  # no change is not "better"
    ({"improved": 2, "regressed": 1, "unchanged": 1, "incomparable": 0}, False),
    ({"improved": 2, "regressed": 0, "unchanged": 1, "incomparable": 1}, False),
    ({"improved": 0, "regressed": 0, "unchanged": 0, "incomparable": 0}, False),
    ({}, False),
    (None, False),
])
def test_phase1_v2_better_truth_table(summary, expected):
    from app.improvement import phase1
    assert phase1.v2_better(summary) is expected


def test_phase1_module_never_references_activation_or_rollback():
    from app.improvement import phase1
    source = Path(phase1.__file__).read_text()
    for forbidden in ("versions.activate", "versions.rollback", "import activate", "import rollback", "agent_config/", "INSERT ", "UPDATE ", "DELETE "):
        assert forbidden not in source, forbidden


def test_phase1_guard_verdict_calls_check_promotion_only(client, agent_dir, double, no_version_writes):
    from app.improvement import phase1, versions
    b1, b2 = bench(client, "v1"), bench(client, "v2")
    before_db, before_dir, before_real = _db_state(), _dir_state(agent_dir), _dir_state(REPO / "backend" / "agent_config")
    verdict = phase1.guard_verdict(b1["id"], b2["id"])
    assert len(no_version_writes) == 1
    active, candidate, base, cand, comparison, reason = no_version_writes[0]
    assert (active, candidate, base["id"], cand["id"], reason) == ("v1", "v2", b1["id"], b2["id"], None)  # no reason supplied to pass the guard
    assert comparison["summary"] == {"improved": 2, "regressed": 0, "unchanged": 2, "incomparable": 0}
    assert verdict["reasons"] == [] and verdict["allowed"] is True and verdict["active_version"] == "v1"
    # allowed is reported, not acted on: nothing written, v1 still active, no version event, configs untouched
    assert _db_state() == before_db and versions.active_version() == "v1" and versions.history() == []
    assert _dir_state(agent_dir) == before_dir and _dir_state(REPO / "backend" / "agent_config") == before_real


def test_phase1_build_report_for_completed_pair(client, agent_dir, double, no_version_writes):
    from app.improvement import phase1
    b1, b2 = bench(client, "v1"), bench(client, "v2")
    before = _db_state()
    rep = phase1.build_report(b1["id"], b2["id"], {"baseline": 30, "candidate": 34})
    assert _db_state() == before
    assert rep["baseline"]["id"] == b1["id"] and rep["candidate"]["agent_version"] == "v2"
    assert len(rep["run_ids"]) == 8 and len(rep["evaluation_ids"]) == 8
    assert rep["evaluator_versions"] == [EVALUATOR_VERSION] and len(rep["scoring_config_hashes"]) == 1
    assert rep["model_ids"] == ["prompt-aware-double"] and rep["model_snapshot_names"]["equal"] is True
    assert {r["incident_id"]: r["outcome"] for r in rep["per_case_outcomes"]} == {
        "ctrl_healthy": "improved", "ctrl_insufficient": "improved", "ctrl_misleading": "unchanged", "sample_checkout": "unchanged"}
    assert rep["v2_better"] is True and rep["guard"]["reasons"] == [] and rep["incomplete_steps"] == []
    abst = {r["incident_id"]: r for r in rep["abstention_cases"]}
    assert abst["ctrl_insufficient"]["baseline"]["root_cause_claimed"] is True
    assert abst["ctrl_insufficient"]["candidate"]["answer_status"] == "insufficient_evidence"
    assert abst["ctrl_insufficient"]["candidate"]["root_cause_claimed"] is False
    assert "INSUFFICIENT_EVIDENCE" in abst["ctrl_healthy"]["baseline"]["critical_failures"]
    pres = {r["incident_id"]: r for r in rep["preserved_cases"]}
    assert all(p["candidate_kept_root_cause_pass"] is True and p["flag_regression"] is False for p in pres.values())
    assert rep["requests_used"]["baseline"] == 30 and rep["candidate"]["requests_used"] == 34
    assert rep["known_indirect_leaks"][0]["incident_ids"] == ["ctrl_insufficient", "ctrl_healthy"]
    assert "does not show generalization" in rep["suite_note"]
    assert rep["baseline"]["result_kind"] == "Stub_Run"  # the test double uses the scripted provider: mechanics only
    json.dumps(rep)  # the CLI prints it as JSON


def test_phase1_build_report_with_missing_and_failed_benchmarks(client, agent_dir, double, no_version_writes):
    from app.improvement import benchmark as bm_mod
    from app.improvement import phase1, versions
    rep = phase1.build_report("bench_missing_a", "bench_missing_b")
    assert rep["guard"]["reasons"] == ["baseline_missing", "candidate_missing"] and rep["guard"]["allowed"] is False
    assert rep["per_case_outcomes"] is None and rep["v2_better"] is False and rep["baseline"] is None
    assert "benchmark bench_missing_a not found" in " ".join(rep["incomplete_steps"]) and "comparison not recorded" in rep["incomplete_steps"]
    assert all(r["baseline"] is None and r["candidate"] is None for r in rep["abstention_cases"] + rep["preserved_cases"])
    failed = bm_mod.create("v1", double)  # never executed, then marked failed as after a restart
    assert bm_mod.recover_interrupted() == 1
    done = bench(client, "v2")
    before = _db_state()
    rep = phase1.build_report(failed["id"], done["id"])
    assert _db_state() == before
    assert rep["guard"]["reasons"] == ["not_completed"] and rep["guard"]["comparison_available"] is False
    assert rep["comparison_summary"] is None and rep["v2_better"] is False
    assert any("status failed (interrupted_by_restart)" in s for s in rep["incomplete_steps"])
    assert rep["baseline"]["status"] == "failed" and rep["candidate"]["status"] == "completed"
    assert "No comparison was recorded" in rep["outcome_statement"]
    assert versions.active_version() == "v1" and versions.history() == []


def test_phase1_cli_prints_json_and_refuses_to_create_a_database(client, agent_dir, double, no_version_writes, capsys, monkeypatch, tmp_path):
    from app.improvement import phase1
    b1, b2 = bench(client, "v1"), bench(client, "v2")
    assert phase1.main(["--baseline", b1["id"], "--candidate", b2["id"], "--requests-baseline", "12"]) == 0
    out = json.loads(capsys.readouterr().out)
    assert out["report"] == "Phase1_Report" and out["requests_used"]["baseline"] == 12 and out["requests_used"]["candidate"] is None
    missing = tmp_path / "absent" / "none.sqlite"
    monkeypatch.setenv("INCIDENTIQ_DB_PATH", str(missing))
    assert phase1.main(["--baseline", "a", "--candidate", "b"]) == 2
    assert not missing.exists() and not missing.parent.exists()
# ---- outcome-leak text in proposals (task 6.1, failing-first; Requirements 10.4, 10.6, 12.1) ----
from tests.leak_phrases import find_leaks
def test_insufficient_evidence_template_names_no_expected_outcome():
    t = proposals.TEMPLATES["INSUFFICIENT_EVIDENCE"]
    assert find_leaks(t) == [], t["weakness"]
    assert t["weakness"] and t["hypothesis"] and t["change"]  # the template still exists and still describes the failure code
def test_built_proposal_for_a_failed_abstention_case_names_no_expected_outcome(client, agent_dir, double):
    """Proposals are served by the API and by MCP get_proposal, so the text built from the failure must be outcome-neutral too."""
    ev = _failing_evaluation(client, double)
    assert "INSUFFICIENT_EVIDENCE" in {f["code"] for f in ev["failures"]}
    p = client.post(f"/api/evaluations/{ev['id']}/proposals").json()
    task = client.get(f"/api/proposals/{p['id']}/kiro-task").text
    assert p["failure_codes"] and "INSUFFICIENT_EVIDENCE" in p["failure_codes"]  # the failure code itself stays visible
    assert find_leaks(p["body"]["items"]) == [] and find_leaks(p["body"]["suspected_reason"]) == []
    assert find_leaks(task) == [], task

# ---- split isolation for controlled benchmarks (task 11.7; Requirements 9.5, 12.1) ----
DEV_CASES = {"sample_checkout", "ctrl_insufficient", "ctrl_misleading", "ctrl_healthy"}
HELDOUT_CASES = {"hold_a", "hold_b", "hold_c", "hold_d", "hold_e"}
def _created(double, **kwargs) -> dict:
    """benchmark.create inserts pending cases and runs nothing, so no model request or investigation happens here."""
    from app.improvement import benchmark
    benchmark.recover_interrupted()  # only one benchmark may be `running`; release the previous one
    return benchmark.create("v1", double, **kwargs)
def test_controlled_dev_split_selects_exactly_the_four_dev_cases(client, agent_dir, double):
    bm = _created(double, suite="controlled", split="dev")  # the call the Phase 1 benchmarks use
    assert {c["incident_id"] for c in bm["cases"]} == DEV_CASES and bm["split"] == "dev" and bm["suite"] == "controlled"
def test_controlled_heldout_split_selects_exactly_the_five_heldout_cases(client, agent_dir, double):
    bm = _created(double, suite="controlled", split="heldout")
    assert {c["incident_id"] for c in bm["cases"]} == HELDOUT_CASES and bm["split"] == "heldout"
def test_controlled_without_a_split_means_dev_only_and_never_includes_heldout(client, agent_dir, double):
    bm = _created(double, suite="controlled")
    assert {c["incident_id"] for c in bm["cases"]} == DEV_CASES
    assert bm["split"] == "dev"  # the stored split names what actually ran
    assert not {c["incident_id"] for c in bm["cases"]} & HELDOUT_CASES
def test_default_benchmark_request_and_capacity_estimate_exclude_heldout_cases(client, agent_dir, double):
    r = client.post("/api/benchmarks", json={"agent_version": "v1"})
    assert r.status_code == 202, r.text
    bm = client.get(f"/api/benchmarks/{r.json()['id']}").json()
    assert {c["incident_id"] for c in bm["cases"]} == DEV_CASES
    # the capacity estimate for a default request counts the same four cases
    from app.improvement.proposals import labeled_incidents
    assert set(labeled_incidents("controlled")) == DEV_CASES and set(labeled_incidents("controlled", "heldout")) == HELDOUT_CASES
def test_proposal_regression_cases_never_list_heldout_cases(client, agent_dir, double):
    assert set(proposals._labeled_incidents()) == DEV_CASES
