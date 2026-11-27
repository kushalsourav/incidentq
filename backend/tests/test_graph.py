import ast
import json
from pathlib import Path
import pytest
from app.graph.builder import BANNER, LEGEND, RELATIONS, build_graph
from tests.fakes import ScriptedProvider, final, tool

INC = "sample_checkout"


def ev(eid, service, level="ERROR", ts="2026-11-12T10:00:00Z", message="m", attrs=None, line=1):
    return {"id": eid, "incident_id": "inc", "ts_utc": ts, "service": service, "level": level, "message": message, "kind": "log", "attributes": attrs or {}, "source_line": line}


def anomaly(aid, service, evidence_ids, category="errors", start="2026-11-12T10:00:00Z"):
    return {"id": aid, "rule_id": "error_burst", "category": category, "severity": "medium", "service": service, "window_start": start, "window_end": start, "score": 1,
            "summary": f"{aid} summary", "basis": "threshold", "details": {}, "evidence_ids": evidence_ids, "evidence_total": len(evidence_ids)}


def detection(anomalies, groups=()):
    return {"id": "det_1", "result": {"anomalies": anomalies, "correlations": list(groups)}}


def run(answer, citations):
    return {"id": "run_1", "model_id": "m", "answer": answer, "citations": [{"ref": r, "evidence_id": e, "valid": v} for r, e, v in citations]}


def answer(status="diagnosed", root="pool exhaustion", rc=("e1",), hyps=()):
    return {"status": status, "root_cause": root if status == "diagnosed" else None, "root_cause_evidence_ids": list(rc), "confidence": 0.7,
            "hypotheses": [{"statement": s, "stance": st, "evidence_ids": list(ids)} for s, st, ids in hyps], "claims": []}


def edges(g, relation=None):
    return [e for e in g["edges"] if relation is None or e["relation"] == relation]


def node(g, nid):
    return next(n for n in g["nodes"] if n["id"] == nid)


EVIDENCE = [ev("e1", "db", ts="2026-11-12T10:00:00Z", line=1), ev("e2", "api", ts="2026-11-12T10:01:00Z", line=2), ev("e3", "api", level="INFO", ts="2026-11-12T10:02:00Z", line=3)]


def test_evidence_and_services_are_observed_with_provenance():
    g = build_graph({"evidence": EVIDENCE})
    assert {n["kind"] for n in g["nodes"]} == {"service", "evidence"}
    for e in edges(g, "emitted_by"):
        assert e["epistemic"] == "observed" and e["provenance"]["source"] == "evidence" and e["provenance"]["evidence_ids"] == [e["source"][3:]]
    assert g["legend"] == LEGEND and g["banner"] == BANNER


def test_anomalies_cite_evidence_and_correlation_is_correlated_not_causal():
    group = {"id": "cg_1", "anomaly_ids": ["a1", "a2"], "services": ["db", "api"], "window_start": "2026-11-12T10:00:00Z", "basis": ["time_proximity"], "statement": "not causal"}
    g = build_graph({"evidence": EVIDENCE, "detection": detection([anomaly("a1", "db", ["e1"]), anomaly("a2", "api", ["e2"])], [group])})
    assert {(e["source"], e["target"]) for e in edges(g, "cites")} == {("an:a1", "ev:e1"), ("an:a2", "ev:e2")}
    assert all(e["epistemic"] == "observed" and e["provenance"]["id"] == "det_1" for e in edges(g, "cites"))
    assert {e["epistemic"] for e in edges(g, "groups")} == {"correlated"}
    co = edges(g, "co_occurs")
    assert len(co) == 1 and co[0]["source"] == "svc:db" and co[0]["target"] == "svc:api" and co[0]["epistemic"] == "correlated" and "not causal" in co[0]["label"]
    assert not any(e["relation"] not in RELATIONS for e in g["edges"]) and "causes" not in json.dumps(g)


def test_change_anomalies_are_change_nodes():
    g = build_graph({"evidence": EVIDENCE, "detection": detection([anomaly("c1", "api", ["e3"], category="change")])})
    assert node(g, "an:c1")["kind"] == "change"


