"""M5 dataset importers and file formats.

PetShop tests use the committed, unmodified upstream subset in tests/fixtures/petshop (CC-BY-4.0, see NOTICE.md).
Loghub data is not committed; the Loghub tests use FORMAT FIXTURES written for these tests (invented lines in the
documented column layouts), so they test parsing only.
"""
import json
import os
from pathlib import Path
import pytest
from app.datasets import loghub, petshop
from app.evaluation import metrics as M
from app.evaluation.labels import load_label, parse_manifest
from app.ingestion import InvalidEvidence, parse_evidence

FIX = Path(__file__).resolve().parent / "fixtures" / "petshop"
REPO = Path(__file__).resolve().parents[2]


@pytest.fixture
def petshop_env(tmp_path, monkeypatch):
    root = tmp_path / "petshop"
    import shutil
    shutil.copytree(FIX, root)
    monkeypatch.setenv("INCIDENTIQ_BENCHMARK_DIR", os.pathsep.join([str(REPO / "datasets" / "controlled"), str(root / "manifests")]))
    return root


# ---------- PetShop ----------
def test_metrics_csv_parser_reads_wide_format_without_inventing_values():
    recs = petshop.parse_metrics_csv((FIX / "raw/dataset/high_traffic/test/issue_0/metrics.csv").read_bytes())
    assert len(recs) == 1216
    first = next(r for r in recs if r["service"] == "AWSSimpleSystemsManagement_AWS::AWSSimpleSystemsManagement")
    assert first["message"].startswith("latency.Average=0.02094") and first["ts_utc"] == "2023-04-13T15:10:00Z" and first["kind"] == "metric"
    attrs = json.loads(first["attributes"])
    assert attrs["metric"] == "latency.Average" and attrs["unit"] == "" and "tz_assumed" not in attrs  # unix time is UTC; no unit invented
    # the first data cell (169.254.170.2_remote latency.Average, column 2) is empty at 15:10 upstream: no record is invented for it
    assert not any(json.loads(r["attributes"])["column"] == 2 and r["ts_utc"] == "2023-04-13T15:10:00Z" for r in recs)
    import csv as _csv
    rows = list(_csv.reader(open(FIX / "raw/dataset/high_traffic/test/issue_0/metrics.csv")))
    assert len(recs) == sum(1 for row in rows[4:] for cell in row[1:] if cell.strip())  # one record per non-empty cell, no more


@pytest.mark.parametrize("content,msg", [(b"a,b\n1,2\n", "Not a PetShop"), (b"microservice,x\nmetric,latency\nstatistic,Average\nunix_timestamp,\nabc,1\n", "invalid unix timestamp"),
                                         (b"microservice,x\nmetric,latency\nstatistic,Average\nunix_timestamp,\n1681398600,oops\n", "non-numeric")])
def test_metrics_csv_parser_rejects_malformed(content, msg):
    with pytest.raises(InvalidEvidence, match=msg):
        petshop.parse_metrics_csv(content)


def test_import_creates_incidents_with_provenance_and_evaluator_only_manifests(client, petshop_env):
    r = petshop.import_petshop(petshop_env)
    assert sorted(r["created"]) == ["petshop_high_traffic_test_issue_0", "petshop_high_traffic_test_issue_3", "petshop_high_traffic_train_issue_0"] and not r["errors"]
    inc = client.get("/api/incidents/petshop_high_traffic_test_issue_0").json()
    assert inc["source_kind"] == "public-dataset" and inc["title"] == "PetShop high_traffic/test issue_0: PetSite latency anomaly"
    p = inc["provenance"]
    assert p["authentic"] and p["commit"] == petshop.COMMIT and p["license"] == "CC-BY-4.0" and p["path"] == "dataset/high_traffic/test/issue_0" and p["split"] == "heldout"
    label = load_label("petshop_high_traffic_test_issue_0")
    assert label.suite == "petshop" and label.split == "heldout" and label.root_cause.match_policy == "component_only"
    assert label.root_cause.component == "lambdastatusupdater_aws::lambda::function" and "lambdastatusupdater" in label.root_cause.aliases
    assert load_label("petshop_high_traffic_train_issue_0").split == "dev"
    again = petshop.import_petshop(petshop_env)
    assert again["created"] == [] and len(again["skipped"]) == 3  # idempotent


