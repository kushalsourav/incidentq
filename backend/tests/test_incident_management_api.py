import json
import sqlite3
import pytest
from app import incidents_mgmt as mgmt
from app.store import connect
from tests.fakes import ScriptedProvider, final, tool

METRICS = b"".join(json.dumps(r).encode() + b"\n" for r in (
    [{"timestamp": f"2026-11-20T10:{m:02d}:00Z", "service": "db", "metric": "cpu_pct", "value": v, "unit": "%"} for m, v in enumerate([40, 42, 41, 95, 97, 60])]
    + [{"timestamp": "2026-11-20T10:03:10Z", "service": "api", "level": "ERROR", "message": "Request timed out after 5000ms"}]))


def upload(client, body=b'{"service":"orders","level":"ERROR","message":"upstream 503 from inventory"}\n', title="Upload", name="u.jsonl"):
    r = client.post("/api/incidents/upload", data={"title": title}, files={"file": (name, body, "application/x-ndjson")})
    assert r.status_code == 201, r.text
    return r.json()


def history_kinds(client, incident):
    return [e["kind"] for e in client.get(f"/api/incidents/{incident}/history").json()["items"]]


# ---------- metric ingestion ----------
def test_metric_records_are_ingested_as_metric_evidence(client):
    inc = upload(client, METRICS)["id"]
    rows = client.get(f"/api/incidents/{inc}/evidence").json()["items"]
    metrics = [r for r in rows if r["kind"] == "metric"]
    assert len(metrics) == 6 and metrics[1]["message"] == "cpu_pct=42%" and json.loads(metrics[1]["attributes"]) == {"metric": "cpu_pct", "value": 42, "unit": "%"}
    assert metrics[3]["ts_utc"] == "2026-11-20T10:03:00Z"


@pytest.mark.parametrize("line,fragment", [
    ('{"metric":"cpu_pct","value":true}', "finite numeric"), ('{"metric":"cpu_pct","value":"90"}', "finite numeric"), ('{"metric":"cpu_pct"}', "finite numeric"),
    ('{"metric":"cpu_pct","value":NaN}', "finite numeric"), ('{"metric":"bad name!","value":1}', "metric must be a name"), ('{"metric":"","value":1}', "metric must be a name"),
])
def test_invalid_metric_records_are_rejected_with_the_line(client, line, fragment):
    r = client.post("/api/incidents/upload", data={"title": "x"}, files={"file": ("m.jsonl", f'{{"message":"ok"}}\n{line}\n'.encode(), "application/x-ndjson")})
    assert r.status_code == 422 and "Line 2" in r.json()["detail"] and fragment in r.json()["detail"]


# ---------- detection ----------
def test_detection_run_on_controlled_case_cites_real_evidence_and_is_persisted(client):
    runs = client.get("/api/incidents/sample_checkout/detections").json()["items"]
    assert len(runs) == 1  # automatic run when the case was seeded
    r = client.post("/api/incidents/sample_checkout/detections")
    assert r.status_code == 201
    run = r.json()
    assert run["detector_version"] and run["config_hash"] and run["included_incident_ids"] == ["sample_checkout"] and run["evidence_count"] == 6
    result = run["result"]
    assert result["anomalies"] and result["correlations"] and result["correlations"][0]["services"] == ["payment-api", "checkout-api"]
    assert {s["rule_id"] for s in result["skipped"]} == {"error_rate_baseline"}
    for a in result["anomalies"]:
        for eid in a["evidence_ids"]:
            assert client.get(f"/api/evidence/{eid}").json()["incident_id"] == "sample_checkout"
    assert any(a["rule_id"] == "pattern:timeout" and a["service"] == "checkout-api" for a in result["anomalies"])  # "timed out" is recognized
    assert [x["id"] for x in client.get("/api/incidents/sample_checkout/detections").json()["items"]][0] == run["id"]  # newest first, runs accumulate
    assert client.get(f"/api/detections/{run['id']}").json()["result"] == result
    again = client.post("/api/incidents/sample_checkout/detections").json()
    assert again["id"] != run["id"] and again["result"] == result  # deterministic result, new immutable run
    with pytest.raises(sqlite3.DatabaseError):
        with connect() as c:
            c.execute("UPDATE detection_runs SET anomaly_count = 0")


