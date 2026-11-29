"""The MCP server spoken to over real stdio with the official MCP client, against a database with saved runs."""
import json
import os
import sys
from pathlib import Path
import anyio
import pytest
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from app.evaluation import service as evaluation_service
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
# ---- outcome-leak strings and held-out withholding (task 6.1, failing-first; Requirements 10.4, 10.13, 10.29, 12.1) ----
# Phrase list and builders: tests/leak_phrases.py. Dev-suite output keeps the INSUFFICIENT_EVIDENCE failure code and numeric scores.
import shutil
from tests.leak_phrases import STATIC_METRIC_TEXT, find_leaks, raw_evaluation
def test_strip_labels_emits_no_expects_none_message():
    from mcp_server.server import _strip_labels
    for outcome in ("healthy", "insufficient_evidence"):
        served = _strip_labels(raw_evaluation(outcome, "diagnosed_match"))
        assert "INSUFFICIENT_EVIDENCE" in {f["code"] for f in served["failures"]}  # dev-suite output keeps the code
        assert served["overall_score"] is not None and "ground_truth" not in served
        messages = [f["message"] for f in served["failures"]]
        assert not any("expects none" in m for m in messages), messages
        assert find_leaks(served["failures"]) == [], messages
def test_strip_labels_metrics_name_no_expected_outcome():
    from mcp_server.server import _strip_labels
    for outcome in ("healthy", "insufficient_evidence"):
        served = _strip_labels(raw_evaluation(outcome, "diagnosed_match"))
        assert find_leaks(served["metrics"], (*STATIC_METRIC_TEXT, "claimed")) == [], outcome
@pytest.fixture
def heldout_ctrl_healthy(monkeypatch, tmp_path):
    """A copy of the controlled cases in which ctrl_healthy (case_004) has split `heldout`. Must be requested BEFORE `client`."""
    repo = BACKEND.parent
    d = tmp_path / "heldout_controlled"
    shutil.copytree(repo / "datasets" / "controlled", d)
    manifest = d / "case_004_manifest.json"
    raw = json.loads(manifest.read_text())
    raw["split"] = "heldout"
    manifest.write_text(json.dumps(raw))
    monkeypatch.setenv("INCIDENTIQ_BENCHMARK_DIR", str(d))
    return d
def _claim_root_cause_on_ctrl_healthy(client, use_provider, evidence_ids):
    ids = evidence_ids("ctrl_healthy")
    use_provider(ScriptedProvider([tool("search_evidence", {}), final(status="diagnosed", root_cause="backup caused outage", root_cause_evidence_ids=[ids[2]])]))
    run_id = client.post("/api/incidents/ctrl_healthy/investigations").json()["id"]
    return run_id, client.post(f"/api/investigations/{run_id}/evaluations").json()
def _outcome_specific_withheld(evaluation: dict) -> None:
    metric = {m["id"]: m for m in evaluation["metrics"]}.get("insufficient_evidence_handling")
    # Withheld means either absent or present without its pass/fail/not_applicable status and value.
    assert metric is None or (metric.get("status") in (None, "withheld") and metric.get("value") is None), metric
    assert "INSUFFICIENT_EVIDENCE" not in {f["code"] for f in evaluation["failures"]}
def test_heldout_evaluation_withholds_insufficient_evidence_status_and_code_in_the_service(heldout_ctrl_healthy, client, use_provider, evidence_ids):
    from app.evaluation import service as evaluation_service
    from app.evaluation.labels import load_label
    assert load_label("ctrl_healthy").split == "heldout"
    _, ev = _claim_root_cause_on_ctrl_healthy(client, use_provider, evidence_ids)
    served = evaluation_service.get_evaluation(ev["id"], include_ground_truth=False)  # what MCP wraps
    _outcome_specific_withheld(served)
