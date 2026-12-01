"""Structure evidence: the dataset's component graph stored as untimed evidence rows (kind `structure`), the backfill for
incidents imported before these rows existed, the changed `component_neighbors` result, and the neighbours of the
new kind (search, services, ranking, detection, time series, knowledge graph)."""
from __future__ import annotations
import json
import os
import re
import shutil
from pathlib import Path
import pytest
from app.datasets import petshop
from app.detection.config import load_detection_config
from app.detection.engine import detect
from app.detection.service import load_rows
from app.detection.timeseries import bucketize
from app.investigator.tools import ToolRegistry
from app.store import connect
from tests.fakes import ScriptedProvider, final, tool
REPO = Path(__file__).resolve().parents[2]
FIX = Path(__file__).resolve().parent / "fixtures" / "petshop"
TEST0, TEST3, TRAIN0 = "petshop_high_traffic_test_issue_0", "petshop_high_traffic_test_issue_3", "petshop_high_traffic_train_issue_0"
COMMITTED_GRAPH = REPO / "datasets" / "public" / "petshop_graphs" / "high_traffic.csv"
@pytest.fixture
def root(client, tmp_path, monkeypatch):
    r = tmp_path / "petshop"
    shutil.copytree(FIX, r)
    monkeypatch.setenv("INCIDENTIQ_BENCHMARK_DIR", os.pathsep.join([str(REPO / "datasets" / "controlled"), str(r / "manifests")]))
    monkeypatch.setenv("INCIDENTIQ_PETSHOP_DIR", str(r))
    return r
@pytest.fixture
def imported(root):
    petshop.import_petshop(root)
    return root
def expected_edges() -> list[list[str]]:
    return petshop.parse_graph_csv(COMMITTED_GRAPH.read_bytes())["edges"]
def structure_rows(incident_id: str) -> list[dict]:
    with connect() as c:
        return [dict(r) for r in c.execute("SELECT * FROM evidence WHERE incident_id=? AND kind='structure' ORDER BY source_line", (incident_id,))]
def other_rows(incident_id: str) -> list[tuple]:
    with connect() as c:
        return [tuple(r) for r in c.execute("SELECT * FROM evidence WHERE incident_id=? AND kind!='structure' ORDER BY id", (incident_id,))]
def delete_structure_rows():
    with connect() as c:
        c.execute("DELETE FROM evidence WHERE kind='structure'")
        c.execute("UPDATE incidents SET event_count=(SELECT COUNT(*) FROM evidence WHERE incident_id=incidents.id)")
# ---------- creation at import ----------
def test_import_stores_one_untimed_structure_row_per_recorded_edge(imported):
    edges = expected_edges()
    assert edges
    for iid in (TEST0, TEST3, TRAIN0):
        rows = structure_rows(iid)
        assert len(rows) == len(edges)
        assert [(json.loads(r["attributes"])["source"], json.loads(r["attributes"])["target"]) for r in rows] == [tuple(e) for e in edges]
        for r, (src, dst) in zip(rows, edges):
            assert r["service"] == src and r["level"] == "INFO" and r["ts_utc"] is None and r["timestamp"] is None
            assert r["message"] == f"Recorded dependency: {src} -> {dst} (dataset component graph; structure, not cause)"
            assert json.loads(r["attributes"]) == {"source": src, "target": dst, "scenario": "high_traffic"}
            assert r["source_file"] == "graph.csv" and r["source_alias"] == "file-3"
        with connect() as c:
            n = c.execute("SELECT COUNT(*) FROM evidence WHERE incident_id=?", (iid,)).fetchone()[0]
            assert c.execute("SELECT event_count FROM incidents WHERE id=?", (iid,)).fetchone()[0] == n


def test_structure_rows_are_identical_for_every_incident_of_a_scenario_and_carry_no_label(imported):
    """The rows come from the scenario graph alone: the same edges for a dev and a held-out incident, nothing from the manifests."""
    shape = lambda iid: [(r["service"], r["message"], r["attributes"]) for r in structure_rows(iid)]
    assert shape(TEST0) == shape(TEST3) == shape(TRAIN0)
    blob = json.dumps([structure_rows(TEST0)]).lower()
    for bit in ("root_cause", "ground_truth", "reproducibility", "manifest", "expected_outcome", "aws ssm", "label"):
        assert bit not in blob
    target = json.loads((FIX / "raw/dataset/high_traffic/test/issue_0/target.json").read_text())
    assert target["root_cause"]["node"] not in {r["message"] for r in structure_rows(TEST0)} and "root cause" not in blob