def test_detection_error_states(client):
    assert client.post("/api/incidents/missing/detections").status_code == 404
    assert client.get("/api/incidents/missing/detections").status_code == 404
    assert client.get("/api/detections/nope").status_code == 404
    assert client.get("/api/incidents/missing/timeseries").status_code == 404


def test_detection_is_automatic_after_upload_and_status_moves_only_for_real_signals(client):
    noisy = upload(client, METRICS, title="Metrics and an error")
    assert noisy["status"] == "detected"  # severe event plus a CPU threshold anomaly
    assert len(client.get(f"/api/incidents/{noisy['id']}/detections").json()["items"]) == 1
    only_change = upload(client, b'{"service":"api","level":"INFO","message":"Deploy v3 completed"}\n', title="Only a deploy")
    assert only_change["status"] == "imported"  # a change event alone does not make an incident
    assert history_kinds(client, only_change["id"]) == ["detection_run", "created"]


def test_metric_threshold_anomaly_end_to_end(client):
    inc = upload(client, METRICS)["id"]
    result = client.get(f"/api/detections/{client.get(f'/api/incidents/{inc}/detections').json()['items'][0]['id']}").json()["result"]
    cpu = [a for a in result["anomalies"] if a["rule_id"] == "metric_threshold"][0]
    assert cpu["details"]["peak"] == 97 and cpu["service"] == "db" and cpu["window_start"] == "2026-11-20T10:03:00Z"
    series = client.get(f"/api/incidents/{inc}/timeseries?bucket_seconds=60").json()
    assert series["metrics"][0]["metric"] == "cpu_pct" and [p["value"] for p in series["metrics"][0]["points"]] == [40, 42, 41, 95, 97, 60]
    assert [b["errors"] for b in series["buckets"]] == [1]


def test_timeseries_validation_and_limits(client):
    assert client.get("/api/incidents/sample_checkout/timeseries?bucket_seconds=0").status_code == 422
    assert client.get("/api/incidents/sample_checkout/timeseries?bucket_seconds=100000").status_code == 422
    assert client.get("/api/incidents/sample_checkout/timeseries?bucket_seconds=1&include_merged=false").status_code == 200
    wide = upload(client, b'{"timestamp":"2020-01-01T00:00:00Z","message":"a"}\n{"timestamp":"2026-01-01T00:00:00Z","message":"b"}\n', title="wide")
    r = client.get(f"/api/incidents/{wide['id']}/timeseries?bucket_seconds=1")
    assert r.status_code == 422 and "maximum is 2000" in r.json()["detail"]
    s = client.get("/api/incidents/sample_checkout/timeseries?bucket_seconds=60").json()
    assert s["start"] == "2026-11-12T10:00:00Z" and len(s["buckets"]) == 6 and s["untimed_log_events"] == 0


def test_untimed_upload_detects_without_time_windows(client):
    inc = upload(client, b"ERROR request timed out\nERROR request timed out again\nINFO fine\n", name="plain.log")["id"]
    result = client.get(f"/api/detections/{client.get(f'/api/incidents/{inc}/detections').json()['items'][0]['id']}").json()["result"]
    assert result["counts"]["untimed"] == 3 and all(a["window_start"] is None for a in result["anomalies"])
    s = client.get(f"/api/incidents/{inc}/timeseries").json()
    assert s["buckets"] == [] and s["untimed_log_events"] == 3