def test_heldout_mcp_tools_withhold_insufficient_evidence_status_and_code(heldout_ctrl_healthy, client, use_provider, evidence_ids):
    run_id, ev = _claim_root_cause_on_ctrl_healthy(client, use_provider, evidence_ids)
    _, (evaluation, regressions, incident) = anyio.run(_session_calls, os.environ["INCIDENTIQ_DB_PATH"], [
        ("get_evaluation", {"evaluation_id": ev["id"]}), ("list_regression_failures", {}), ("get_incident", {"incident_id": "ctrl_healthy"})])
    _outcome_specific_withheld(evaluation)
    assert "INSUFFICIENT_EVIDENCE" not in json.dumps(regressions), regressions["evaluation_failures"]
    assert "INSUFFICIENT_EVIDENCE" not in json.dumps(incident)


# ---- indirect leaks in every tool for every case (task 6.6; Requirements 10.13 to 10.20, 10.29) ----
# Three temporary worlds (tests/mcp_worlds.py): `dev` (committed labels), `swapped` (same cases and evidence, every Label_Field replaced) and `heldout`
# (split heldout, neutral ids). Each holds four controlled cases and one unlabeled upload with scripted runs, evaluations, proposals (real endpoint), two
# benchmarks and rows in the shape stored before task 6.2. Every tool is called over real MCP stdio; the service functions are called directly as well.
import copy
import re
from tests import mcp_worlds as W
from tests.leak_phrases import ANSWER_KINDS, OUTCOMES, find_leaks, raw_evaluation

ACCEPTED_ID_HINTS = {"ctrl_healthy", "ctrl_insufficient"}  # Requirement 10.21: incident ids of the committed dev suite, disclosed, rename pending the User
EXPECT_WORDS = re.compile(r"\bexpects?\b|\bexpected\b|\bexpected_outcome\b|\bshould find no root cause\b", re.IGNORECASE)
FIXED_FAILURE_TEXT = {
    "WRONG_ROOT_CAUSE": "Diagnosed root cause does not match the label.",
    "UNSUPPORTED_DIAGNOSIS": "Diagnosis has no valid supporting citation.",
    "MISSED_CRITICAL_EVIDENCE": "Root-cause citations include none of the labeled supporting evidence.",
    "INSUFFICIENT_EVIDENCE": "Failure code INSUFFICIENT_EVIDENCE: the run reported a root cause.",
}
LOOP_TEXT = re.compile(r"^\d+ repeated identical tool call\(s\)\.$")
FIXED_ERROR_TEXT = {"error:get_incident": "Incident not found", "error:search_evidence": "Incident not found", "error:get_investigation": "Investigation not found",
                    "error:get_evaluation": "Evaluation not found", "error:get_proposal": "Proposal not found", "error:compare": "Benchmark bench_nope not found"}
OUTCOME_SPECIFIC_CODES = {"INSUFFICIENT_EVIDENCE", "WRONG_ROOT_CAUSE", "MISSED_CRITICAL_EVIDENCE"}


@pytest.fixture(scope="module")
def worlds(tmp_path_factory):
    root = tmp_path_factory.mktemp("mcp_worlds")
    return {name: W.build_world(name, variant, root) for name, variant in (("dev", "dev"), ("swapped", "swapped"), ("heldout", "heldout"))}


def _blank_exempt(label: str, out):
    """Remove the only text allowed to contain outcome words: verbatim evidence content and Investigator-produced answer text."""
    out = copy.deepcopy(out)
    if label.startswith("search_evidence:"):
        for row in out.get("rows", []):
            row["message"] = row["service"] = ""
    elif label.startswith("get_investigation:") and "run" in out:
        out["run"]["answer"] = None
        for step in out["steps"]:
            step["arguments"] = step["result_preview"] = ""
    return out


def _all_outputs(world):
    """Every MCP output and every service-function output of a world, as (label, object)."""
    return [*world.out.items(), *((f"svc:{k}", v) for k, v in world.svc.items() if k != "tool_names")]


def _failures_in(obj):
    if isinstance(obj, dict):
        if {"code", "severity", "message", "refs"} <= set(obj):
            yield obj
        for v in obj.values():
            yield from _failures_in(v)
    elif isinstance(obj, list):
        for v in obj:
            yield from _failures_in(v)