def test_only_valid_citations_become_inferred_support_edges_and_invalid_are_noted():
    r = run(answer(rc=("e1", "e2"), hyps=[("db down", "rejected", ["e3"]), ("pool", "supported", ["e1"])]),
            [("root_cause", "e1", True), ("root_cause", "e2", False), ("hypothesis:0", "e3", True), ("hypothesis:1", "e1", True)])
    g = build_graph({"evidence": EVIDENCE, "run": r})
    sup = {(e["source"], e["target"]) for e in edges(g, "supports")}
    assert ("dx:run_1", "ev:e1") in sup and ("dx:run_1", "ev:e2") not in sup and ("hyp:run_1:1", "ev:e1") in sup
    assert {(e["source"], e["target"]) for e in edges(g, "contradicts")} == {("hyp:run_1:0", "ev:e3")}
    assert all(e["epistemic"] == "inferred" for e in edges(g) if e["relation"] in ("supports", "contradicts", "proposes"))
    assert any("1 citation(s) in run run_1 were invalid" in n for n in g["notes"])
    assert node(g, "dx:run_1")["assessment"] == "unverified" and node(g, "dx:run_1")["epistemic"] == "inferred"


def test_verified_only_with_labeled_passing_evaluation():
    r = run(answer(), [("root_cause", "e1", True)])
    passed = build_graph({"evidence": EVIDENCE, "run": r, "evaluation": {"id": "eval_1", "verification_status": "verified", "root_cause_accuracy": "pass"}})
    assert node(passed, "dx:run_1")["epistemic"] == "verified" and node(passed, "dx:run_1")["assessment"] == "matched_label"
    assert edges(passed, "supports")[0]["epistemic"] == "verified" and edges(passed, "supports")[0]["provenance"]["evaluation_id"] == "eval_1"
    failed = build_graph({"evidence": EVIDENCE, "run": r, "evaluation": {"id": "eval_2", "verification_status": "verified", "root_cause_accuracy": "fail"}})
    assert node(failed, "dx:run_1")["epistemic"] == "inferred" and node(failed, "dx:run_1")["assessment"] == "contradicted_by_label"
    unlabeled = build_graph({"evidence": EVIDENCE, "run": r, "evaluation": {"id": "eval_3", "verification_status": "unverified", "root_cause_accuracy": "unverified"}})
    assert node(unlabeled, "dx:run_1")["epistemic"] == "inferred" and not any(e["epistemic"] == "verified" for e in unlabeled["edges"])


def test_insufficient_evidence_answer_has_no_diagnosis_node():
    g = build_graph({"evidence": EVIDENCE, "run": run(answer(status="insufficient_evidence", rc=()), [])})
    assert not any(n["kind"] == "diagnosis" for n in g["nodes"])


def test_trace_spans_produce_observed_calls_and_absence_is_noted():
    rows = [ev("s1", "checkout", attrs={"trace_id": "t1", "span_id": "a"}), ev("s2", "payment", attrs={"trace_id": "t1", "span_id": "b", "parent_span_id": "a"}),
            ev("s3", "payment", attrs={"trace_id": "t1", "span_id": "c", "parent_span_id": "b"}), ev("s4", "db", attrs={"parent_span_id": "missing"})]
    g = build_graph({"evidence": rows})
    calls = edges(g, "calls")
    assert [(e["source"], e["target"]) for e in calls] == [("svc:checkout", "svc:payment")]  # same-service child and dangling parent are ignored
    assert calls[0]["epistemic"] == "observed" and calls[0]["provenance"]["evidence_ids"] == ["s1", "s2"] and "t1" in calls[0]["label"]
    assert not any("No span_id" in n for n in g["notes"])
    assert any("No span_id" in n for n in build_graph({"evidence": EVIDENCE})["notes"])


