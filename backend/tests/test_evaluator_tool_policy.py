"""tool_use_correctness permits the tools of the agent version that produced the run (evaluator 1.2.0)."""
import hashlib
import json
from pathlib import Path
import pytest
from app.evaluation import metrics as M
from app.evaluation.scoring import EVALUATOR_VERSION, load_scoring_config
from app.evaluation.service import AGENT_CONFIG_DIR, compute_evaluation, evaluate_run, resolve_permitted_tools
from app.store import connect
from tests.test_evaluator import INCIDENT, answer, by_id, step, view
CFG = load_scoring_config()
V4_ONLY = ("rank_metric_changes", "compare_windows", "component_neighbors")
def real_policy(version):
    """Resolve exactly as the service does for a run: real config file, real stored hash."""
    raw = (AGENT_CONFIG_DIR / f"investigator.{version}.json").read_bytes()
    return resolve_permitted_tools(version, hashlib.sha256(raw).hexdigest())
def run_with(policy, steps, version=None):
    v = view(answer(), steps)
    v.update(policy)
    if version:
        v["agent_config_version"] = version
    return v
def tool_use(run):
    return M.tool_use_correctness(run, None, INCIDENT, set())[0]
def v4_steps():
    return [step(1), step(2, tool="rank_metric_changes", args={"a": 1}), step(3, tool="compare_windows", args={"a": 2}), step(4, tool="component_neighbors", args={"a": 3})]
def write_config(tmp_path, version, body, raw=None):
    data = raw if raw is not None else json.dumps(body).encode()
    (tmp_path / f"investigator.{version}.json").write_bytes(data)
    return hashlib.sha256(data).hexdigest()
def test_evaluator_version_was_bumped():
    assert EVALUATOR_VERSION == "1.2.0"
def test_v4_run_using_metric_tools_passes():
    policy = real_policy("v4")
    assert policy["permitted_tools"] is not None and set(V4_ONLY) <= set(policy["permitted_tools"])
    m = tool_use(run_with(policy, v4_steps(), "v4"))
    assert m["status"] == "pass" and m["value"] == 1.0 and m["details"]["problems"] == []
    assert m["details"]["tool_policy"]["source"] == "agent_config" and m["details"]["tool_policy"]["agent_config_version"] == "v4"
    assert "note" not in m["details"]
def test_v1_run_calling_a_v4_tool_fails():
    m = tool_use(run_with(real_policy("v1"), v4_steps(), "v1"))
    assert m["status"] == "fail" and m["value"] == 0.25
    assert [(p["step"], p["problem"], p["tool"]) for p in m["details"]["problems"]] == [(2, "disallowed_tool", "rank_metric_changes"), (3, "disallowed_tool", "compare_windows"), (4, "disallowed_tool", "component_neighbors")]
    assert m["details"]["tool_policy"]["source"] == "agent_config"
def test_v4_run_still_fails_for_unlisted_tool_and_for_recorded_errors():
    steps = [step(1, tool="run_shell"), step(2, tool="rank_metric_changes", args={"a": 1}, error="Invalid arguments: window"), step(3, tool="compare_windows", args={"a": 2})]
    m = tool_use(run_with(real_policy("v4"), steps, "v4"))
    assert m["status"] == "fail"
    assert [(p["step"], p["problem"]) for p in m["details"]["problems"]] == [(1, "disallowed_tool"), (2, "tool_error")]
    assert m["value"] == pytest.approx(1 / 3, abs=1e-4)
@pytest.mark.parametrize("version", ["v1", "v2", "v3"])
def test_v1_to_v3_behave_as_before(version):
    policy = real_policy(version)
    assert set(policy["permitted_tools"]) == set(M.ALLOWED_TOOLS)
    steps = [step(1), step(2, tool="get_evidence", args={"id": "e1"}), step(3, tool="run_shell", error="Tool 'run_shell' is not permitted"), step(4, tool="list_services", error="Invalid arguments")]
    with_policy = tool_use(run_with(policy, steps, version))
    legacy = tool_use(view(answer(), steps))  # no tool list at all: the original allowlist
    assert [(p["step"], p["problem"]) for p in with_policy["details"]["problems"]] == [(3, "disallowed_tool"), (4, "tool_error")]
    assert (with_policy["status"], with_policy["value"], with_policy["details"]["problems"]) == (legacy["status"], legacy["value"], legacy["details"]["problems"])
    clean = tool_use(run_with(policy, [step(1), step(2, tool="service_summary", args={"s": "a"})], version))
    assert clean["status"] == "pass"
