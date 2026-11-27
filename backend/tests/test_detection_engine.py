import ast
import json
import random
from datetime import datetime, timedelta, timezone
from pathlib import Path
import pytest
from app.detection.config import load_detection_config
from app.detection.engine import CORRELATION_STATEMENT, detect
from app.detection.timeseries import TooManyBuckets, bucketize

CFG = load_detection_config()
T0 = datetime(2026, 11, 12, 10, 0, 0, tzinfo=timezone.utc)
_counter = {"n": 0}


def ts(seconds: float) -> str:
    return (T0 + timedelta(seconds=seconds)).strftime("%Y-%m-%dT%H:%M:%SZ")


def ev(seconds, service="svc-a", level="ERROR", message="boom", kind="log", attrs=None, eid=None):
    _counter["n"] += 1
    n = _counter["n"]
    return {"id": eid or f"ev_{n:05d}", "incident_id": "inc", "ts_utc": None if seconds is None else ts(seconds), "service": service, "level": level,
            "message": message, "kind": kind, "attributes": attrs or {}, "source_line": n}


def metric(seconds, name, value, service="svc-a", unit=""):
    return ev(seconds, service=service, level="INFO", message=f"{name}={value}{unit}", kind="metric", attrs={"metric": name, "value": value, "unit": unit})


def rules(result):
    return [a["rule_id"] for a in result["anomalies"]]


# ---- error_burst ----
def test_error_burst_threshold_and_boundary():
    three = [ev(0, "a", message="x1"), ev(150, "b", message="x2"), ev(300, "a", message="x3")]  # exactly 300 s apart: included
    r = detect(three, CFG)
    burst = [a for a in r["anomalies"] if a["rule_id"] == "error_burst" and a["service"] is None]
    assert len(burst) == 1 and burst[0]["score"] == 3 and burst[0]["details"]["min_required"] == 3
    assert not [a for a in detect(three[:2], CFG)["anomalies"] if a["rule_id"] == "error_burst" and a["service"] is None]  # below min
    spread = [ev(0, message="x1"), ev(200, message="x2"), ev(401, message="x3")]
    assert not [a for a in detect(spread, CFG)["anomalies"] if a["rule_id"] == "error_burst" and a["service"] is None]  # no 300 s window holds 3


def test_error_burst_per_service_and_separate_clusters():
    rows = [ev(0, "a", message="m1"), ev(10, "a", message="m2"), ev(2000, "b", message="m3"), ev(2005, "b", message="m4"), ev(2010, "b", message="m5")]
    bursts = [a for a in detect(rows, CFG)["anomalies"] if a["rule_id"] == "error_burst"]
    assert {(a["service"], a["score"]) for a in bursts} == {("a", 2), ("b", 3), (None, 3)}  # incident-wide only for the 3-event cluster


def test_warnings_and_info_are_not_errors():
    rows = [ev(i * 10, level="WARN", message=f"slowish {i}") for i in range(6)] + [ev(5, level="INFO", message="fine")]
    assert "error_burst" not in rules(detect(rows, CFG))


# ---- baseline ----
def test_error_rate_baseline_skipped_without_history_and_reports_why():
    r = detect([ev(0), ev(60, message="b"), ev(120, message="c")], CFG)
    skip = [s for s in r["skipped"] if s["rule_id"] == "error_rate_baseline"]
    assert skip == [{"rule_id": "error_rate_baseline", "reason": "insufficient_history", "observed": 3, "required": 11, "unit": "60s buckets"}]
    assert "error_rate_baseline" not in rules(r)


def test_error_rate_baseline_flags_spike_but_not_steady_noise():
    quiet = [ev(i * 60 + 5, level="INFO", message=f"ok {i}") for i in range(12)] + [ev(i * 60 + 6, message=f"e{i}") for i in (1, 4, 8)]  # 1 error in some buckets
    assert "error_rate_baseline" not in rules(detect(quiet, CFG))
    spike = quiet + [ev(12 * 60 + k, message=f"spike {k}") for k in range(8)]
    r = detect(spike, CFG)
    hit = [a for a in r["anomalies"] if a["rule_id"] == "error_rate_baseline"]
    assert len(hit) == 1 and hit[0]["basis"] == "baseline" and hit[0]["details"]["bucket_count"] == 8 and hit[0]["details"]["baseline_median"] == 0.0
    assert hit[0]["details"]["history_buckets"] == 12 and len(hit[0]["evidence_ids"]) == 8
    small = quiet + [ev(12 * 60 + 1, message="a"), ev(12 * 60 + 2, message="b")]  # 2 < min_count 3
    assert "error_rate_baseline" not in rules(detect(small, CFG))


