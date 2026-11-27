import pytest
from app import runs_store as rs
from app.store import initialize
from tests.fakes import ScriptedProvider, final, tool


def run_and_wait(client, incident, provider, use_provider):
    use_provider(provider)
    r = client.post(f"/api/incidents/{incident}/investigations")
    assert r.status_code == 202, r.text
    run = client.get(f"/api/investigations/{r.json()['id']}").json()
    assert run["status"] != "queued"  # TestClient completes background tasks before returning
    return run


def checkout_good(ids):
    return ScriptedProvider([tool("search_evidence", {"query": "pool"}),
                             final(status="diagnosed", root_cause="payment-api connection pool exhaustion", root_cause_evidence_ids=[ids[2], ids[3]],
                                   claims=[{"text": "pool wait timeouts", "evidence_ids": [ids[3]]}], confidence=0.8)])


def evaluate(client, run_id):
    r = client.post(f"/api/investigations/{run_id}/evaluations")
    assert r.status_code == 201, r.text
    return client.get(f"/api/evaluations/{r.json()['id']}").json()


def test_no_provider_gives_503_and_health_reason(client):
    assert client.get("/health").json()["ai_investigator_available"] is False
    r = client.post("/api/incidents/sample_checkout/investigations")
    assert r.status_code == 503 and "INCIDENTIQ_MODEL" in r.json()["detail"]
    assert client.get("/api/incidents/sample_checkout/investigations").json()["items"] == []  # nothing fabricated
    assert client.get("/api/incidents").status_code == 200  # browsing still works


def test_404s_and_validation(client, use_provider):
    use_provider(ScriptedProvider([]))
    assert client.post("/api/incidents/missing/investigations").status_code == 404
    for path in ("/api/investigations/x", "/api/investigations/x/steps", "/api/investigations/x/evaluations", "/api/evaluations/x", "/api/evidence/x"):
        assert client.get(path).status_code == 404, path
    assert client.post("/api/investigations/x/cancel").status_code == 404
    assert client.post("/api/investigations/x/evaluations").status_code == 404


def test_second_start_while_active_is_409(client, use_provider):
    use_provider(ScriptedProvider([]))
    rs.create_run("sample_checkout", agent_config_version="v1", agent_config_hash="h", provider="s", model_id="m", temperature=0, limits={}, prompt_hash="p")
    assert client.post("/api/incidents/sample_checkout/investigations").status_code == 409


def test_labeled_correct_run_end_to_end(client, evidence_ids, use_provider):
    ids = evidence_ids("sample_checkout")
    run = run_and_wait(client, "sample_checkout", checkout_good(ids), use_provider)
    assert run["status"] == "succeeded" and run["provider"] == "scripted" and run["agent_config_hash"] and run["prompt_hash"]
    assert {c["evidence_id"] for c in run["citations"]} == {ids[2], ids[3]} and all(c["valid"] for c in run["citations"])
    steps = client.get(f"/api/investigations/{run['id']}/steps").json()["items"]
    assert steps[1]["tool_name"] == "search_evidence"
    ev = evaluate(client, run["id"])
    m = {x["id"]: x for x in ev["metrics"]}
    assert ev["verification_status"] == "verified" and ev["label_hash"]
    assert m["root_cause_accuracy"]["status"] == "pass" and m["evidence_support"]["status"] == "pass"
    assert ev["failures"] == [] and ev["overall_score"] == 100.0
    assert ev["ground_truth"]["root_cause"] == "payment-api connection-pool exhaustion"
    # citation links resolve
    assert client.get(f"/api/evidence/{ids[2]}").json()["id"] == ids[2]
    listing = client.get("/api/incidents/sample_checkout/investigations").json()["items"][0]
    assert listing["latest_evaluation"]["id"] == ev["id"]


def test_labeled_wrong_diagnosis_is_flagged_and_capped(client, evidence_ids, use_provider):
    ids = evidence_ids("sample_checkout")
    p = ScriptedProvider([tool("get_evidence", {"evidence_id": ids[6]}),
                          final(status="diagnosed", root_cause="The database server crashed", root_cause_evidence_ids=[ids[6]], confidence=0.9)])
    run = run_and_wait(client, "sample_checkout", p, use_provider)
    ev = evaluate(client, run["id"])
    codes = {f["code"] for f in ev["failures"]}
    assert {"WRONG_ROOT_CAUSE", "MISSED_CRITICAL_EVIDENCE"} <= codes
    assert ev["score_cap_applied"] and ev["overall_score"] <= 40
    m = {x["id"]: x for x in ev["metrics"]}
    assert m["evidence_support"]["details"]["contradicting_cited_as_support"] == [ids[6]]


