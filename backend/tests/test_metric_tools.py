"""The three metric tools (rank_metric_changes, compare_windows, component_neighbors), the pure analysis behind them,
and v4 label isolation. Synthetic series are test data only; the end-to-end test also uses the committed PetShop fixture."""
from __future__ import annotations
import json
import os
import re
import shutil
from pathlib import Path
import pytest
from app.datasets import petshop
from app.improvement import versions
from app.ingestion import insert_incident, make_record
from app.investigator import tools as tools_mod
from app.investigator.config import CONFIG_DIR, load_config
from app.investigator.metric_analysis import CHANGE_FACTOR_MIN, MAX_RATIO, Point, analyse_series, build_series
from app.investigator.tools import ToolError, ToolRegistry
from app.store import connect
from tests.fakes import ScriptedProvider, final, tool
from tests.test_v3_label_isolation import NGRAM, contains_phrase, identifiers, label_texts, overlapping_ngrams, _root_cause_texts

REPO = Path(__file__).resolve().parents[2]
FIX = Path(__file__).resolve().parent / "fixtures" / "petshop"
NEW_TOOLS = {"rank_metric_changes", "compare_windows", "component_neighbors"}
OLD_TOOLS = {"search_evidence", "get_evidence", "list_services", "service_summary"}
T0 = 1_700_000_000