# ---- repeated_error ----
def test_repeated_error_templates_ignore_numbers_ids_and_quotes():
    rows = [ev(i, "a", message=m) for i, m in enumerate(["Timeout after 5000ms for order 123", "Timeout after 4000ms for order 987", "timeout after 100ms for order 5"])]
    hit = [a for a in detect(rows, CFG)["anomalies"] if a["rule_id"] == "repeated_error"]
    assert len(hit) == 1 and hit[0]["details"]["repeats"] == 3 and hit[0]["service"] == "a"
    two = rows[:2]
    assert "repeated_error" not in rules(detect(two, CFG))
    other_service = [rows[0], {**rows[1], "service": "b"}, rows[2]]
    assert "repeated_error" not in rules(detect(other_service, CFG))
    quoted = [ev(i, message=f"user 'u{i}' denied \"x{i}\"") for i in range(3)]
    assert "repeated_error" in rules(detect(quoted, CFG))


# ---- patterns ----
def test_pattern_families_gate_on_level_and_change_events_are_low_severity():
    rows = [ev(0, level="INFO", message="connection refused (just logging)"), ev(1, "d", level="INFO", message="Deploy v2.1 completed"), ev(2, "e", level="ERROR", message="Out of memory: killed process 42")]
    r = detect(rows, CFG)
    by_rule = {a["rule_id"]: a for a in r["anomalies"]}
    assert "pattern:dependency_failure" not in by_rule  # INFO-level text is not a failure signal
    assert by_rule["pattern:deployment"]["category"] == "change" and by_rule["pattern:deployment"]["severity"] == "low"
    assert by_rule["pattern:resource_exhaustion"]["service"] == "e" and by_rule["pattern:crash_restart"]["severity"] == "high"


def test_pattern_regexes_cover_the_documented_families():
    cases = {"pattern:timeout": "request timed out after 30s", "pattern:resource_exhaustion": "Connection pool wait timeout: all 20 connections occupied",
             "pattern:dependency_failure": "POST /x returned 503", "pattern:crash_restart": "worker exited with code 1", "pattern:auth_tls": "TLS handshake failed: certificate has expired",
             "pattern:latency": "p99 latency 4s"}
    for rule, text in cases.items():
        assert rule in rules(detect([ev(0, level="ERROR", message=text)], CFG)), rule
    assert "pattern:timeout" not in rules(detect([ev(0, level="ERROR", message="all good here")], CFG))
    for text in ("timeout", "time out", "time-out", "Timed out", "deadline exceeded"):
        assert "pattern:timeout" in rules(detect([ev(0, level="WARN", message=text)], CFG)), text


# ---- metrics ----
def test_metric_threshold_runs_and_boundary():
    rows = [metric(i * 60, "cpu_pct", v) for i, v in enumerate([50, 100, 96, 40, 90])]
    hits = [a for a in detect(rows, CFG)["anomalies"] if a["rule_id"] == "metric_threshold"]
    assert [(a["details"]["peak"], a["details"]["points"]) for a in hits] == [(100, 2), (90, 1)]  # 90 is at the threshold
    assert hits[0]["severity"] == "high" and hits[1]["severity"] == "medium"
    assert not [a for a in detect([metric(0, "cpu_pct", 89.9)], CFG)["anomalies"] if a["rule_id"] == "metric_threshold"]
    assert not [a for a in detect([metric(0, "unknown_metric", 1e9)], CFG)["anomalies"] if a["rule_id"] == "metric_threshold"]


def test_metric_baseline_needs_history_and_flags_shift():
    steady = [metric(i * 30, "queue_depth", 10 + (i % 3)) for i in range(12)]
    assert "metric_baseline" not in rules(detect(steady, CFG))
    r = detect(steady + [metric(12 * 30, "queue_depth", 80), metric(13 * 30, "queue_depth", 85)], CFG)
    hit = [a for a in r["anomalies"] if a["rule_id"] == "metric_baseline"]
    assert len(hit) == 1 and hit[0]["details"]["points"] == 2 and hit[0]["basis"] == "baseline"
    few = detect([metric(i, "queue_depth", 10) for i in range(5)] + [metric(6, "queue_depth", 500)], CFG)
    assert "metric_baseline" not in rules(few)
    assert [x for x in few["skipped"] if x["rule_id"] == "metric_baseline"] == [{"rule_id": "metric_baseline", "scope": "svc-a/queue_depth", "reason": "insufficient_history", "observed": 6, "required": 9}]