def test_every_tool_is_called_for_every_case_and_the_worlds_differ_only_in_labels(worlds):
    dev, swapped, held = worlds["dev"], worlds["swapped"], worlds["heldout"]
    for w in worlds.values():
        assert set(w.svc["tool_names"]) == EXPECTED_TOOLS == {tool_name for _, tool_name, _ in W.mcp_call_plan(w)}
        for case in (*W.CASES, "upload"):
            assert {f"get_incident:{case}", f"search_evidence:{case}", f"get_investigation:{case}:claim", f"get_evaluation:{case}:claim"} <= set(w.out), case
    assert dev.labels != swapped.labels and not {l for l in dev.labels if "payment-api" in l or "TLS" in l} & set(swapped.labels)
    assert held.proposal_status["case_001"] == 422 and dev.proposal_status["case_001"] == 201  # held-out evaluations yield no proposal, by design
    # the labels really reach the evaluator: the label-dependent metric detail differs between dev and swapped
    def supporting(w):
        return {m["id"]: m for m in w.out["get_evaluation:case_001:claim"]["metrics"]}["evidence_support"]["details"]["supporting_total"]
    assert supporting(dev) != supporting(swapped)


def test_no_tool_output_names_what_a_label_expects(worlds):  # Requirement 10.14
    assert EXPECT_WORDS.search("Run claimed a root cause where the labeled case expects none.") and EXPECT_WORDS.search("expected_outcome")
    for name, w in worlds.items():
        for label, out in _all_outputs(w):
            text = json.dumps(out, ensure_ascii=False)
            assert not EXPECT_WORDS.search(text), (name, label, EXPECT_WORDS.search(text).group(0))
        for text in w.svc["kiro_tasks"].values():
            assert not EXPECT_WORDS.search(text), name


def test_healthy_transient_insufficient_only_in_evidence_content_or_answer_text(worlds):  # Requirement 10.15
    for name, w in worlds.items():
        for label, out in _all_outputs(w):
            assert find_leaks(_blank_exempt(label, out)) == [], (name, label)
        for text in w.svc["kiro_tasks"].values():
            assert find_leaks(text) == [], name
    # the exemption is narrow and real: the words are present in exactly the exempt text, and nowhere else in the same outputs
    dev = worlds["dev"]
    for label in ("get_investigation:case_004:claim", "get_investigation:case_002:abstain", "search_evidence:case_001"):
        assert find_leaks(dev.out[label]) != [] and find_leaks(_blank_exempt(label, dev.out[label])) == [], label


def test_no_label_field_text_appears_in_any_output(worlds):  # Requirement 10.13
    for name in ("dev", "swapped", "heldout"):
        w = worlds[name]
        assert w.labels and len(w.labels) >= 6
        for label, out in _all_outputs(w):
            text = json.dumps(_blank_exempt(label, out), ensure_ascii=False).lower()
            for secret in w.labels:
                assert secret.lower() not in text, (name, label, secret)
        # proposals.contains_label_text, evaluated inside the world (it reads the manifests of INCIDENTIQ_BENCHMARK_DIR), on every proposal task and MCP proposal output
        assert w.svc["label_text_in_proposals"] and not any(w.svc["label_text_in_proposals"]), name
        assert w.svc["label_text_in_mcp_proposals"] and not any(w.svc["label_text_in_mcp_proposals"]), name


def test_every_failure_and_error_message_is_the_fixed_text_for_its_code(worlds):  # Requirement 10.16
    seen = set()
    for name, w in worlds.items():
        for label, out in _all_outputs(w):
            for f in _failures_in(out):
                seen.add(f["code"])
                if f["code"] == "TOOL_CALL_LOOP":
                    assert LOOP_TEXT.match(f["message"]), (name, label, f)
                else:
                    assert f["message"] == FIXED_FAILURE_TEXT[f["code"]], (name, label, f)
        for label, expected in FIXED_ERROR_TEXT.items():
            assert w.out[label] == {"error": expected}, (name, label, w.out[label])
        for label, out in w.out.items():  # a succeeded run carries no failure reason or tool error whose wording a label could choose
            if label.startswith("get_investigation:case_"):
                assert out["run"]["failure_reason"] is None and all(st["error"] is None for st in out["steps"]), (name, label)
    assert {"INSUFFICIENT_EVIDENCE", "WRONG_ROOT_CAUSE", "MISSED_CRITICAL_EVIDENCE", "UNSUPPORTED_DIAGNOSIS"} <= seen