def test_petshop_labels_and_fault_injection_never_reach_public_surfaces(client, petshop_env):
    petshop.import_petshop(petshop_env)
    iid = "petshop_high_traffic_test_issue_0"
    target = json.loads((FIX / "raw/dataset/high_traffic/test/issue_0/target.json").read_text())
    secret_bits = [target["root_cause"]["node"], "lambdastatusupdater", "sleep(500", "cdk deploy", "reproducibility"]
    from app.investigator.tools import ToolRegistry
    reg = ToolRegistry(iid)
    tool_out = json.dumps([reg.execute("search_evidence", {"query": "lambda", "limit": 50}).data, reg.execute("list_services", {}).data])
    public = client.get(f"/api/incidents/{iid}").text + client.get("/api/incidents").text + json.dumps(client.get(f"/api/incidents/{iid}").json()["provenance"])
    for bit in secret_bits[2:]:
        assert bit not in tool_out and bit not in public, bit
    # the root-cause node itself legitimately exists as a service in the metrics (it is one of 41 components),
    # but it is never singled out: titles and provenance do not name it.
    assert target["root_cause"]["node"] not in public
    assert "lambdastatusupdater" in tool_out  # present only because its metrics are real evidence


@pytest.mark.parametrize("text,expected", [
    ("The lambdastatusupdater Lambda function slowed down", True),
    ("Root cause: lambdastatusupdater_AWS::Lambda::Function", True),
    ("This is not lambdastatusupdater; PetSite itself is slow", False),
    ("lambdastatusupdater was ruled out", False),
    ("payforadoption container errors", False),
])
def test_component_only_matching_policy(petshop_env, client, text, expected):
    petshop.import_petshop(petshop_env)
    label = load_label("petshop_high_traffic_test_issue_0")
    assert M.match_root_cause(text, label.root_cause)[0] is expected


def test_evidence_support_is_not_applicable_without_labeled_supporting_evidence():
    from app.evaluation.labels import RootCauseLabel
    label = {"expected_outcome": "root_cause", "root_cause": RootCauseLabel("x", "x", (), (), "component_only"), "supporting": set(), "contradicting": set(), "context": set()}
    run = {"answer": {"status": "diagnosed", "root_cause": "x", "root_cause_evidence_ids": ["e1"], "claims": [], "hypotheses": []}, "steps": []}
    m, fails = M.evidence_support(run, label, {"e1"}, {"e1"}, 0.5)
    assert m["status"] == "not_applicable" and fails == []


def test_petshop_benchmark_suite_and_split(client, petshop_env, use_provider):
    from app.improvement.proposals import labeled_incidents
    petshop.import_petshop(petshop_env)
    assert labeled_incidents("petshop") == ["petshop_high_traffic_test_issue_0", "petshop_high_traffic_test_issue_3", "petshop_high_traffic_train_issue_0"]
    assert labeled_incidents("petshop", "heldout") == ["petshop_high_traffic_test_issue_0", "petshop_high_traffic_test_issue_3"]
    assert labeled_incidents("controlled") == ["ctrl_healthy", "ctrl_insufficient", "ctrl_misleading", "sample_checkout"]
    from tests.fakes import ScriptedProvider
    use_provider(ScriptedProvider([]))
    assert client.post("/api/benchmarks", json={"agent_version": "v1", "suite": "nope"}).status_code == 422
    assert client.post("/api/benchmarks", json={"agent_version": "v1", "suite": "petshop", "split": "x"}).status_code == 422


def test_petshop_manifests_validate_and_are_not_seeded_at_startup(petshop_env, client):
    petshop.import_petshop(petshop_env)
    for m in sorted((petshop_env / "manifests").glob("*_manifest.json")):
        assert parse_manifest(m).kind == "public-dataset"
    from app.cases import seed_controlled_cases
    assert seed_controlled_cases() == []  # petshop manifests are skipped by the controlled seeder


def test_dataset_packages_are_not_imported_by_the_investigator():
    import ast
    for path in (REPO / "backend" / "app" / "investigator").glob("*.py"):
        for node in ast.walk(ast.parse(path.read_text())):
            if isinstance(node, ast.ImportFrom):
                assert "datasets" not in (node.module or ""), path.name