def test_evidence_ids_are_unique_across_incidents_and_stable(imported):
    a, b = structure_rows(TEST0), structure_rows(TEST3)
    assert len({r["id"] for r in a}) == len(a)
    assert not {r["id"] for r in a} & {r["id"] for r in b}
    assert all(re.fullmatch(r"ev_[0-9a-f]{20}", r["id"]) for r in a)
    delete_structure_rows()
    assert petshop.backfill_structure(TEST0, imported) == len(a)
    assert [r["id"] for r in structure_rows(TEST0)] == [r["id"] for r in a]  # same ids as a fresh import
# ---------- backfill ----------
def test_backfill_is_idempotent_and_leaves_existing_rows_and_manifests_alone(imported):
    n = len(expected_edges())
    delete_structure_rows()  # state of an incident imported before structure rows existed
    before_rows = {i: other_rows(i) for i in (TEST0, TEST3, TRAIN0)}
    manifests = {p.name: p.read_bytes() for p in (imported / "manifests").glob("*_manifest.json")}
    first = petshop.backfill_all_structure(imported)
    assert first["incidents"] == 3 and first["total_rows_added"] == 3 * n and set(first["rows_added"].values()) == {n}
    second = petshop.backfill_all_structure(imported)
    assert second["total_rows_added"] == 0
    assert petshop.backfill_structure(TEST0, imported) == 0
    assert len(structure_rows(TEST0)) == n
    assert {i: other_rows(i) for i in before_rows} == before_rows
    assert {p.name: p.read_bytes() for p in (imported / "manifests").glob("*_manifest.json")} == manifests
    with connect() as c:  # event_count follows the stored rows
        assert c.execute("SELECT event_count FROM incidents WHERE id=?", (TEST0,)).fetchone()[0] == len(other_rows(TEST0)) + n


def test_import_again_backfills_existing_incidents_without_duplicates(imported):
    n = len(expected_edges())
    delete_structure_rows()
    r = petshop.import_petshop(imported)
    assert sorted(r["skipped"]) == sorted([TEST0, TEST3, TRAIN0]) and r["structure_rows_backfilled"] == 3 * n
    assert petshop.import_petshop(imported)["structure_rows_backfilled"] == 0
    assert len(structure_rows(TRAIN0)) == n


def test_backfill_ignores_other_incidents_and_missing_graphs(imported):
    from app.ingestion import insert_incident, make_record
    insert_incident("upload", "upload", [make_record(message="x", service="s", source_file="a.log", source_line=1)], incident_id="plain_upload")
    insert_incident("odd path", "public-dataset", [make_record(message="x", service="s", source_file="a.log", source_line=1)], incident_id="odd",
                    provenance={"dataset": "petshop", "path": "dataset/no_such_scenario/test/issue_0"})
    insert_incident("traversal", "public-dataset", [make_record(message="x", service="s", source_file="a.log", source_line=1)], incident_id="odd2",
                    provenance={"dataset": "petshop", "path": "dataset/../../etc/test/issue_0"})
    assert petshop.backfill_structure("plain_upload", imported) == 0
    assert petshop.backfill_structure("odd", imported) == 0 and petshop.backfill_structure("odd2", imported) == 0
    assert petshop.backfill_structure("missing_incident", imported) == 0
    assert petshop.scenario_graph("../x") is None
# ---------- what the new kind does to other readers ----------
def test_structure_rows_do_not_change_detection_or_time_series(imported):
    cfg = load_detection_config()
    with_rows = load_rows([TEST0])
    assert any(r["kind"] == "structure" for r in with_rows)
    without = [r for r in with_rows if r["kind"] != "structure"]
    assert detect(with_rows, cfg) == detect(without, cfg)
    assert bucketize(with_rows, 300) == bucketize(without, 300)


def test_default_listing_puts_structure_rows_after_observations(imported, client):
    page = client.get(f"/api/incidents/{TEST0}/evidence?limit=200").json()["items"]
    assert page and all(r["kind"] != "structure" for r in page)