@pytest.mark.parametrize("heldout", [False, True])
def test_failure_messages_do_not_depend_on_the_label_in_the_service_functions(heldout):  # Requirement 10.16, without MCP
    for answer_kind in ANSWER_KINDS:
        by_outcome = {}
        for outcome in OUTCOMES:
            served = evaluation_service.strip_label_details(raw_evaluation(outcome, answer_kind), heldout=heldout)
            by_outcome[outcome] = {f["code"]: f["message"] for f in served["failures"]}
            for f in served["failures"]:
                assert f["message"] == FIXED_FAILURE_TEXT[f["code"]], (outcome, answer_kind, f)
            assert find_leaks([m["criteria"] for m in served["metrics"]]) == [] and "ground_truth" not in served
        shared = set.intersection(*(set(v) for v in by_outcome.values()))
        for code in shared:
            assert len({v[code] for v in by_outcome.values()}) == 1, (answer_kind, code)


def _without_scores(obj):
    """Metric values, metric detail and scores are the only label-dependent output (Requirement 10.17); drop them to compare everything else."""
    if isinstance(obj, dict):
        metric = "criteria" in obj and "id" in obj
        skip = {"score", "overall_score", "score_cap_applied", "root_cause_accuracy", "insufficient_evidence_handling"} | ({"value", "status", "details"} if metric else set())
        return {k: _without_scores(v) for k, v in obj.items() if k not in skip}
    if isinstance(obj, list):
        return [_without_scores(v) for v in obj]
    return obj


def test_counts_flags_and_field_names_are_unchanged_when_labels_are_swapped(worlds):  # Requirement 10.17
    dev, swapped = worlds["dev"], worlds["swapped"]
    assert dev.out.keys() == swapped.out.keys() and dev.svc.keys() == swapped.svc.keys()
    for label in dev.out:
        assert _without_scores(dev.symbolic(dev.out[label])) == _without_scores(swapped.symbolic(swapped.out[label])), label
    for label in dev.svc:
        assert _without_scores(dev.symbolic(dev.svc[label])) == _without_scores(swapped.symbolic(swapped.svc[label])), label
    # counts and flags that are not scores, checked by name as well
    for label, size in (("list_incidents", 5), ("list_proposals", 6), ("benchmark_list", 2)):
        assert len(dev.out[label]) == len(swapped.out[label]) == size, label
    for case in W.CASES:
        for tool_label in (f"get_evaluation:{case}:claim", f"get_evaluation:{case}:abstain"):
            a, b = dev.out[tool_label], swapped.out[tool_label]
            assert [f["code"] for f in a["failures"]] == [f["code"] for f in b["failures"]] and len(a["metrics"]) == len(b["metrics"])
        assert dev.out[f"search_evidence:{case}"]["count"] == swapped.out[f"search_evidence:{case}"]["count"]
        assert dev.out[f"get_incident:{case}"]["incident"]["event_count"] == swapped.out[f"get_incident:{case}"]["incident"]["event_count"]
    assert dev.symbolic(dev.out["compare:base:cand"])["summary"] == swapped.symbolic(swapped.out["compare:base:cand"])["summary"]


def _sequences(w):
    s = w.symbolic
    o = w.out
    return {
        "list_incidents": [i["id"] for i in s(o["list_incidents"])],
        "list_proposals": [p["id"] for p in s(o["list_proposals"])],
        "regression_failures": [(f["evaluation_id"], f["incident_id"]) for f in s(o["list_regression_failures"])["evaluation_failures"]],
        "benchmark_list": [b["id"] for b in s(o["benchmark_list"])],
        "comparison_cases": [c["incident_id"] for c in s(o["compare:base:cand"])["cases"]],
        "comparison_reversed": [c["incident_id"] for c in s(o["compare:cand:base"])["cases"]],
        "service_proposals": [p["id"] for p in s(w.svc["proposals"])],
        "service_regressions": [f["evaluation_id"] for f in s(w.svc["regressions"])["evaluation_failures"]],
        **{f"search:{case}": [r["source"] for r in o[f"search_evidence:{case}"]["rows"]] for case in W.CASES},
        **{f"steps:{case}": [(st["ordinal"], st["kind"], st["tool"]) for st in o[f"get_investigation:{case}:claim"]["steps"]] for case in W.CASES},
        **{f"incident_runs:{case}": [r["id"] for r in s(o[f"get_incident:{case}"]["runs"])] for case in W.CASES},
    }


