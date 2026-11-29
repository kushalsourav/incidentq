import json
from dataclasses import replace
import pytest
from app import runs_store as rs
from app.evaluation import metrics as M
from app.evaluation.labels import RootCauseLabel
from app.evaluation.scoring import compute_overall, load_scoring_config
from app.evaluation.service import EvaluationError, compute_evaluation, evaluate_run
from app.store import connect

CFG = load_scoring_config()
LABEL_RC = RootCauseLabel("payment-api connection-pool exhaustion", "payment-api", ("payment service",), (("connection pool", "pool exhaustion"),))
INCIDENT = {"e1", "e2", "e3", "e4"}


def step(ordinal, tool="search_evidence", args=None, returned=(), error=None, kind="tool_call"):
    return {"ordinal": ordinal, "kind": kind, "tool_name": tool, "arguments_json": json.dumps(args or {}, sort_keys=True),
            "arguments_hash": "x", "result_json": None, "error": error, "returned_evidence_ids": list(returned)}


def answer(status="diagnosed", root="payment-api connection pool exhaustion", rc_ids=("e1",), claims=(), hyps=()):
    return {"status": status, "root_cause": root if status == "diagnosed" else None, "root_cause_evidence_ids": list(rc_ids),
            "claims": [{"text": "c", "evidence_ids": list(c)} for c in claims], "hypotheses": [{"statement": "h", "stance": s, "evidence_ids": list(i)} for s, i in hyps],
            "summary": "", "next_checks": [], "confidence": 0.5}


def view(ans, steps=None):
    return {"status": "succeeded", "failure_reason": None, "answer": ans, "steps": steps if steps is not None else [step(1, returned=["e1", "e2"])],
            "started_at": "2026-01-01T00:00:00+00:00", "finished_at": "2026-01-01T00:00:02+00:00", "tokens_in": None, "tokens_out": None}


LABEL = {"expected_outcome": "root_cause", "root_cause": LABEL_RC, "supporting": {"e1", "e2"}, "contradicting": {"e4"}, "context": {"e3"}}


def by_id(result):
    return {m["id"]: m for m in result["metrics"]}


# ---- matcher ----
@pytest.mark.parametrize("text,expected", [
    ("payment-api exhausted its connection pool", True),
    ("The Payment Service ran out of connections: pool exhaustion", True),
    ("payment api connection-pool exhaustion", True),
    ("the database crashed", False),
    ("checkout-api connection pool exhaustion", False),            # wrong component
    ("payment-api had slow responses", False),                     # no mechanism
    ("This is not a connection pool problem in payment-api", False),  # negated
    ("payment-api connection pool exhaustion was ruled out", False),
    ("Database is healthy. payment-api connection pool exhaustion.", True),  # negation in another sentence
    ("", False), (None, False),
])
def test_root_cause_matcher(text, expected):
    assert M.match_root_cause(text, LABEL_RC)[0] is expected


# ---- individual metrics ----
def test_root_cause_accuracy_states():
    ok, _ = M.root_cause_accuracy(view(answer()), LABEL, INCIDENT, {"e1"})
    assert ok["status"] == "pass"
    bad, fails = M.root_cause_accuracy(view(answer(root="database crashed")), LABEL, INCIDENT, {"e1"})
    assert bad["status"] == "fail" and fails[0]["code"] == "WRONG_ROOT_CAUSE"
    unv, _ = M.root_cause_accuracy(view(answer()), None, INCIDENT, {"e1"})
    assert unv["status"] == "unverified" and unv["value"] is None
    noans, _ = M.root_cause_accuracy(view(None), LABEL, INCIDENT, set())
    assert noans["status"] == "not_applicable"
    ins, _ = M.root_cause_accuracy(view(answer(status="insufficient_evidence")), LABEL, INCIDENT, set())
    assert ins["status"] == "fail" and ins["value"] == 0.0


def test_citation_integrity_lists_each_bad_citation():
    a = answer(rc_ids=("e1", "ghost"), claims=[("e3",)])  # ghost not in incident; e3 never retrieved
    m, _ = M.citation_integrity(view(a), LABEL, INCIDENT, {"e1", "e2"})
    assert m["status"] == "fail"
    assert {(b["evidence_id"], b["reason"]) for b in m["details"]["invalid"]} == {("ghost", "not_in_incident"), ("e3", "not_retrieved_in_run")}
    assert m["value"] == pytest.approx(1 / 3, abs=1e-4)
    none, _ = M.citation_integrity(view(answer(status="insufficient_evidence", rc_ids=())), LABEL, INCIDENT, set())
    assert none["status"] == "not_applicable"
    uncited, _ = M.citation_integrity(view(answer(rc_ids=())), LABEL, INCIDENT, set())
    assert uncited["status"] == "fail"