# ---------- Loghub (format fixtures: invented lines in the documented layouts) ----------
FMT = {
    "Apache": "LineId,Time,Level,Content,EventId,EventTemplate\n1,Sun Dec 04 04:47:44 2005,notice,fixture notice line,E2,x\n2,Sun Dec 04 04:47:45 2005,error,fixture error line,E3,y\n",
    "BGL": "LineId,Label,Timestamp,Date,Node,Time,NodeRepeat,Type,Component,Level,Content,EventId,EventTemplate\n"
           "1,-,1117838570,2005.06.03,N1,t,N1,RAS,KERNEL,INFO,fixture info,E1,x\n2,KERNFIXT,1117838575,2005.06.03,N1,t,N1,RAS,KERNEL,FATAL,fixture fatal,E2,y\n",
    "HDFS": "LineId,Date,Time,Pid,Level,Component,Content,EventId,EventTemplate\n1,081109,203615,148,INFO,dfs.DataNode,fixture info,E1,x\n2,081109,203616,148,WARN,dfs.DataNode,fixture warn,E2,y\n",
    "Linux": "LineId,Month,Date,Time,Level,Component,PID,Content,EventId,EventTemplate\n1,Jun,14,15:16:01,hostx,sshd(pam_unix),1,fixture authentication failure,E1,x\n",
    "OpenSSH": "LineId,Date,Day,Time,Component,Pid,Content,EventId,EventTemplate\n1,Dec,10,06:55:46,hostx,1,fixture error: invalid user,E1,x\n",
}


def test_loghub_parsers_per_system():
    a, _ = loghub.parse_structured("Apache", FMT["Apache"].encode())
    assert [r["level"] for r in a] == ["INFO", "ERROR"] and a[0]["ts_utc"] == "2005-12-04T04:47:44Z" and json.loads(a[0]["attributes"])["tz_assumed"] == "UTC"
    b, st = loghub.parse_structured("BGL", FMT["BGL"].encode())
    assert b[0]["ts_utc"] == "2005-06-03T22:42:50Z" and "tz_assumed" not in json.loads(b[0]["attributes"]) and b[1]["level"] == "FATAL"
    assert st["labels_dropped"] == 1 and "KERNFIXT" not in json.dumps(b)  # the label column never reaches evidence
    h, _ = loghub.parse_structured("HDFS", FMT["HDFS"].encode())
    assert h[0]["ts_utc"] == "2008-11-09T20:36:15Z" and h[1]["level"] == "WARN" and h[0]["service"] == "dfs.DataNode"
    for system in ("Linux", "OpenSSH"):
        recs, st = loghub.parse_structured(system, FMT[system].encode())
        attrs = json.loads(recs[0]["attributes"])
        assert recs[0]["ts_utc"] is None and st["untimed"] == 1 and "no year" in attrs["time_note"] and attrs["level_inferred"] is True
    with pytest.raises(InvalidEvidence, match="missing columns"):
        loghub.parse_structured("BGL", b"LineId,Content\n1,x\n")


def test_loghub_import_is_unlabeled_with_provenance(client, tmp_path):
    raw = tmp_path / "loghub" / "raw"
    for system, text in FMT.items():
        (raw / system).mkdir(parents=True)
        (raw / system / f"{system}_2k.log_structured.csv").write_text(text)
    r = loghub.import_loghub(tmp_path / "loghub")
    assert sorted(r["created"]) == ["loghub_apache_2k", "loghub_bgl_2k", "loghub_hdfs_2k", "loghub_linux_2k", "loghub_openssh_2k"]
    inc = client.get("/api/incidents/loghub_bgl_2k").json()
    assert inc["source_kind"] == "public-dataset" and inc["provenance"]["dataset"] == "loghub" and "Label column" in inc["provenance"]["labels_excluded"]
    assert load_label("loghub_bgl_2k") is None  # no root-cause label exists: evaluation stays unverified


# ---------- CSV and OTLP uploads ----------
def test_csv_logs_and_metrics():
    logs = parse_evidence(b"timestamp,service,level,message,region\n2026-11-20T10:00:00Z,api,ERROR,boom token=abc,eu\n2026-11-20T10:01:00Z,api,,warn: slow,eu\n", "x.csv")
    assert [r["level"] for r in logs] == ["ERROR", "WARN"] and "abc" not in logs[0]["message"] and json.loads(logs[0]["attributes"])["region"] == "eu"
    mets = parse_evidence(b"time,host,metric,value,unit\n2026-11-20T10:00:00Z,db,cpu_pct,97,%\n", "m.csv")
    assert mets[0]["kind"] == "metric" and json.loads(mets[0]["attributes"])["value"] == 97.0 and mets[0]["service"] == "db"


@pytest.mark.parametrize("content,msg", [(b"", "empty"), (b"a,b\n1,2\n", "message column"), (b"message,x\nhi\n", "expected 2 columns"),
                                         (b"metric,value\ncpu,abc\n", "numeric"), (b"timestamp,message\nyesterday,x\n", "invalid timestamp")])