# ---- correlation ----
def _two_service_rows(gap):
    return [ev(0, "api", level="ERROR", message="Payment timed out"), ev(gap, "db", level="ERROR", message="Connection pool exhausted")]


def test_correlation_groups_services_within_the_window_and_states_it_is_not_causation():
    rows = _two_service_rows(60)
    r = detect(rows, CFG)
    assert len(r["correlations"]) == 1
    g = r["correlations"][0]
    assert g["services"] == ["api", "db"] and g["basis"] == ["time_proximity"] and g["statement"] == CORRELATION_STATEMENT
    assert g["earliest_signal_anomaly_id"] in g["anomaly_ids"] and [t["at"] for t in g["timeline"]] == sorted(t["at"] for t in g["timeline"])
    assert detect(rows, CFG)["correlations"][0]["id"] == g["id"]  # stable id


def test_correlation_requires_two_services_and_respects_the_gap():
    assert detect(_two_service_rows(500), CFG)["correlations"] == []  # beyond 120 s
    same = [ev(0, "api", message="Payment timed out"), ev(30, "api", message="Connection refused")]
    assert detect(same, CFG)["correlations"] == []
    assert detect(_two_service_rows(120), CFG)["correlations"]  # exactly at the window edge links


def test_correlation_by_shared_identifier_across_distant_anomalies_and_untimed():
    far = [ev(0, "api", message="Payment timed out", attrs={"trace_id": "t-1"}), ev(5000, "db", message="Connection pool exhausted", attrs={"trace_id": "t-1"})]
    g = detect(far, CFG)["correlations"]
    assert len(g) == 1 and "shared_trace_id" in g[0]["basis"]
    untimed = [ev(None, "api", message="Payment timed out", attrs={"request_id": "r9"}), ev(None, "db", message="Connection pool exhausted", attrs={"request_id": "r9"})]
    r = detect(untimed, CFG)
    assert r["counts"]["untimed"] == 2 and len(r["correlations"]) == 1 and r["correlations"][0]["basis"] == ["shared_request_id"]
    assert r["correlations"][0]["window_start"] is None
    nolink = [ev(None, "api", message="Payment timed out"), ev(None, "db", message="Connection pool exhausted")]
    assert detect(nolink, CFG)["correlations"] == []


def test_preceding_change_is_reported_without_becoming_the_earliest_signal():
    rows = [ev(0, "api", level="INFO", message="Deploy v2 completed"), ev(60, "db", message="Connection pool exhausted"), ev(100, "api", message="Payment timed out")]
    g = detect(rows, CFG)["correlations"][0]
    anomalies = {a["id"]: a for a in detect(rows, CFG)["anomalies"]}
    assert anomalies[g["earliest_signal_anomaly_id"]]["category"] != "change"
    assert [anomalies[i]["category"] for i in g["preceding_change_anomaly_ids"]] == ["change"]


# ---- integrity, determinism, wording ----
def _realistic():
    rows = [ev(0, "api", level="INFO", message="Deploy v1 completed")]
    rows += [ev(60 + i, "api", message=f"Payment timed out after {i}ms") for i in range(4)]
    rows += [ev(90 + i, "db", message=f"Connection pool exhausted ({i})") for i in range(3)]
    rows += [metric(100 + i * 10, "cpu_pct", 91 + i, "db") for i in range(3)]
    return rows


def test_every_anomaly_cites_real_evidence():
    rows = _realistic()
    ids = {r["id"] for r in rows}
    r = detect(rows, CFG)
    assert r["anomalies"]
    for a in r["anomalies"]:
        assert 1 <= len(a["evidence_ids"]) <= 20 and set(a["evidence_ids"]) <= ids and a["evidence_total"] >= len(a["evidence_ids"])
    for g in r["correlations"]:
        assert set(g["anomaly_ids"]) <= {a["id"] for a in r["anomalies"]}
        for t in g["timeline"]:
            assert set(t["evidence_ids"]) <= ids


def test_evidence_ids_are_capped_but_total_is_reported():
    rows = [ev(i, message=f"Request timed out {i}") for i in range(30)]
    a = [x for x in detect(rows, CFG)["anomalies"] if x["rule_id"] == "pattern:timeout"][0]
    assert len(a["evidence_ids"]) == 20 and a["evidence_total"] == 30