def _iso(i: int) -> str:
    from datetime import datetime, timezone
    return datetime.fromtimestamp(T0 + 300 * i, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _metric(service: str, metric: str, values: list[float], start: int = 0, line0: int = 0) -> list[dict]:
    return [make_record(message=f"{metric}={v}", service=service, level="INFO", timestamp=_iso(start + i), kind="metric",
                        attributes={"metric": metric, "value": v}, source_file="metrics.csv", source_line=line0 + i + 1)
            for i, v in enumerate(values)]


def make_incident(series: dict, incident_id="synthetic_metrics", provenance=None, source_kind="upload") -> str:
    """series: {(component, metric): [values]}"""
    records, line = [], 0
    for (comp, metric), values in series.items():
        records += _metric(comp, metric, values, line0=line)
        line += 100
    insert_incident("Synthetic metric test case", source_kind, records, incident_id=incident_id, provenance=provenance)
    return incident_id


def ids_in_incident(incident_id: str) -> set[str]:
    with connect() as c:
        return {r[0] for r in c.execute("SELECT id FROM evidence WHERE incident_id=?", (incident_id,))}


def pts(values, ids=None):
    return [Point(ids[i] if ids else f"ev_{i}", _iso(i), float(v)) for i, v in enumerate(values)]


# ---------- pure analysis ----------
def test_rise_baseline_onset_peak_and_ratio():
    c = analyse_series("a", "latency.p99", pts([1, 1, 5, 9, 3]))
    assert c.baseline == 1 and c.onset_point.id == "ev_2" and c.peak_point.id == "ev_3"
    assert c.ratio == 9 and c.direction == "up" and c.changed and [p.id for p in c.baseline_points] == ["ev_0"]


def test_drop_is_ranked_by_its_larger_side_and_flagged_down():
    drop = analyse_series("a", "availability.Average", pts([100, 100, 25, 20, 20]))
    rise = analyse_series("a", "latency.p99", pts([1, 1, 3, 3, 3]))
    assert drop.direction == "down" and drop.ratio == pytest.approx(0.2) and drop.change_factor == pytest.approx(5)
    assert drop.change_factor > rise.change_factor


def test_zero_baseline_and_zero_peak_stay_finite():
    up = analyse_series("a", "requests.Sum", pts([0, 0, 0, 4, 4]))
    down = analyse_series("a", "requests.Sum", pts([80, 80, 0, 0, 0]))
    assert up.ratio == pytest.approx(100) and up.direction == "up"  # 4 / (1% of 4)
    assert down.ratio == pytest.approx(0.01 * 80 / 80) and down.direction == "down"
    for c in (up, down):
        assert 1 / MAX_RATIO <= c.ratio <= MAX_RATIO


def test_flat_all_zero_and_short_series():
    assert analyse_series("a", "m", pts([0, 0, 0, 0])) is None
    assert analyse_series("a", "m", pts([1, 2])) is None
    flat = analyse_series("a", "m", pts([5, 5.1, 4.9, 5.2]))
    assert flat is not None and not flat.changed and flat.change_factor < CHANGE_FACTOR_MIN


def test_baseline_grows_with_series_length_and_input_order_does_not_matter():
    values = [2, 2, 2, 10, 10, 10]
    c = analyse_series("a", "m", list(reversed(pts(values))))
    assert [p.id for p in c.baseline_points] == ["ev_0", "ev_1"] and c.onset_point.id == "ev_3"


def test_peak_tie_resolves_to_the_earliest_point_and_result_is_deterministic():
    a = analyse_series("a", "m", pts([1, 1, 4, 4, 4]))
    b = analyse_series("a", "m", pts([1, 1, 4, 4, 4]))
    assert a == b and a.peak_point.id == "ev_2"


def test_build_series_skips_nonfinite_and_untimed_rows():
    rows = [{"id": "1", "ts": "t1", "service": "s", "metric": "m", "value": 1.0},
            {"id": "2", "ts": None, "service": "s", "metric": "m", "value": 2.0},
            {"id": "3", "ts": "t3", "service": "s", "metric": "m", "value": float("nan")},
            {"id": "4", "ts": "t4", "service": "s", "metric": "m", "value": True}]
    assert [p.id for p in build_series(rows)[("s", "m")]] == ["1"]


# ---------- rank_metric_changes ----------
@pytest.fixture
def incident(client):
    return make_incident({
        ("front", "latency.p99"): [1, 1, 2, 2, 2],           # factor 2, onset index 2
        ("early", "latency.p99"): [1, 6, 6, 6, 6],           # factor 6, onset index 1
        ("late", "latency.p99"): [1, 1, 1, 6, 6],            # factor 6, onset index 3 (ties with early on size)
        ("avail", "availability.Average"): [100, 100, 40, 40, 40],  # a drop: factor 2.5
        ("quiet", "latency.p99"): [3, 3, 3, 3, 3],
        ("short", "latency.p99"): [1, 9],
    })


def test_rank_orders_by_earliest_onset_then_size_and_includes_drops(incident):
    res = ToolRegistry(incident).execute("rank_metric_changes", {})
    rows = res.data["rows"]
    assert [(r["component"], r["direction"]) for r in rows] == [("early", "up"), ("avail", "down"), ("front", "up"), ("late", "up")]
    assert res.data["series_compared"] == 5 and res.data["series_changed"] == 4 and res.data["count"] == 4
    first = rows[0]
    assert set(first) == {"component", "metric", "onset", "baseline", "peak", "peak_at", "ratio", "direction", "points",
                          "baseline_evidence_ids", "onset_evidence_id", "peak_evidence_id"}
    assert first["onset"] == _iso(1) and first["baseline"] == 1 and first["peak"] == 6 and first["ratio"] == 6
    assert rows[1]["ratio"] == pytest.approx(0.4)


def test_rank_ids_are_real_incident_evidence_of_the_points_used(incident):
    res = ToolRegistry(incident).execute("rank_metric_changes", {})
    real = ids_in_incident(incident)
    assert res.evidence_ids and set(res.evidence_ids) <= real
    with connect() as c:
        peak = c.execute("SELECT service, message FROM evidence WHERE id=?", (res.data["rows"][0]["peak_evidence_id"],)).fetchone()
    assert (peak["service"], peak["message"]) == ("early", "latency.p99=6")
    expected = {i for r in res.data["rows"] for i in (*r["baseline_evidence_ids"], r["onset_evidence_id"], r["peak_evidence_id"])}
    assert set(res.evidence_ids) == expected


def test_rank_limit_prefix_and_validation(incident):
    reg = ToolRegistry(incident)
    assert len(reg.execute("rank_metric_changes", {"limit": 2}).data["rows"]) == 2
    only_avail = reg.execute("rank_metric_changes", {"metric_prefix": "availability"}).data
    assert [r["component"] for r in only_avail["rows"]] == ["avail"]
    for bad in ({"limit": 0}, {"limit": 21}, {"incident_id": "x"}, {"path": "/etc/passwd"}):
        with pytest.raises(ToolError, match="Invalid arguments"):
            reg.execute("rank_metric_changes", bad)


def test_rank_is_deterministic_and_scoped_to_its_own_incident(client, incident):
    other = make_incident({("zzz", "latency.p99"): [1, 1, 50, 50, 50]}, incident_id="other_metrics")
    a = ToolRegistry(incident).execute("rank_metric_changes", {}).data
    b = ToolRegistry(incident).execute("rank_metric_changes", {}).data
    assert a == b and "zzz" not in json.dumps(a)
    assert [r["component"] for r in ToolRegistry(other).execute("rank_metric_changes", {}).data["rows"]] == ["zzz"]


def test_rank_on_a_log_only_incident_is_empty_with_a_note(client, upload_unlabeled):
    res = ToolRegistry(upload_unlabeled()).execute("rank_metric_changes", {})
    assert res.data["rows"] == [] and res.evidence_ids == [] and "no metric evidence" in res.data["note"]


def test_size_cap_truncates_rows_and_keeps_ids_of_remaining_rows(client, monkeypatch):
    series = {(f"component_{i:02d}", "latency.p99"): [1, 1, 10 + i, 10 + i, 10 + i] for i in range(15)}
    inc = make_incident(series, incident_id="many_metrics")
    full = ToolRegistry(inc).execute("rank_metric_changes", {"limit": 15})
    assert not full.truncated and len(full.data["rows"]) == 15
    monkeypatch.setattr(tools_mod, "MAX_RESULT_CHARS", 3000)
    cut = ToolRegistry(inc).execute("rank_metric_changes", {"limit": 15})
    assert cut.truncated and 0 < len(cut.data["rows"]) < 15 and cut.data["count"] == len(cut.data["rows"])
    kept = {i for r in cut.data["rows"] for i in (*r["baseline_evidence_ids"], r["onset_evidence_id"], r["peak_evidence_id"])}
    assert set(cut.evidence_ids) == kept and kept <= ids_in_incident(inc)


def test_secrets_in_component_names_are_redacted(client):
    inc = make_incident({("svc token=abc123secret", "latency.p99"): [1, 1, 9, 9, 9]}, incident_id="secret_metrics")
    assert "abc123secret" not in json.dumps(ToolRegistry(inc).execute("rank_metric_changes", {}).data)


# ---------- compare_windows ----------
def test_compare_windows_returns_values_and_ids_for_one_component(incident):
    res = ToolRegistry(incident).execute("compare_windows", {"component": "early"})
    row = res.data["rows"][0]
    assert row["metric"] == "latency.p99" and row["changed"] is True and row["ratio"] == 6 and row["direction"] == "up"
    assert [v["value"] for v in row["values"]] == [1, 6, 6, 6, 6]
    assert {v["evidence_id"] for v in row["values"]} <= set(res.evidence_ids) <= ids_in_incident(incident)
    assert {row["peak_evidence_id"], row["onset_evidence_id"], *row["baseline_evidence_ids"]} <= set(res.evidence_ids)


def test_compare_windows_metric_filter_unchanged_and_short_series(incident):
    reg = ToolRegistry(incident)
    quiet = reg.execute("compare_windows", {"component": "quiet", "metric": "latency"}).data["rows"][0]
    assert quiet["changed"] is False and quiet["onset_evidence_id"] is None
    short = reg.execute("compare_windows", {"component": "short"}).data["rows"][0]
    assert short["changed"] is None and "Not enough readings" in short["note"] and len(short["values"]) == 2


def test_compare_windows_rejects_unknown_component_or_metric_and_extra_args(incident):
    reg = ToolRegistry(incident)
    with pytest.raises(ToolError, match="No metric evidence"):
        reg.execute("compare_windows", {"component": "nope"})
    with pytest.raises(ToolError, match="no metric starting with"):
        reg.execute("compare_windows", {"component": "early", "metric": "requests"})
    with pytest.raises(ToolError, match="Invalid arguments"):
        reg.execute("compare_windows", {"component": "early", "incident_id": "x"})
    with pytest.raises(ToolError, match="Invalid arguments"):
        reg.execute("compare_windows", {})


def test_compare_windows_caps_points_per_series(client):
    inc = make_incident({("long", "latency.p99"): [1] * 4 + [9] * 20}, incident_id="long_metrics")
    res = ToolRegistry(inc).execute("compare_windows", {"component": "long"})
    assert res.truncated and len(res.data["rows"][0]["values"]) == tools_mod.MAX_COMPARE_POINTS and res.data["rows"][0]["points"] == 24


# ---------- component_neighbors ----------
GRAPH = {"nodes": ["front", "api", "db", "lonely"], "edges": [["front", "api"], ["api", "db"], ["front", "db"]]}


def test_neighbors_lists_upstream_and_downstream_from_recorded_edges(incident):
    reg = ToolRegistry(incident, graph_loader=lambda iid: GRAPH if iid == incident else None)
    res = reg.execute("component_neighbors", {"component": "api"})
    assert res.data["upstream"] == ["front"] and res.data["downstream"] == ["db"] and res.evidence_ids == []
    assert "not what caused" in res.data["note"] and "row -> column" in res.data["note"]
    lonely = reg.execute("component_neighbors", {"component": "lonely"}).data
    assert lonely["upstream"] == [] and lonely["downstream"] == []


def test_neighbors_errors_without_graph_or_for_unknown_component(incident):
    with pytest.raises(ToolError, match="no component graph"):
        ToolRegistry(incident, graph_loader=lambda iid: None).execute("component_neighbors", {"component": "api"})
    with pytest.raises(ToolError, match="not in this incident's component graph"):
        ToolRegistry(incident, graph_loader=lambda iid: GRAPH).execute("component_neighbors", {"component": "zzz"})
    # default loader: an uploaded incident has no graph
    with pytest.raises(ToolError, match="no component graph"):
        ToolRegistry(incident).execute("component_neighbors", {"component": "front"})
    for bad in ({"component": "api", "incident_id": "x"}, {"component": "api", "path": "graph.csv"}, {}):
        with pytest.raises(ToolError, match="Invalid arguments"):
            ToolRegistry(incident, graph_loader=lambda iid: GRAPH).execute("component_neighbors", bad)


def test_default_loader_reads_only_the_incidents_own_scenario_graph(client, tmp_path, monkeypatch):
    root = tmp_path / "ps"
    (root / "raw" / "dataset" / "scn_a").mkdir(parents=True)
    (root / "raw" / "dataset" / "scn_a" / "graph.csv").write_text(",x,y\nx,0,1\ny,0,0\n")
    monkeypatch.setenv("INCIDENTIQ_PETSHOP_DIR", str(root))
    inc = make_incident({("x", "latency.p99"): [1, 1, 9, 9, 9]}, incident_id="graph_case", source_kind="public-dataset",
                        provenance={"path": "dataset/scn_a/train/issue_0"})
    res = ToolRegistry(inc).execute("component_neighbors", {"component": "x"})
    assert res.data["downstream"] == ["y"] and res.data["upstream"] == []
    bad = make_incident({("x", "latency.p99"): [1, 1, 9, 9, 9]}, incident_id="graph_bad", source_kind="public-dataset",
                        provenance={"path": "dataset/../../etc/train/issue_0"})
    with pytest.raises(ToolError, match="no component graph"):
        ToolRegistry(bad).execute("component_neighbors", {"component": "x"})


def test_committed_graph_copy_is_the_fallback(client, tmp_path, monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_PETSHOP_DIR", str(tmp_path / "missing"))
    inc = make_incident({("PetSite", "latency.p99"): [1, 1, 9, 9, 9]}, incident_id="fallback_case", source_kind="public-dataset",
                        provenance={"path": "dataset/high_traffic/train/issue_0"})
    res = ToolRegistry(inc).execute("component_neighbors", {"component": "PetSite"})
    assert res.data["downstream"]


# ---------- registry, versions, end to end ----------
def test_registry_exposes_new_tools_without_path_or_incident_parameters(client):
    reg = ToolRegistry("sample_checkout")
    assert set(reg.names()) == OLD_TOOLS | NEW_TOOLS
    for schema in reg.schemas():
        assert not set(schema["parameters"].get("properties", {})) & {"path", "file", "incident_id", "command", "cmd", "scenario"}


@pytest.mark.parametrize("version", ["v1", "v2", "v3"])
def test_older_versions_do_not_get_the_new_tools(client, version):
    cfg = load_config(version)
    assert not set(cfg.tools) & NEW_TOOLS
    assert set(ToolRegistry("sample_checkout", allowlist=list(cfg.tools)).names()) == set(cfg.tools)
    with pytest.raises(ToolError, match="not permitted"):
        ToolRegistry("sample_checkout", allowlist=list(cfg.tools)).execute("rank_metric_changes", {})


def test_v4_config_loads_and_lists_the_tools_and_limits(client):
    cfg = load_config("v4")
    assert set(cfg.tools) == OLD_TOOLS | NEW_TOOLS
    assert (cfg.limits.max_steps, cfg.limits.max_tool_calls, cfg.final_answer_reserve_steps) == (10, 10, 2)
    assert versions.config_for("v4").config_hash == cfg.config_hash


def test_older_agent_files_are_unchanged():
    from tests.test_agent_config import PINNED_FILES
    import hashlib
    for name, expected in PINNED_FILES.items():
        assert hashlib.sha256((CONFIG_DIR / name).read_bytes()).hexdigest() == expected
    assert hashlib.sha256((CONFIG_DIR / "investigator.v3.json").read_bytes()).hexdigest() == "29523ae5a35c9cfef98e386a92d9a0884879558384b3e6ed2b75ac30fbf1be69"


@pytest.fixture
def petshop_incident(client, tmp_path, monkeypatch):
    root = tmp_path / "petshop"
    shutil.copytree(FIX, root)
    monkeypatch.setenv("INCIDENTIQ_BENCHMARK_DIR", os.pathsep.join([str(REPO / "datasets" / "controlled"), str(root / "manifests")]))
    monkeypatch.setenv("INCIDENTIQ_PETSHOP_DIR", str(root))
    petshop.import_petshop(root)
    return "petshop_high_traffic_train_issue_0"


def test_v4_run_on_a_real_fixture_incident_cites_only_ids_the_tools_returned(client, use_provider, petshop_incident):
    from app.investigator.tools import ToolRegistry as R
    peek = R(petshop_incident).execute("rank_metric_changes", {"metric_prefix": "latency", "limit": 5})
    top = peek.data["rows"][0]
    assert top["peak_evidence_id"] in ids_in_incident(petshop_incident)
    use_provider(ScriptedProvider([
        tool("rank_metric_changes", {"metric_prefix": "latency", "limit": 5}),
        final(status="diagnosed", summary="s", root_cause=f"{top['component']} {top['metric']} changed first (metric evidence)",
              root_cause_evidence_ids=[top["peak_evidence_id"]], claims=[{"text": "largest change", "evidence_ids": [top["onset_evidence_id"]]}])]))
    r = client.post(f"/api/incidents/{petshop_incident}/investigations", json={"agent_version": "v4"})
    assert r.status_code == 202, r.text
    run = client.get(f"/api/investigations/{r.json()['id']}").json()
    assert run["status"] == "succeeded" and run["agent_config_version"] == "v4"
    assert run["citations"] and all(c["valid"] for c in run["citations"])
    # an id that was not returned by a tool in the run is still refused
    use_provider(ScriptedProvider([tool("list_services", {}), final(status="diagnosed", summary="s", root_cause="x", root_cause_evidence_ids=[top["peak_evidence_id"]])]))
    run2 = client.get(f"/api/investigations/{client.post(f'/api/incidents/{petshop_incident}/investigations', json={'agent_version': 'v4'}).json()['id']}").json()
    assert not all(c["valid"] for c in run2["citations"])


def test_tool_results_on_an_imported_case_carry_no_label_or_fault_injection_text(petshop_incident):
    target = json.loads((FIX / "raw/dataset/high_traffic/train/issue_0/target.json").read_text())
    reg = ToolRegistry(petshop_incident)
    comp = target["target"]["node"]
    blob = json.dumps([reg.execute("rank_metric_changes", {"limit": 20}).data, reg.execute("compare_windows", {"component": comp}).data,
                       reg.execute("component_neighbors", {"component": comp}).data])
    for bit in ("root_cause", "reproducibility", "ground_truth", "aws ssm", "put-parameter", "manifest", "expected_outcome"):
        assert bit not in blob, bit


# ---------- v4 label isolation (same gates as v3, plus the tool code) ----------
V4_FILES = ["investigator.v4.system.md", "investigator.v4.json"]
TOOL_FILES = [REPO / "backend" / "app" / "investigator" / n for n in ("tools.py", "metric_analysis.py")] + [REPO / "backend" / "app" / "component_graph.py"]


@pytest.mark.parametrize("name", V4_FILES)
def test_v4_has_no_six_word_overlap_with_any_label_text(name):
    overlap = overlapping_ngrams((CONFIG_DIR / name).read_text(), label_texts())
    assert not overlap, f"{name}: {len(overlap)} label n-gram(s) of {NGRAM}+ words appear in the file"


@pytest.mark.parametrize("name", V4_FILES)
def test_v4_has_no_root_cause_text_component_name_or_identifier(name):
    text = (CONFIG_DIR / name).read_text()
    leaked = [p for p in _root_cause_texts() + identifiers() if contains_phrase(text, p)]
    assert not leaked, f"{name}: {len(leaked)} root-cause text(s) or case identifier(s) appear in the file"
    assert not any(i in text for i in identifiers() if re.search(r"[_.]", i)), f"{name}: a raw id or file name appears"
    petshop_nodes = set()
    for target in (FIX / "raw" / "dataset").glob("*/*/issue_*/target.json"):
        raw = json.loads(target.read_text())
        petshop_nodes |= {raw["target"]["node"], raw["root_cause"]["node"]}
    assert not [n for n in petshop_nodes if n.lower() in text.lower()], f"{name}: a PetShop component name appears"
    for word in ("petshop", "petsite", "ground_truth", "expected_outcome", "benchmark", "stub", "proposal"):
        assert word not in text.lower(), f"{name}: contains a forbidden word"


@pytest.mark.parametrize("path", TOOL_FILES, ids=lambda p: p.name)
def test_tool_code_and_descriptions_name_no_label_source(path):
    text = path.read_text().lower()
    for word in ("ground_truth", "_manifest", "manifests", "load_label", "expected_outcome", "app.evaluation", "..evaluation", "target.json"):
        assert word not in text, f"{path.name}: {word}"
    if path.parent.name == "investigator":  # the package itself never imports label code or the benchmark location
        assert not re.search(r"from\s+\.+(evaluation|cases|labels|benchmark_dir)\b", text)
        assert "component_graph" in (REPO / "backend" / "app" / "investigator" / "tools.py").read_text()
    descriptions = json.dumps(ToolRegistry("x").schemas()).lower()
    for word in ("ground_truth", "root_cause", "label", "manifest", "petshop"):
        assert word not in descriptions, word


def test_graph_module_reads_only_graph_files_and_no_label_loader():
    text = (REPO / "backend" / "app" / "component_graph.py").read_text()
    assert text.count("read_bytes()") == 1 and "graph.csv" in text and "petshop_graphs" in text
    assert not re.search(r"manifest|ground_truth|target\.json|metrics\.csv|evaluation", text)