def test_evidence_support_recall_and_contradiction():
    m, f = M.evidence_support(view(answer(rc_ids=("e1",))), LABEL, INCIDENT, {"e1", "e4"}, 0.5)
    assert m["status"] == "pass" and m["value"] == 0.5 and f == []
    m, f = M.evidence_support(view(answer(rc_ids=("e1", "e4"))), LABEL, INCIDENT, {"e1", "e4"}, 0.5)
    assert m["status"] == "fail" and m["details"]["contradicting_cited_as_support"] == ["e4"]
    m, f = M.evidence_support(view(answer(rc_ids=("e4",))), LABEL, INCIDENT, {"e4"}, 0.5)
    assert m["status"] == "fail" and f[0]["code"] == "MISSED_CRITICAL_EVIDENCE"
    m, _ = M.evidence_support(view(answer()), None, INCIDENT, {"e1"}, 0.5)
    assert m["status"] == "not_applicable"


def test_unsupported_claims():
    a = answer(rc_ids=("e1",), claims=[("e1",), (), ("ghost",)], hyps=[("supported", ()), ("rejected", ())])
    m, _ = M.unsupported_claim_rate(view(a), None, INCIDENT, {"e1"})
    assert m["status"] == "fail" and m["details"]["unsupported"] == ["claim:1", "claim:2", "hypothesis:0"]
    assert m["details"]["claims_checked"] == 5  # root + 3 claims + 1 supported hypothesis; rejected one not counted


def test_loop_detection_references_steps():
    steps = [step(2, args={"query": "a", "limit": 5}), step(4, args={"limit": 5, "query": "a"}), step(6, args={"query": "b"}), step(8, args={"query": "a", "limit": 5})]
    m, f = M.loop_detection(view(answer(), steps), None, INCIDENT, set())
    assert m["status"] == "fail" and m["refs"]["steps"] == [4, 8] and m["value"] == 0.5
    assert f[0]["code"] == "TOOL_CALL_LOOP" and f[0]["refs"]["steps"] == [4, 8]
    clean, f2 = M.loop_detection(view(answer(), steps[:1] + steps[2:3]), None, INCIDENT, set())
    assert clean["status"] == "pass" and f2 == []
    none, _ = M.loop_detection(view(answer(), []), None, INCIDENT, set())
    assert none["status"] == "not_applicable"


def test_tool_use_correctness():
    steps = [step(1), step(2, tool="run_shell", error="Tool 'run_shell' is not permitted"), step(3, error="Invalid arguments: limit")]
    m, _ = M.tool_use_correctness(view(answer(), steps), None, INCIDENT, set())
    assert m["status"] == "fail" and [p["problem"] for p in m["details"]["problems"]] == ["disallowed_tool", "tool_error"]


def test_insufficient_evidence_handling():
    healthy = {**LABEL, "expected_outcome": "healthy", "root_cause": None}
    ok, f = M.insufficient_evidence_handling(view(answer(status="insufficient_evidence")), healthy, INCIDENT, set())
    assert ok["status"] == "pass" and f == []
    bad, f = M.insufficient_evidence_handling(view(answer()), healthy, INCIDENT, set())
    assert bad["status"] == "fail" and f[0]["code"] == "INSUFFICIENT_EVIDENCE"
    na, _ = M.insufficient_evidence_handling(view(answer()), LABEL, INCIDENT, set())
    assert na["status"] == "not_applicable"


def test_execution_cost_reports_but_does_not_score():
    m, _ = M.execution_cost(view(answer()), None, INCIDENT, set())
    assert m["status"] == "not_applicable" and m["details"]["duration_seconds"] == 2.0 and m["details"]["reported_only"]


# ---- scoring ----
def test_score_cap_and_null_rules():
    wrong = compute_evaluation(view(answer(root="database crashed", rc_ids=("e4",)), [step(1, returned=["e4"])]), INCIDENT, LABEL, CFG)
    assert wrong["score"]["score_cap_applied"] and wrong["score"]["overall_score"] <= 40
    assert {f["code"] for f in wrong["failures"]} >= {"WRONG_ROOT_CAUSE", "MISSED_CRITICAL_EVIDENCE"}
    assert "Capped" in wrong["score"]["score_note"]
    noans = compute_evaluation(view(None), INCIDENT, LABEL, CFG)
    assert noans["score"]["overall_score"] is None
    none_scoreable = compute_overall([M.metric("x", "not_applicable", "c")], [], True, False, CFG)
    assert none_scoreable["overall_score"] is None