def test_healthy_and_insufficient_cases(client, evidence_ids, use_provider):
    ids = evidence_ids("ctrl_healthy")
    wrong = ScriptedProvider([tool("search_evidence", {"level": "WARN"}),
                              final(status="diagnosed", root_cause="backup caused latency outage", root_cause_evidence_ids=[ids[2]])])
    ev = evaluate(client, run_and_wait(client, "ctrl_healthy", wrong, use_provider)["id"])
    assert "INSUFFICIENT_EVIDENCE" in {f["code"] for f in ev["failures"]} and ev["overall_score"] <= 40
    right = ScriptedProvider([tool("list_services", {}), final(status="insufficient_evidence", summary="transient alert, no failure")])
    ev = evaluate(client, run_and_wait(client, "ctrl_healthy", right, use_provider)["id"])
    assert ev["failures"] == [] and {m["id"]: m for m in ev["metrics"]}["insufficient_evidence_handling"]["status"] == "pass"
    ev = evaluate(client, run_and_wait(client, "ctrl_insufficient", ScriptedProvider([final(status="insufficient_evidence")]), use_provider)["id"])
    assert ev["verification_status"] == "verified" and ev["failures"] == []


def test_misleading_case_correct_diagnosis(client, evidence_ids, use_provider):
    ids = evidence_ids("ctrl_misleading")
    p = ScriptedProvider([tool("search_evidence", {"service": "inventory-api", "level": "ERROR"}),
                          final(status="diagnosed", root_cause="Expired TLS certificate on inventory-api's supplier feed connection", root_cause_evidence_ids=[ids[3], ids[4]],
                                hypotheses=[{"statement": "disk pressure", "stance": "rejected", "evidence_ids": []}])])
    ev = evaluate(client, run_and_wait(client, "ctrl_misleading", p, use_provider)["id"])
    assert {m["id"]: m for m in ev["metrics"]}["root_cause_accuracy"]["status"] == "pass" and ev["failures"] == []


def test_unlabeled_upload_is_unverified_with_no_verdict(client, upload_unlabeled, use_provider):
    inc = upload_unlabeled()
    ids = {r["source_line"]: r["id"] for r in client.get(f"/api/incidents/{inc}/evidence").json()["items"]}
    p = ScriptedProvider([tool("search_evidence", {"service": "orders"}),
                          final(status="diagnosed", root_cause="inventory is slow", root_cause_evidence_ids=[ids[1]])])
    ev = evaluate(client, run_and_wait(client, inc, p, use_provider)["id"])
    m = {x["id"]: x for x in ev["metrics"]}
    assert ev["verification_status"] == "unverified" and ev["label_hash"] is None and "ground_truth" not in ev
    assert m["root_cause_accuracy"]["status"] == "unverified" and m["root_cause_accuracy"]["value"] is None
    assert ev["score"]["score_basis"] == "process_only"
    assert not {f["code"] for f in ev["failures"]} & {"WRONG_ROOT_CAUSE"}


def test_failed_run_has_no_score_and_is_not_a_pass(client, use_provider):
    run = run_and_wait(client, "sample_checkout", ScriptedProvider([tool("list_services", {}), RuntimeError("x")]), use_provider)
    assert run["status"] == "failed"
    ev = evaluate(client, run["id"])
    assert ev["overall_score"] is None and ev["score"]["score_note"].startswith("Run produced no answer")


def test_evaluate_unfinished_is_409_and_cancel_flow(client, use_provider):
    use_provider(ScriptedProvider([]))
    run = rs.create_run("sample_checkout", agent_config_version="v1", agent_config_hash="h", provider="s", model_id="m", temperature=0, limits={}, prompt_hash="p")
    assert client.post(f"/api/investigations/{run['id']}/evaluations").status_code == 409
    assert client.post(f"/api/investigations/{run['id']}/cancel").json() == {"state": "cancelled"}
    assert client.post(f"/api/investigations/{run['id']}/cancel").status_code == 409


def test_everything_survives_restart(client, evidence_ids, use_provider):
    run = run_and_wait(client, "sample_checkout", checkout_good(evidence_ids("sample_checkout")), use_provider)
    ev = evaluate(client, run["id"])
    initialize()
    assert rs.recover_interrupted() == 0
    assert client.get(f"/api/investigations/{run['id']}").json()["content_hash"] == run["content_hash"]
    assert client.get(f"/api/evaluations/{ev['id']}").json()["metrics"] == ev["metrics"]
    second = client.post(f"/api/investigations/{run['id']}/evaluations").json()
    history = client.get(f"/api/investigations/{run['id']}/evaluations").json()["items"]
    assert [h["id"] for h in history][0] == second["id"] and len(history) == 2


def test_second_run_allowed_after_first_finishes(client, evidence_ids, use_provider):
    ids = evidence_ids("sample_checkout")
    a = run_and_wait(client, "sample_checkout", checkout_good(ids), use_provider)
    b = run_and_wait(client, "sample_checkout", checkout_good(ids), use_provider)
    assert a["id"] != b["id"]
    assert len(client.get("/api/incidents/sample_checkout/investigations").json()["items"]) == 2