def test_detection_is_deterministic_and_order_independent():
    rows = _realistic()
    first = json.dumps(detect(rows, CFG), sort_keys=True)
    shuffled = rows[:]
    random.Random(7).shuffle(shuffled)
    assert json.dumps(detect(shuffled, CFG), sort_keys=True) == first
    assert json.dumps(detect(json.loads(json.dumps(rows)), CFG), sort_keys=True) == first


def test_output_never_claims_a_cause():
    text = json.dumps(detect(_realistic(), CFG)).lower()
    assert "root cause" not in text and "caused by" not in text and "because" not in text


def test_untimed_evidence_is_counted_and_never_placed_on_a_time_axis():
    rows = [ev(None, message=f"Request timed out {i}") for i in range(4)]
    r = detect(rows, CFG)
    assert r["counts"]["untimed"] == 4 and r["counts"]["timed"] == 0
    assert any(s["rule_id"] == "error_burst" and s["reason"] == "no_timed_severe_events" for s in r["skipped"])
    assert all(a["window_start"] is None for a in r["anomalies"]) and "pattern:timeout" in rules(r)


def test_empty_input_yields_empty_result():
    r = detect([], CFG)
    assert r["anomalies"] == [] and r["correlations"] == [] and r["counts"]["evidence"] == 0


def test_detection_package_does_not_import_evaluator_labels_or_investigator():
    root = Path(__file__).resolve().parents[1] / "app" / "detection"
    banned = ("evaluation", "labels", "investigator", "cases", "benchmark_dir")
    for path in root.glob("*.py"):
        for node in ast.walk(ast.parse(path.read_text())):
            names = [a.name for a in node.names] if isinstance(node, ast.Import) else ([node.module or ""] + [a.name for a in node.names] if isinstance(node, ast.ImportFrom) else [])
            for name in names:
                assert not any(p in banned for p in name.split(".")), f"{path.name} imports {name}"
        assert "ground_truth" not in path.read_text()


# ---- time series ----
def test_bucketize_alignment_zero_fill_services_and_untimed():
    rows = [ev(5, "a", "ERROR"), ev(10, "b", "WARN"), ev(130, "a", "INFO"), ev(None, "a", "ERROR")]
    out = bucketize(rows, 60)
    assert [b["start"] for b in out["buckets"]] == [ts(0), ts(60), ts(120)]
    assert [(b["total"], b["errors"], b["warnings"]) for b in out["buckets"]] == [(2, 1, 1), (0, 0, 0), (1, 0, 0)]
    assert out["untimed_log_events"] == 1 and out["start"] == ts(0) and out["end"] == ts(180)
    svc = {s["service"]: s for s in out["services"]}
    assert svc["a"]["errors"] == [1, 0, 0] and svc["b"]["total"] == [1, 0, 0]


def test_bucketize_metrics_empty_and_limits():
    rows = [metric(0, "cpu_pct", 50, unit="%"), metric(60, "cpu_pct", 97.5, unit="%"), metric(None, "cpu_pct", 1)]
    out = bucketize(rows, 60)
    assert out["buckets"] == [] and out["untimed_metric_points"] == 1
    assert out["metrics"] == [{"service": "svc-a", "metric": "cpu_pct", "unit": "%", "points": [{"at": ts(0), "value": 50, "evidence_id": rows[0]["id"]}, {"at": ts(60), "value": 97.5, "evidence_id": rows[1]["id"]}]}]
    assert bucketize([], 60)["buckets"] == []
    with pytest.raises(TooManyBuckets):
        bucketize([ev(0), ev(3_000_000)], 1)


def test_long_sparse_span_is_bounded_and_reported():
    import time
    rows = [ev(0, message="a"), ev(6 * 365 * 86400, message="b"), ev(6 * 365 * 86400 + 1, message="c")]
    started = time.monotonic()
    r = detect(rows, CFG)
    assert time.monotonic() - started < 2
    skip = [s for s in r["skipped"] if s["rule_id"] == "error_rate_baseline"][0]
    assert skip["reason"] == "span_too_long" and skip["required"] == 2880


def test_large_input_completes_in_bounded_time():
    import time
    rows = [ev(i * 7, f"svc-{i % 5}", level="ERROR" if i % 9 == 0 else "INFO", message=f"request {i} timed out" if i % 9 == 0 else f"ok {i}") for i in range(10000)]
    rows += [metric(i * 30, "cpu_pct", 50 + (i % 7), f"svc-{i % 3}") for i in range(2000)]
    started = time.monotonic()
    r = detect(rows, CFG)
    assert time.monotonic() - started < 10 and r["counts"]["evidence"] == 12000