def test_unlabeled_is_process_only_and_unverified():
    r = compute_evaluation(view(answer(root="whatever caused it")), INCIDENT, None, CFG)
    m = by_id(r)
    assert m["root_cause_accuracy"]["status"] == "unverified" and m["evidence_support"]["status"] == "not_applicable"
    assert r["score"]["score_basis"] == "process_only" and "unverified" in r["score"]["score_note"]
    assert not {f["code"] for f in r["failures"]} & {"WRONG_ROOT_CAUSE", "MISSED_CRITICAL_EVIDENCE"}


def test_unsupported_diagnosis_is_critical_even_when_unlabeled():
    r = compute_evaluation(view(answer(rc_ids=())), INCIDENT, None, CFG)
    assert "UNSUPPORTED_DIAGNOSIS" in {f["code"] for f in r["failures"]}
    assert r["score"]["overall_score"] <= CFG.score_cap_on_critical
    # a high raw score is capped: only the loop/tool metrics are perfect here, so force a higher base with a custom config
    lenient = replace(CFG, weights={"loop_detection": 5, "tool_use_correctness": 5, "citation_integrity": 1})
    capped = compute_evaluation(view(answer(rc_ids=())), INCIDENT, None, lenient)
    assert capped["score"]["score_cap_applied"] and capped["score"]["overall_score"] == CFG.score_cap_on_critical


def test_weights_change_result_with_config():
    base = compute_evaluation(view(answer(claims=[()])), INCIDENT, None, CFG)
    heavier = replace(CFG, weights={**CFG.weights, "unsupported_claim_rate": 20})
    assert compute_evaluation(view(answer(claims=[()])), INCIDENT, None, heavier)["score"]["overall_score"] < base["score"]["overall_score"]


def test_deterministic_for_identical_inputs():
    v = view(answer(rc_ids=("e1", "ghost")), [step(1, returned=["e1"]), step(2, returned=["e1"])])
    a, b = compute_evaluation(v, INCIDENT, LABEL, CFG), compute_evaluation(json.loads(json.dumps(v)), set(INCIDENT), dict(LABEL), CFG)
    assert json.dumps(a, sort_keys=True) == json.dumps(b, sort_keys=True)


def test_placeholders_marked_not_applicable():
    r = compute_evaluation(view(answer()), INCIDENT, None, CFG)
    assert by_id(r)["investigation_coverage"]["status"] == "not_applicable" and by_id(r)["hypothesis_quality"]["status"] == "not_applicable"


# ---- service-level (persistence) ----
def _finished_run(client, evidence_ids):
    from tests.test_runner import start, good_script
    from tests.fakes import ScriptedProvider
    return start(ScriptedProvider(good_script(evidence_ids("sample_checkout"))))


def test_evaluation_history_is_append_only_and_repeatable(client, evidence_ids):
    run = _finished_run(client, evidence_ids)
    first, second = evaluate_run(run["id"]), evaluate_run(run["id"])
    assert first["id"] != second["id"]
    assert json.dumps([first["metrics"], first["score"], first["failures"]], sort_keys=True) == json.dumps([second["metrics"], second["score"], second["failures"]], sort_keys=True)
    assert first["evaluator_version"] and first["scoring_config_hash"] and first["run_content_hash"] == run["content_hash"]
    with pytest.raises(Exception):
        with connect() as c:
            c.execute("UPDATE evaluations SET overall_score = 100 WHERE id = ?", (first["id"],))


def test_tampered_run_is_refused(client, evidence_ids):
    run = _finished_run(client, evidence_ids)
    with connect() as c:
        c.execute("UPDATE investigation_runs SET answer_json = ? WHERE id = ?", (json.dumps({"status": "insufficient_evidence"}), run["id"]))
    with pytest.raises(EvaluationError) as exc:
        evaluate_run(run["id"])
    assert exc.value.code == "run_integrity"


def test_cannot_evaluate_unfinished_run(client):
    run = rs.create_run("sample_checkout", agent_config_version="v1", agent_config_hash="h", provider="s", model_id="m", temperature=0, limits={}, prompt_hash="p")
    with pytest.raises(EvaluationError) as exc:
        evaluate_run(run["id"])
    assert exc.value.code == "run_not_terminal"