# ---------- lifecycle ----------
def test_status_state_machine_valid_path_and_reopen(client):
    inc = "sample_checkout"
    assert client.get(f"/api/incidents/{inc}").json()["status"] == "detected"
    for status in ("investigating", "diagnosed", "reviewed", "resolved"):
        assert client.post(f"/api/incidents/{inc}/status", json={"status": status, "reason": f"to {status}"}).status_code == 200
    assert client.post(f"/api/incidents/{inc}/status", json={"status": "investigating", "reason": "new evidence"}).status_code == 200  # reopen
    kinds = history_kinds(client, inc)
    assert kinds.count("status_changed") >= 4 and "reopened" in kinds
    assert client.get(f"/api/incidents/{inc}").json()["status"] == "investigating"


@pytest.mark.parametrize("current,target", [("detected", "resolved"), ("detected", "diagnosed"), ("investigating", "resolved"), ("investigating", "reviewed"), ("detected", "detected")])
def test_invalid_transitions_are_rejected_with_allowed_list(client, current, target):
    inc = "sample_checkout"
    path = {"detected": [], "investigating": ["investigating"]}[current]
    for s in path:
        client.post(f"/api/incidents/{inc}/status", json={"status": s})
    r = client.post(f"/api/incidents/{inc}/status", json={"status": target})
    assert r.status_code == 409 and "Allowed:" in r.json()["detail"]
    assert client.get(f"/api/incidents/{inc}").json()["status"] == current


def test_status_input_validation(client):
    for body in ({"status": "merged"}, {"status": "bogus"}, {"status": 5}, {"status": "investigating", "extra": 1}, {}):
        assert client.post("/api/incidents/sample_checkout/status", json=body).status_code == 422
    assert client.post("/api/incidents/missing/status", json={"status": "investigating"}).status_code == 404


def test_diagnosis_does_not_change_incident_status(client, use_provider, evidence_ids):
    ids = evidence_ids("sample_checkout")
    use_provider(ScriptedProvider([tool("search_evidence", {"query": "pool"}), final(status="diagnosed", root_cause="payment-api connection pool exhaustion", root_cause_evidence_ids=[ids[2], ids[3]])]))
    assert client.post("/api/incidents/sample_checkout/investigations").status_code == 202
    assert client.get("/api/incidents/sample_checkout").json()["status"] == "detected"  # never automatic, never implies resolved


def test_severity_services_notes_and_history(client):
    inc = "sample_checkout"
    assert client.post(f"/api/incidents/{inc}/severity", json={"severity": "critical"}).json() == {"severity": "critical"}
    assert client.post(f"/api/incidents/{inc}/severity", json={"severity": "urgent"}).status_code == 422
    assert client.post(f"/api/incidents/{inc}/services", json={"services": [" payment-api ", "checkout-api", "payment-api"]}).json() == {"affected_services": ["payment-api", "checkout-api"]}
    for bad in ([""], ["x" * 101], [1], ["a\x00b"], [f"s{i}" for i in range(21)]):
        assert client.post(f"/api/incidents/{inc}/services", json={"services": bad}).status_code == 422, bad
    assert client.post(f"/api/incidents/{inc}/services", json={"services": "nope"}).status_code == 422
    assert client.post(f"/api/incidents/{inc}/notes", json={"text": "Pool size raised to 40 for test"}).status_code == 201
    for bad in ("", "   ", "x" * 2001, "bell\x07"):
        assert client.post(f"/api/incidents/{inc}/notes", json={"text": bad}).status_code == 422
    detail = client.get(f"/api/incidents/{inc}").json()
    assert detail["severity"] == "critical" and detail["affected_services"] == ["payment-api", "checkout-api"]
    items = client.get(f"/api/incidents/{inc}/history").json()["items"]
    assert [e["kind"] for e in items][:3] == ["note", "services_changed", "severity_changed"]  # newest first
    assert items[0]["actor"] == "local-user" and items[0]["data"] == {"text": "Pool size raised to 40 for test"}
    assert items[2]["data"] == {"from": "high", "to": "critical"}
    with pytest.raises(sqlite3.DatabaseError):
        with connect() as c:
            c.execute("UPDATE incident_events SET kind='x'")