def test_csv_errors_name_the_problem(content, msg):
    with pytest.raises(InvalidEvidence, match=msg):
        parse_evidence(content, "bad.csv")


OTLP_TRACE = {"resourceSpans": [
    {"resource": {"attributes": [{"key": "service.name", "value": {"stringValue": "checkout"}}]},
     "scopeSpans": [{"scope": {"name": "x"}, "spans": [
         {"traceId": "5B8EFFF798038103D269B633813FC60C", "spanId": "EEE19B7EC3C1B174", "name": "POST /pay", "kind": 2,
          "startTimeUnixNano": "1700000000000000000", "endTimeUnixNano": "1700000000250000000", "status": {}}]}]},
    {"resource": {"attributes": [{"key": "service.name", "value": {"stringValue": "payment"}}]},
     "scopeSpans": [{"spans": [{"traceId": "5b8efff798038103d269b633813fc60c", "spanId": "eee19b7ec3c1b175", "parentSpanId": "EEE19B7EC3C1B174", "name": "db.query", "kind": 3,
                                "startTimeUnixNano": "1700000000010000000", "endTimeUnixNano": "1700000000240000000", "status": {"code": 2, "message": "pool timeout"},
                                "futureField": {"ignored": True},
                                "events": [{"name": "exception", "attributes": [{"key": "exception.type", "value": {"stringValue": "TimeoutError"}}]}]}]}]}]}
OTLP_METRICS = {"resourceMetrics": [{"resource": {"attributes": [{"key": "service.name", "value": {"stringValue": "db"}}]}, "scopeMetrics": [{"metrics": [
    {"name": "db.connections.used", "unit": "1", "gauge": {"dataPoints": [{"timeUnixNano": "1700000000000000000", "asInt": "20"}]}},
    {"name": "http.server.duration", "unit": "ms", "histogram": {"dataPoints": [{"timeUnixNano": "1700000000000000000", "count": "7", "sum": 900.5}]}},
    {"name": "requests", "sum": {"aggregationTemporality": 2, "isMonotonic": True, "dataPoints": [{"timeUnixNano": "1700000000000000000", "asDouble": 12.5}]}}]}]}]}


def test_otlp_traces_keep_span_ids_status_and_duration():
    recs = parse_evidence(json.dumps(OTLP_TRACE).encode(), "traces.json")
    assert [r["service"] for r in recs] == ["checkout", "payment"] and [r["level"] for r in recs] == ["INFO", "ERROR"] and recs[0]["kind"] == "trace"
    child = json.loads(recs[1]["attributes"])
    assert child["trace_id"] == "5b8efff798038103d269b633813fc60c" and child["parent_span_id"] == "eee19b7ec3c1b174" and child["duration_ms"] == 230.0
    assert "pool timeout" in recs[1]["message"] and "TimeoutError" in recs[1]["message"] and recs[0]["ts_utc"] == "2023-11-14T22:13:20Z"


def test_otlp_metrics_gauge_sum_histogram():
    recs = parse_evidence(json.dumps(OTLP_METRICS).encode(), "metrics.json")
    vals = {json.loads(r["attributes"])["metric"]: json.loads(r["attributes"])["value"] for r in recs}
    assert vals == {"db.connections.used": 20, "requests": 12.5, "http.server.duration.count": 7}


@pytest.mark.parametrize("payload,msg", [
    ({"resourceSpans": [{"scopeSpans": [{"spans": [{"traceId": "zz", "spanId": "01"}]}]}]}, "hex"),
    ({"resourceSpans": [{"scopeSpans": [{"spans": [{"traceId": "5b8efff798038103d269b633813fc60c", "spanId": "eee19b7ec3c1b175", "status": {"code": "STATUS_CODE_ERROR"}}]}]}]}, "integers"),
    ({"resourceSpans": []}, "no spans"),
])
def test_otlp_errors(payload, msg):
    with pytest.raises(InvalidEvidence, match=msg):
        parse_evidence(json.dumps(payload).encode(), "bad.json")


def test_otlp_upload_draws_observed_dependency_in_graph(client):
    r = client.post("/api/incidents/upload", data={"title": "otlp"}, files={"file": ("traces.json", json.dumps(OTLP_TRACE).encode(), "application/json")})
    assert r.status_code == 201, r.text
    g = client.get(f"/api/incidents/{r.json()['id']}/graph").json()
    calls = [e for e in g["edges"] if e["relation"] == "calls"]
    assert [(e["source"], e["target"], e["epistemic"]) for e in calls] == [("svc:checkout", "svc:payment", "observed")]