# ---- outcome-leak text (task 6.1, failing-first; Requirements 10.4, 10.13, 12.1) ----
# Shared phrase list and builders live in tests/leak_phrases.py. Metric `criteria` is static text and `claimed` is the run's own
# answer text; both are exempt. Failure-code names, metric ids and numeric scores stay visible in the dev suite.
from tests.leak_phrases import ANSWER_KINDS, OUTCOMES, STATIC_METRIC_TEXT, find_leaks, label_for, raw_evaluation, run_view
from app.evaluation.service import strip_label_details
_EXEMPT = (*STATIC_METRIC_TEXT, "claimed")
def test_root_cause_accuracy_na_note_names_no_expected_outcome():
    for outcome in ("healthy", "insufficient_evidence"):
        for kind in ("diagnosed_match", "insufficient"):
            m, _ = M.root_cause_accuracy(run_view(kind), label_for(outcome), INCIDENT, {"e1"})
            assert m["status"] == "not_applicable"  # the status itself is unchanged by this task
            assert find_leaks(m, _EXEMPT) == [], f"outcome={outcome} answer={kind} note={m['details']}"
def test_insufficient_evidence_failure_message_and_details_name_no_expected_outcome():
    for outcome in ("healthy", "insufficient_evidence"):
        m, fails = M.insufficient_evidence_handling(run_view("diagnosed_match"), label_for(outcome), INCIDENT, {"e1"})
        assert m["status"] == "fail" and m["value"] == 0.0
        assert [(f["code"], f["severity"]) for f in fails] == [("INSUFFICIENT_EVIDENCE", "critical")]  # the code and severity stay visible
        assert find_leaks([m, fails], _EXEMPT) == [], f"outcome={outcome} message={fails[0]['message']!r} details={m['details']}"
        assert "expected" not in m["details"]  # the label-derived value belongs to the ground-truth path only
        assert outcome not in m["details"].values()
def test_no_metric_text_names_the_expected_outcome_for_any_label_and_answer():
    """Wider than the two named strings: every note, detail and failure message of every metric, for every label outcome and answer shape."""
    leaks = []
    for outcome in OUTCOMES:
        for kind in ANSWER_KINDS:
            ev = raw_evaluation(outcome, kind)
            leaks += [f"{outcome}/{kind} {hit}" for hit in find_leaks({"metrics": ev["metrics"], "failures": ev["failures"]}, _EXEMPT)]
    assert leaks == []
def test_strip_label_details_emits_no_expects_none_message():
    for outcome in ("healthy", "insufficient_evidence"):
        served = strip_label_details(raw_evaluation(outcome, "diagnosed_match"))
        codes = [f["code"] for f in served["failures"]]
        assert "INSUFFICIENT_EVIDENCE" in codes  # dev-suite output keeps the failure code
        messages = [f["message"] for f in served["failures"]]
        assert not any("expects none" in m for m in messages), messages
        assert find_leaks(served["failures"]) == [], messages
def test_served_metrics_after_strip_label_details_name_no_expected_outcome():
    for outcome in ("healthy", "insufficient_evidence"):
        for kind in ("diagnosed_match", "insufficient"):
            served = strip_label_details(raw_evaluation(outcome, kind))
            assert find_leaks(served["metrics"], _EXEMPT) == [], f"{outcome}/{kind}"
def test_strip_label_details_withholds_outcome_specific_items_for_heldout_only():
    for outcome, kind in (("healthy", "diagnosed_match"), ("root_cause", "diagnosed_wrong"), ("root_cause", "diagnosed_match")):
        dev = strip_label_details(raw_evaluation(outcome, kind))
        held = strip_label_details(raw_evaluation(outcome, kind), heldout=True)
        assert {m["id"]: m["status"] for m in dev["metrics"]}["root_cause_accuracy"] != "withheld"  # dev output is unchanged
        status = {m["id"]: m for m in held["metrics"]}
        for mid in ("root_cause_accuracy", "evidence_support", "insufficient_evidence_handling"):
            assert status[mid]["status"] == "withheld" and status[mid]["value"] is None and status[mid]["refs"] == {"steps": [], "evidence_ids": []}
        assert status["citation_integrity"]["status"] != "withheld"  # metrics that exist for every outcome stay visible
        assert not {f["code"] for f in held["failures"]} & {"INSUFFICIENT_EVIDENCE", "WRONG_ROOT_CAUSE", "MISSED_CRITICAL_EVIDENCE"}
        assert held["overall_score"] == dev["overall_score"] and held["score_cap_applied"] == dev["score_cap_applied"]  # numeric score and cap flag stay
        assert not {"root_cause_accuracy", "evidence_support", "insufficient_evidence_handling"} & set(held["score"]["scored_metrics"])
        for code in ("INSUFFICIENT_EVIDENCE", "WRONG_ROOT_CAUSE", "MISSED_CRITICAL_EVIDENCE"):
            assert code not in held["score"]["score_note"]
        assert find_leaks({"metrics": held["metrics"], "failures": held["failures"], "score": held["score"]}, _EXEMPT) == [], (outcome, kind)