def test_note_limit(client):
    for i in range(mgmt.MAX_NOTES):
        mgmt.add_note("sample_checkout", f"n{i}")
    assert client.post("/api/incidents/sample_checkout/notes", json={"text": "one more"}).status_code == 409


# ---------- merge ----------
def test_merge_links_duplicates_without_moving_evidence(client, use_provider):
    target = upload(client, b'{"timestamp":"2026-11-20T10:00:00Z","service":"orders","level":"ERROR","message":"Request timed out"}\n', title="Target")["id"]
    source = upload(client, b'{"timestamp":"2026-11-20T10:00:30Z","service":"billing","level":"ERROR","message":"Connection pool exhausted"}\n', title="Duplicate alert")["id"]
    before = {i: client.get(f"/api/incidents/{i}/evidence").json()["items"] for i in (target, source)}
    r = client.post(f"/api/incidents/{target}/merge", json={"source_incident_id": source})
    assert r.status_code == 200 and r.json() == {"merged_into": target}
    assert client.get(f"/api/incidents/{source}").json()["status"] == "merged" and client.get(f"/api/incidents/{source}").json()["merged_into"] == target
    assert {i: client.get(f"/api/incidents/{i}/evidence").json()["items"] for i in (target, source)} == before  # nothing moved
    assert "merged_into" in history_kinds(client, source) and "merged_from" in history_kinds(client, target)
    # target detection and time series can include the merged source
    run = client.post(f"/api/incidents/{target}/detections").json()
    assert run["included_incident_ids"] == [target, source] and run["evidence_count"] == 2
    assert any(len(g["services"]) == 2 for g in run["result"]["correlations"])  # the two alerts now correlate
    assert len(client.get(f"/api/incidents/{target}/timeseries?include_merged=true").json()["services"]) == 2
    assert len(client.get(f"/api/incidents/{target}/timeseries").json()["services"]) == 1
    # merged incident is frozen
    use_provider(ScriptedProvider([]))
    assert client.post(f"/api/incidents/{source}/investigations").status_code == 409
    assert client.post(f"/api/incidents/{source}/detections").status_code == 409
    assert client.post(f"/api/incidents/{source}/severity", json={"severity": "low"}).status_code == 409
    assert client.post(f"/api/incidents/{source}/status", json={"status": "investigating"}).status_code == 409


def test_merge_rules(client):
    a = upload(client, title="A")["id"]
    b = upload(client, title="B")["id"]
    c = upload(client, title="C")["id"]
    assert client.post(f"/api/incidents/{a}/merge", json={"source_incident_id": a}).status_code == 422
    assert client.post(f"/api/incidents/{a}/merge", json={"source_incident_id": "missing"}).status_code == 404
    assert client.post("/api/incidents/missing/merge", json={"source_incident_id": a}).status_code == 404
    assert client.post(f"/api/incidents/{a}/merge", json={"source_incident_id": b}).status_code == 200
    assert client.post(f"/api/incidents/{c}/merge", json={"source_incident_id": b}).status_code == 409  # already merged
    assert client.post(f"/api/incidents/{b}/merge", json={"source_incident_id": c}).status_code == 409  # target is merged
    assert client.post(f"/api/incidents/{b}/merge", json={"source_incident_id": a}).status_code == 409  # cycle or merged target
    assert client.post(f"/api/incidents/{c}/merge", json={"source_incident_id": a}).status_code == 200  # a (the target of b) can itself be merged: chain
    run = client.post(f"/api/incidents/{c}/detections").json()
    assert run["included_incident_ids"] == [c, a, b]  # transitive sources


def test_merge_blocked_while_source_has_an_active_investigation(client):
    from app import runs_store as rs
    a, b = upload(client, title="A")["id"], upload(client, title="B")["id"]
    rs.create_run(b, agent_config_version="v1", agent_config_hash="h", provider="s", model_id="m", temperature=0, limits={}, prompt_hash="p")
    r = client.post(f"/api/incidents/{a}/merge", json={"source_incident_id": b})
    assert r.status_code == 409 and "active investigation" in r.json()["detail"]