def test_no_tool_calls_is_still_not_applicable():
    m = tool_use(run_with(real_policy("v4"), [], "v4"))
    assert m["status"] == "not_applicable" and m["value"] is None
def test_run_without_a_tool_list_falls_back_and_says_so():
    m = tool_use(view(answer(), v4_steps()))  # run view carries no permitted_tools
    assert m["status"] == "fail" and len(m["details"]["problems"]) == 3
    assert m["details"]["tool_policy"]["source"] == "fallback_default_allowlist"
    assert m["details"]["tool_policy"]["permitted_tools"] == sorted(M.ALLOWED_TOOLS)
    assert "default four-tool allowlist was applied" in m["details"]["note"]
def test_malformed_tool_list_in_the_view_falls_back():
    for bad in ("rank_metric_changes", [1, 2], [""], {"a": 1}):
        m = tool_use(run_with({"permitted_tools": bad}, v4_steps()))
        assert m["status"] == "fail" and m["details"]["tool_policy"]["source"] == "fallback_default_allowlist", bad
def test_empty_tool_list_permits_nothing():
    m = tool_use(run_with({"permitted_tools": []}, [step(1)]))
    assert m["status"] == "fail" and m["details"]["problems"][0]["problem"] == "disallowed_tool"
# ---- resolution of the version's config ----
def test_resolve_reads_the_real_config_and_checks_its_hash():
    assert "rank_metric_changes" in real_policy("v4")["permitted_tools"]
    r = resolve_permitted_tools("v4", "0" * 64)
    assert r["permitted_tools"] is None and "no longer matches the hash" in r["permitted_tools_reason"]
def test_resolve_falls_back_for_every_unusable_config(tmp_path):
    good = write_config(tmp_path, "ok", {"tools": ["a", "b"]})
    assert resolve_permitted_tools("ok", good, tmp_path) == {"permitted_tools": ["a", "b"], "permitted_tools_reason": None}
    cases = {
        "missing file": resolve_permitted_tools("nope", good, tmp_path),
        "invalid json": resolve_permitted_tools("badjson", write_config(tmp_path, "badjson", None, raw=b"{not json"), tmp_path),
        "no tools key": resolve_permitted_tools("notools", write_config(tmp_path, "notools", {"version": "x"}), tmp_path),
        "tools not a list": resolve_permitted_tools("strtools", write_config(tmp_path, "strtools", {"tools": "a"}), tmp_path),
        "tools with non-string": resolve_permitted_tools("numtools", write_config(tmp_path, "numtools", {"tools": ["a", 3]}), tmp_path),
        "top level not an object": resolve_permitted_tools("arr", write_config(tmp_path, "arr", ["a"]), tmp_path),
        "hash mismatch": resolve_permitted_tools("ok", "f" * 64, tmp_path),
        "no stored hash": resolve_permitted_tools("ok", None, tmp_path),
        "empty stored hash": resolve_permitted_tools("ok", "", tmp_path),
        "no version": resolve_permitted_tools(None, good, tmp_path),
        "unsafe version": resolve_permitted_tools("../ok", good, tmp_path),
    }
    for name, r in cases.items():
        assert r["permitted_tools"] is None and r["permitted_tools_reason"], name
def test_unsafe_version_name_never_reads_outside_the_config_dir(tmp_path):
    outside = tmp_path / "outside.json"
    outside.write_bytes(json.dumps({"tools": ["x"]}).encode())
    inner = tmp_path / "cfg"
    inner.mkdir()
    for name in ("../outside", "..", "a/b", "a\\b", "", "v4\n"):
        assert resolve_permitted_tools(name, hashlib.sha256(outside.read_bytes()).hexdigest(), inner)["permitted_tools"] is None, name
def test_unreadable_config_gives_the_same_result_as_the_old_check(tmp_path):
    steps = [step(1), step(2, tool="rank_metric_changes", args={"a": 1})]
    fallback = tool_use(run_with(resolve_permitted_tools("gone", "h", tmp_path), steps, "gone"))
    assert fallback["status"] == "fail" and fallback["details"]["tool_policy"]["source"] == "fallback_default_allowlist"
    assert "could not be read" in fallback["details"]["tool_policy"]["fallback_reason"]