def test_filters_apply_and_are_reported():
    det = detection([anomaly("a1", "db", ["e1"]), anomaly("a2", "api", ["e2"])])
    g = build_graph({"evidence": EVIDENCE, "detection": det}, {"service": "api"})
    assert {n["service"] for n in g["nodes"] if n["kind"] == "evidence"} == {"api"} and "an:a1" not in {n["id"] for n in g["nodes"]}
    assert g["filters"] == {"service": "api"}
    lvl = build_graph({"evidence": EVIDENCE}, {"min_level": "ERROR"})
    assert {n["id"] for n in lvl["nodes"] if n["kind"] == "evidence"} == {"ev:e1", "ev:e2"}
    tw = build_graph({"evidence": EVIDENCE}, {"since": "2026-11-12T10:00:30Z", "until": "2026-11-12T10:01:30Z"})
    assert {n["id"] for n in tw["nodes"] if n["kind"] == "evidence"} == {"ev:e2"}


def test_cap_keeps_cited_rows_and_reports_truncation():
    rows = [ev(f"x{i:03d}", f"s{i % 4}", level="INFO", line=i) for i in range(100)] + [ev("cited", "s9", level="INFO", line=999)]
    g = build_graph({"evidence": rows, "detection": detection([anomaly("a1", "s9", ["cited"])])}, max_evidence_nodes=10)
    shown = {n["id"] for n in g["nodes"] if n["kind"] == "evidence"}
    assert len(shown) == 10 and "ev:cited" in shown and g["counts"]["evidence_truncated"] == 91
    assert len({node(g, i)["service"] for i in shown}) >= 4  # round-robin across services
    assert any("not drawn (cap 10)" in n for n in g["notes"])


def test_deterministic():
    inputs = {"evidence": EVIDENCE, "detection": detection([anomaly("a1", "db", ["e1"])]), "run": run(answer(), [("root_cause", "e1", True)])}
    assert json.dumps(build_graph(inputs), sort_keys=True) == json.dumps(build_graph(json.loads(json.dumps(inputs))), sort_keys=True)


def test_graph_package_imports_no_labels_or_investigator():
    root = Path(__file__).resolve().parents[1] / "app" / "graph"
    for path in root.glob("*.py"):
        for n in ast.walk(ast.parse(path.read_text())):
            names = [a.name for a in n.names] if isinstance(n, ast.Import) else ([n.module or ""] + [a.name for a in n.names] if isinstance(n, ast.ImportFrom) else [])
            for name in names:
                assert not any(p in ("evaluation", "labels", "investigator", "cases", "benchmark_dir") for p in name.split(".")), f"{path.name}: {name}"


# ---------- API ----------
def test_graph_api_on_seeded_case_and_validation(client):
    g = client.get(f"/api/incidents/{INC}/graph").json()
    assert g["sources"]["detection_run_id"] and g["sources"]["run_id"] is None and g["counts"]["evidence_shown"] == 6
    assert any(n["kind"] == "correlation" for n in g["nodes"]) and g["services"] == ["checkout-api", "db", "payment-api"]
    for e in g["edges"]:
        for eid in e["provenance"].get("evidence_ids", []):
            assert client.get(f"/api/evidence/{eid}").status_code == 200
    assert client.get("/api/incidents/missing/graph").status_code == 404
    assert client.get(f"/api/incidents/{INC}/graph?run_id=run_nope").status_code == 404
    assert client.get(f"/api/incidents/{INC}/graph?detection_run_id=det_nope").status_code == 404
    assert client.get(f"/api/incidents/{INC}/graph?since=yesterday").status_code == 422
    assert client.get(f"/api/incidents/{INC}/graph?min_level=LOUD").status_code == 422
    assert client.get(f"/api/incidents/{INC}/graph?max_nodes=1").status_code == 422
    assert client.get(f"/api/incidents/{INC}/graph?service=db").json()["filters"] == {"service": "db"}