def test_search_services_and_ranking_treat_structure_as_structure(imported):
    reg = ToolRegistry(TEST0)
    first = reg.execute("search_evidence", {"limit": 50}).data["rows"]
    assert first and all(r["kind"] != "structure" for r in first)  # never crowd out observations
    hit = reg.execute("search_evidence", {"query": "Recorded dependency", "limit": 5})
    assert hit.data["count"] == 5 and all(r["kind"] == "structure" and r["timestamp"] is None for r in hit.data["rows"])
    assert set(hit.evidence_ids) <= {r["id"] for r in structure_rows(TEST0)}
    services = {s["service"]: s for s in reg.execute("list_services", {}).data["services"]}
    with connect() as c:
        observed = {r[0] for r in c.execute("SELECT DISTINCT service FROM evidence WHERE incident_id=? AND kind!='structure'", (TEST0,))}
    assert set(services) == observed  # a component with only structure rows is not listed as having events
    ranked = reg.execute("rank_metric_changes", {"limit": 20})
    with connect() as c:
        metric_ids = {r[0] for r in c.execute("SELECT id FROM evidence WHERE incident_id=? AND kind='metric'", (TEST0,))}
    assert ranked.evidence_ids and set(ranked.evidence_ids) <= metric_ids
    assert all(r["component"] for r in ranked.data["rows"])


def test_knowledge_graph_does_not_fill_with_structure_rows(imported, client):
    r = client.get(f"/api/incidents/{TEST0}/graph")
    assert r.status_code == 200
    assert not [n for n in r.json().get("nodes", []) if n.get("evidence_kind") == "structure"]
# ---------- component_neighbors ----------
def test_neighbors_result_keeps_old_keys_and_adds_citable_ids(imported):
    comp = "PetSite"
    res = ToolRegistry(TEST0).execute("component_neighbors", {"component": comp})
    d = res.data
    assert {"component", "upstream", "downstream", "note", "edges", "evidence_ids"} <= set(d)
    assert d["downstream"] and "not what caused" in d["note"]
    assert res.evidence_ids == d["evidence_ids"] and len(set(d["evidence_ids"])) == len(d["evidence_ids"]) == len(d["edges"])
    by_id = {r["id"]: json.loads(r["attributes"]) for r in structure_rows(TEST0)}
    for e in d["edges"]:
        a = by_id[e["evidence_id"]]
        assert (a["source"], a["target"]) == (e["from"], e["to"]) and comp in (e["from"], e["to"])
    assert {e["to"] for e in d["edges"] if e["from"] == comp} == set(d["downstream"])
    assert {e["from"] for e in d["edges"] if e["to"] == comp} == set(d["upstream"])
    with connect() as c:  # every id returned belongs to this incident
        assert {r[0] for r in c.execute("SELECT id FROM evidence WHERE incident_id=? AND kind='structure'", (TEST0,))} >= set(res.evidence_ids)
    assert ToolRegistry(TEST0).execute("get_evidence", {"evidence_id": d["evidence_ids"][0]}).data["rows"][0]["kind"] == "structure"


def test_neighbors_for_an_incident_without_stored_rows_still_works_with_no_ids(imported):
    delete_structure_rows()
    res = ToolRegistry(TEST0).execute("component_neighbors", {"component": "PetSite"})
    assert res.data["downstream"] and res.data["evidence_ids"] == [] and res.data["edges"] == [] and res.evidence_ids == []


def test_neighbors_never_returns_ids_of_another_incident(imported):
    ids_other = {r["id"] for r in structure_rows(TEST3)}
    res = ToolRegistry(TEST0).execute("component_neighbors", {"component": "PetSite"})
    assert not set(res.evidence_ids) & ids_other


def test_a_run_can_cite_a_structure_row_it_retrieved_and_only_those(imported, client, use_provider):
    comp = "PetSite"
    peek = ToolRegistry(TEST0).execute("component_neighbors", {"component": comp}).data
    cited, not_retrieved = peek["evidence_ids"][0], peek["evidence_ids"][-1]
    use_provider(ScriptedProvider([
        tool("component_neighbors", {"component": comp}),
        final(status="insufficient_evidence", summary="s", root_cause=None, claims=[{"text": "recorded connection", "evidence_ids": [cited]}])]))
    run = client.get(f"/api/investigations/{client.post(f'/api/incidents/{TEST0}/investigations', json={'agent_version': 'v4'}).json()['id']}").json()
    assert run["status"] == "succeeded" and run["citations"] and all(c["valid"] for c in run["citations"])
    # an id listed by a tool in another run's view is still refused when this run never retrieved it
    use_provider(ScriptedProvider([tool("list_services", {}), final(status="insufficient_evidence", summary="s", root_cause=None,
                                                                    claims=[{"text": "c", "evidence_ids": [not_retrieved]}])]))
    run2 = client.get(f"/api/investigations/{client.post(f'/api/incidents/{TEST0}/investigations', json={'agent_version': 'v4'}).json()['id']}").json()
    assert run2["citations"] and not all(c["valid"] for c in run2["citations"])