# ---- whole evaluation ----
def test_full_evaluation_is_deterministic_and_the_failed_check_no_longer_lowers_a_v4_score():
    steps = [step(1, returned=["e1", "e2"])] + [step(2 + i, tool=t, args={"i": i}, returned=["e3"]) for i, t in enumerate(V4_ONLY)]
    v4 = run_with(real_policy("v4"), steps, "v4")
    v1 = run_with(real_policy("v1"), steps, "v1")
    a, b = compute_evaluation(v4, INCIDENT, None, CFG), compute_evaluation(json.loads(json.dumps(v4)), set(INCIDENT), None, CFG)
    assert json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)
    assert by_id(a)["tool_use_correctness"]["status"] == "pass"
    old = compute_evaluation(v1, INCIDENT, None, CFG)
    assert by_id(old)["tool_use_correctness"]["status"] == "fail"
    assert a["score"]["overall_score"] > old["score"]["overall_score"]
def test_critical_cap_still_applies_to_a_v4_run():
    lenient = compute_evaluation(run_with(real_policy("v4"), v4_steps(), "v4"), INCIDENT, None, CFG)
    from dataclasses import replace
    heavy = replace(CFG, weights={"loop_detection": 5, "tool_use_correctness": 5, "citation_integrity": 1})
    v = run_with(real_policy("v4"), v4_steps(), "v4")
    v["answer"] = answer(rc_ids=())  # no root-cause citations: UNSUPPORTED_DIAGNOSIS
    r = compute_evaluation(v, INCIDENT, None, heavy)
    assert by_id(r)["tool_use_correctness"]["status"] == "pass"
    assert r["score"]["score_cap_applied"] and r["score"]["overall_score"] == CFG.score_cap_on_critical
    assert lenient["score"]["overall_score"] is not None
def test_tool_policy_details_survive_read_time_sanitisation_without_leaking():
    from app.evaluation.service import sanitize_evaluation_for_read
    from tests.leak_phrases import find_leaks
    r = compute_evaluation(view(answer(), v4_steps()), INCIDENT, None, CFG)  # fallback path with a note
    served = sanitize_evaluation_for_read({"metrics": r["metrics"], "failures": r["failures"], "score": r["score"]})
    m = {x["id"]: x for x in served["metrics"]}["tool_use_correctness"]
    assert m["details"]["tool_policy"]["source"] == "fallback_default_allowlist" and "note" in m["details"]
    assert find_leaks([x["details"] for x in served["metrics"]] + [x["criteria"] for x in served["metrics"]]) == []
# ---- persistence ----
def _stored_version(run_id, version, config_hash):
    with connect() as c:
        c.execute("UPDATE investigation_runs SET agent_config_version=?, agent_config_hash=? WHERE id=?", (version, config_hash, run_id))
def test_evaluate_run_records_the_policy_used(client, evidence_ids):
    from tests.test_evaluator import _finished_run
    run = _finished_run(client, evidence_ids)
    stored = evaluate_run(run["id"])
    m = by_id(stored)["tool_use_correctness"]
    assert stored["evaluator_version"] == EVALUATOR_VERSION
    assert m["details"]["tool_policy"]["source"] == "agent_config" and m["details"]["tool_policy"]["agent_config_version"] == run["agent_config_version"]
    _stored_version(run["id"], run["agent_config_version"], "0" * 64)  # stored hash no longer matches the file
    changed = by_id(evaluate_run(run["id"]))["tool_use_correctness"]
    assert changed["details"]["tool_policy"]["source"] == "fallback_default_allowlist" and "no longer matches" in changed["details"]["tool_policy"]["fallback_reason"]
    _stored_version(run["id"], "v99", "h")  # unknown version
    unknown = by_id(evaluate_run(run["id"]))["tool_use_correctness"]
    assert unknown["details"]["tool_policy"]["source"] == "fallback_default_allowlist"
    with connect() as c:
        assert c.execute("SELECT COUNT(*) FROM evaluations WHERE run_id=?", (run["id"],)).fetchone()[0] == 3  # each call appended a row