def test_list_ordering_is_unchanged_when_labels_are_swapped(worlds):  # Requirement 10.18
    a, b = _sequences(worlds["dev"]), _sequences(worlds["swapped"])
    assert a == b
    assert len(a["list_incidents"]) == 5 and len(a["list_proposals"]) >= 5 and len(a["regression_failures"]) >= 5 and len(a["comparison_cases"]) == 4


def _field_paths(obj, prefix="", ignore=("details", "limits", "data")):
    """Field names reachable in `obj`. Free-form maps (metric details) are not descended into; fields below a list that is empty on one side are dropped by the caller."""
    paths, empty = set(), set()
    if isinstance(obj, dict):
        for k, v in obj.items():
            paths.add(f"{prefix}.{k}")
            if k not in ignore:
                p, e = _field_paths(v, f"{prefix}.{k}", ignore)
                paths |= p
                empty |= e
    elif isinstance(obj, list):
        if not obj:
            empty.add(prefix)
        for v in obj:
            p, e = _field_paths(v, f"{prefix}[]", ignore)
            paths |= p
            empty |= e
    return paths, empty


def _same_field_names(labeled, unlabeled):
    pa, ea = _field_paths(labeled)
    pb, eb = _field_paths(unlabeled)
    drop = ea | eb
    keep = lambda paths: {p for p in paths if not any(p.startswith(e + "[]") for e in drop)}  # noqa: E731
    return keep(pa), keep(pb)


def test_labeled_and_unlabeled_cases_return_the_same_field_names(worlds):  # Requirement 10.19
    for name in ("dev", "heldout"):
        w = worlds[name]
        labeled_case = "case_001" if name == "dev" else "case_004"
        for tool_label in ("get_incident", "search_evidence", "get_investigation:%s", "get_evaluation:%s", "get_proposal"):
            if "%s" in tool_label:
                lab, unl = f"{tool_label % labeled_case}:claim", f"{tool_label % 'upload'}:claim"
            else:
                lab, unl = f"{tool_label}:{labeled_case}", f"{tool_label}:upload"
            if lab not in w.out:  # no proposal exists for a held-out case, by design
                continue
            a, b = _same_field_names(w.out[lab], w.out[unl])
            assert a == b, (name, lab, sorted(a ^ b))
        rows = {r["id"]: r for r in w.out["list_incidents"]}
        assert {frozenset(r) for r in rows.values()} == {frozenset(next(iter(rows.values())))}  # one field set for labeled and unlabeled incidents
        assert w.out["get_evaluation:upload:claim"]["verification_status"] == "unverified"
        failures = w.out["list_regression_failures"]["evaluation_failures"]
        assert {f["verification_status"] for f in failures} >= {"unverified"} and len({frozenset(f) for f in failures}) == 1
        listed = w.out["list_proposals"]
        assert len({frozenset(p) for p in listed}) == 1
    a, b = _same_field_names(worlds["dev"].out["get_evaluation:case_001:claim"]["failures"], worlds["dev"].out["get_evaluation:upload:claim"]["failures"])
    assert a == b and a  # failure objects have the same fields too