def test_graph_shows_real_run_claims_and_verification_after_evaluation(client, use_provider, evidence_ids):
    ids = evidence_ids(INC)
    use_provider(ScriptedProvider([tool("search_evidence", {}), final(status="diagnosed", root_cause="payment-api connection pool exhaustion", root_cause_evidence_ids=[ids[2], ids[3]],
                                                                    hypotheses=[{"statement": "database down", "stance": "rejected", "evidence_ids": [ids[6]]}])]))
    run_id = client.post(f"/api/incidents/{INC}/investigations").json()["id"]
    before = client.get(f"/api/incidents/{INC}/graph").json()
    dx = node(before, f"dx:{run_id}")
    assert dx["epistemic"] == "inferred" and dx["assessment"] == "unverified" and dx["model_id"] == "scripted-model"
    assert {(e["relation"], e["target"]) for e in before["edges"] if e["source"] == f"hyp:{run_id}:0"} == {("contradicts", f"ev:{ids[6]}")}
    client.post(f"/api/investigations/{run_id}/evaluations")
    after = client.get(f"/api/incidents/{INC}/graph").json()
    assert node(after, f"dx:{run_id}")["epistemic"] == "verified" and after["sources"]["evaluation_id"]
    text = json.dumps(after)
    assert "ground_truth" not in text and "mechanism_groups" not in text and "expected_outcome" not in text  # label content never leaves the evaluator
    other = client.post("/api/incidents/upload", data={"title": "o"}, files={"file": ("o.jsonl", b'{"message":"x"}\n', "application/x-ndjson")}).json()["id"]
    assert client.get(f"/api/incidents/{other}/graph?run_id={run_id}").status_code == 404  # run from another incident


def test_timeline_api(client, use_provider, evidence_ids):
    ids = evidence_ids(INC)
    use_provider(ScriptedProvider([tool("search_evidence", {}), final(status="diagnosed", root_cause="pool", root_cause_evidence_ids=[ids[3]])]))
    run_id = client.post(f"/api/incidents/{INC}/investigations").json()["id"]
    client.post(f"/api/investigations/{run_id}/evaluations")
    t = client.get(f"/api/incidents/{INC}/timeline").json()
    types = [i["type"] for i in t["items"]]
    assert {"evidence", "anomaly", "change", "correlation", "investigation", "evaluation"} <= set(types)
    assert [i["at"] for i in t["items"]] == sorted(i["at"] for i in t["items"])
    assert t["note"] == "Order in time is not evidence of causation."
    inv = next(i for i in t["items"] if i["type"] == "investigation")
    assert inv["epistemic"] == "inferred" and inv["run_id"] == run_id
    assert next(i for i in t["items"] if i["type"] == "correlation")["epistemic"] == "correlated"
    assert client.get(f"/api/incidents/{INC}/timeline?limit=2").json()["items"].__len__() == 2
    assert client.get(f"/api/incidents/{INC}/timeline?limit=0").status_code == 422
    untimed = client.post("/api/incidents/upload", data={"title": "u"}, files={"file": ("u.log", b"ERROR timed out\n", "text/plain")}).json()["id"]
    tu = client.get(f"/api/incidents/{untimed}/timeline").json()
    assert tu["total"] == 0 and tu["untimed_total"] >= 1


def test_graph_trace_dependency_from_uploaded_spans(client):
    lines = [{"timestamp": "2026-11-20T10:00:00Z", "service": "checkout", "level": "INFO", "message": "POST /pay", "trace_id": "t9", "span_id": "s1"},
             {"timestamp": "2026-11-20T10:00:01Z", "service": "payment", "level": "ERROR", "message": "pool timeout", "trace_id": "t9", "span_id": "s2", "parent_span_id": "s1"}]
    inc = client.post("/api/incidents/upload", data={"title": "spans"}, files={"file": ("s.jsonl", "\n".join(json.dumps(l) for l in lines).encode(), "application/x-ndjson")}).json()["id"]
    g = client.get(f"/api/incidents/{inc}/graph").json()
    calls = edges(g, "calls")
    assert len(calls) == 1 and calls[0]["source"] == "svc:checkout" and calls[0]["target"] == "svc:payment" and calls[0]["epistemic"] == "observed"