def _identifier_strings(w):
    """Case ids, titles, source metadata and file names as the MCP tools serve them."""
    out = []
    for row in w.out["list_incidents"]:
        out += [row["id"], row["title"], row["source_kind"]]
    for case in W.CASES:
        inc = w.out[f"get_incident:{case}"]["incident"]
        out += [inc["id"], inc["title"], inc["source_kind"], json.dumps(inc["provenance"]), *map(str, inc["affected_services"])]
        out += [r["source"] for r in w.out[f"search_evidence:{case}"]["rows"]]
        out += [w.out[f"get_investigation:{case}:claim"]["run"]["incident_id"]]
    out += [x["incident_id"] for x in w.out["list_regression_failures"]["evaluation_failures"]] + [x["incident_id"] for x in w.out["compare:base:cand"]["cases"]]
    out += [p.name for p in w.manifest_dir.glob("*_manifest.json")] + [json.loads(p.read_text())["evidence_file"] for p in w.manifest_dir.glob("*_manifest.json")]
    out += [json.loads(p.read_text())["title"] for p in w.manifest_dir.glob("*_manifest.json")]
    return out


def test_heldout_ids_file_names_titles_and_metadata_name_no_outcome(worlds):  # Requirement 10.20
    held = worlds["heldout"]
    strings = _identifier_strings(held)
    assert {"held_1", "held_2", "held_3", "held_4"} <= set(strings)
    for s in strings:
        assert not W.OUTCOME_WORD.search(s), s
        for secret in held.labels:
            assert secret.lower() not in s.lower(), (s, secret)
    # the dev suite is the accepted residual (Requirement 10.21): exactly the two disclosed ids hint at an outcome, nothing else does
    hints = {s for s in _identifier_strings(worlds["dev"]) if W.OUTCOME_WORD.search(s)}
    assert hints == ACCEPTED_ID_HINTS, hints


def test_heldout_outputs_withhold_every_outcome_specific_status_and_code(worlds):  # Requirement 10.29
    held = worlds["heldout"]
    for label, out in _all_outputs(held):
        text = json.dumps(_blank_exempt(label, out))
        for code in OUTCOME_SPECIFIC_CODES:
            assert code not in text, (label, code)
        if "upload" not in label:  # the static note of an unlabeled score says its accuracy is unverified
            assert "root-cause accuracy" not in text, label
        for f in _failures_in(out):
            assert f["code"] not in OUTCOME_SPECIFIC_CODES
        metrics = [m for m in (out.get("metrics") or []) if isinstance(m, dict)] if isinstance(out, dict) else []
        if metrics and "case_00" in label and "upload" not in label:
            assert {m["id"]: m["status"] for m in metrics}["insufficient_evidence_handling"] == "withheld", label
    # a dev case still shows them (the dev suite is not hidden), so the withholding is not a side effect of the fixture
    assert "INSUFFICIENT_EVIDENCE" in json.dumps(worlds["dev"].out["get_evaluation:case_004:claim"]["failures"])


def test_historical_shape_rows_are_served_like_current_rows_and_the_service_matches_mcp(worlds):  # Requirements 10.13, 10.16
    for name in ("dev", "swapped", "heldout"):
        w = worlds[name]
        for case in W.CASES:
            current, hist = w.symbolic(w.out[f"get_evaluation:{case}:claim"]), w.symbolic(w.out[f"get_evaluation:{case}:hist"])
            assert current == hist, (name, case)
            assert find_leaks([m["criteria"] for m in hist["metrics"]]) == []
            for kind in ("claim", "abstain"):  # MCP is a thin layer over the service function
                assert w.symbolic(w.out[f"get_evaluation:{case}:{kind}"]) == w.symbolic(w.svc[f"get_evaluation:{case}:{kind}"]), (name, case, kind)
        assert w.symbolic(w.out["compare:base:cand"]) == w.symbolic(w.svc["comparison"]), name
        assert w.symbolic(w.out["list_regression_failures"]) == w.symbolic(w.svc["regressions"]), name
        assert w.symbolic(w.out["list_proposals"]) == w.symbolic([{k: p[k] for k in w.out["list_proposals"][0] if k != "title"} | {"title": p["body"]["title"]} for p in w.svc["proposals"]]), name
    dev = worlds["dev"]
    hist, current = dev.symbolic(dev.out["get_proposal:case_004:hist"])["proposal"]["body"], dev.symbolic(dev.out["get_proposal:case_004"])["proposal"]["body"]
    assert hist == current and find_leaks(hist) == []  # a pre-6.4 stored proposal is served with today's wording
