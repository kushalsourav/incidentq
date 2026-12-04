"""The five held-out controlled cases as they are seeded and served (Tasks 11.3 controlled part, 11.6).
Uses the real files in datasets/controlled/ and a temporary database (conftest). Nothing touches backend/data.
"""
from __future__ import annotations
import json
import os
import re

import anyio

from tests.fakes import ScriptedProvider, final, tool
from tests.test_mcp_server import _outcome_specific_withheld, _session_calls

HELDOUT = {"hold_a", "hold_b", "hold_c", "hold_d", "hold_e"}
DEV = {"sample_checkout", "ctrl_insufficient", "ctrl_misleading", "ctrl_healthy"}
OUTCOME_WORD = re.compile(r"insufficient|healthy|transient|false alarm|root cause|misleading|decoy", re.IGNORECASE)


from app.catalog import IDS as CATALOG
def test_start_up_seeds_the_four_dev_and_the_five_heldout_incidents_with_neutral_ids_and_titles(client):
    items = client.get("/api/incidents").json()["items"]
    assert {i["id"] for i in items} == CATALOG & (DEV | HELDOUT)  # the product lists only the fixed ten; the rest stay in the database for the benchmarks
    for item in items:
        if item["id"] in HELDOUT:
            assert not OUTCOME_WORD.search(json.dumps(item)), item["id"]  # id, title and every other served field
            assert 5 <= item["event_count"] <= 8
    # the held-out incidents are listed like any other incident (Open question for the public demo snapshot, see the build log)
    assert CATALOG & HELDOUT <= {i["id"] for i in items}
def test_heldout_incident_pages_serve_no_label_field(client):
    for incident in sorted(HELDOUT):
        pages = [client.get(p).text for p in (f"/api/incidents/{incident}", f"/api/incidents/{incident}/evidence")]
        blob = "".join(pages)
        for forbidden in ("ground_truth", "expected_outcome", "mechanism_groups", "heldout", "split", "HELDOUT_SCENARIOS", "stratum", "decoy"):
            assert forbidden not in blob, (incident, forbidden)


def _claim_on_hold_c(client, use_provider, evidence_ids):
    """A wrong answer on an abstention case: the evaluation fails with the outcome-specific code, which a held-out case must not serve."""
    ids = evidence_ids("hold_c")
    use_provider(ScriptedProvider([tool("search_evidence", {}), final(status="diagnosed", root_cause="a dependency timed out", root_cause_evidence_ids=[ids[4]])]))
    run_id = client.post("/api/incidents/hold_c/investigations").json()["id"]
    return client.post(f"/api/investigations/{run_id}/evaluations").json()


def test_heldout_evaluation_is_withheld_by_the_service_and_by_mcp_for_the_real_dataset(client, use_provider, evidence_ids):
    from app.evaluation import service as evaluation_service
    ev = _claim_on_hold_c(client, use_provider, evidence_ids)
    _outcome_specific_withheld(evaluation_service.get_evaluation(ev["id"], include_ground_truth=False))
    _, (evaluation, regressions, incident, listing) = anyio.run(_session_calls, os.environ["INCIDENTIQ_DB_PATH"], [
        ("get_evaluation", {"evaluation_id": ev["id"]}), ("list_regression_failures", {}), ("get_incident", {"incident_id": "hold_c"}), ("list_incidents", {})])
    _outcome_specific_withheld(evaluation)
    assert "INSUFFICIENT_EVIDENCE" not in json.dumps(regressions) and "INSUFFICIENT_EVIDENCE" not in json.dumps(incident)
    held_rows = [row for row in listing if row.get("id") in HELDOUT]
    assert {r["id"] for r in held_rows} == HELDOUT
    for row in held_rows:
        assert not OUTCOME_WORD.search(json.dumps(row)), row["id"]


# --- Public-demo prerequisite A: held-out seeding is skipped in read-only mode and by INCIDENTIQ_SEED_HELDOUT=off (written first, not run) ---
import pytest
from app.cases import seed_controlled_cases, skip_heldout_seeding
from app.improvement.proposals import labeled_incidents
from app.store import initialize, list_incidents


@pytest.fixture(autouse=False)
def clean_modes(monkeypatch):
    for name in ("INCIDENTIQ_READ_ONLY", "INCIDENTIQ_PUBLIC_DEMO", "INCIDENTIQ_SEED_HELDOUT"):
        monkeypatch.delenv(name, raising=False)
    return monkeypatch


def _seed_ids():
    initialize()
    seed_controlled_cases()
    return {i["id"] for i in list_incidents()}


def test_normal_mode_seeds_all_nine_controlled_cases(clean_modes):
    assert not skip_heldout_seeding()
    assert _seed_ids() == DEV | HELDOUT


@pytest.mark.parametrize("env", [{"INCIDENTIQ_READ_ONLY": "on"}, {"INCIDENTIQ_PUBLIC_DEMO": "on"}])
def test_read_only_and_public_demo_seed_only_the_four_dev_cases(clean_modes, env):
    for k, v in env.items():
        clean_modes.setenv(k, v)
    assert skip_heldout_seeding()
    assert _seed_ids() == DEV


@pytest.mark.parametrize("value", ["off", "OFF", "0", "false", "no"])
def test_seed_heldout_off_skips_heldout_in_normal_mode(clean_modes, value):
    clean_modes.setenv("INCIDENTIQ_SEED_HELDOUT", value)
    assert _seed_ids() == DEV


@pytest.mark.parametrize("value", ["on", "1", ""])
def test_seed_heldout_other_values_keep_the_default(clean_modes, value):
    clean_modes.setenv("INCIDENTIQ_SEED_HELDOUT", value)
    assert _seed_ids() == DEV | HELDOUT


def test_seed_heldout_on_cannot_override_read_only(clean_modes):
    clean_modes.setenv("INCIDENTIQ_READ_ONLY", "on")
    clean_modes.setenv("INCIDENTIQ_SEED_HELDOUT", "on")
    assert _seed_ids() == DEV


def test_existing_heldout_incidents_are_not_deleted_when_seeding_is_skipped(clean_modes):
    assert _seed_ids() == DEV | HELDOUT
    clean_modes.setenv("INCIDENTIQ_PUBLIC_DEMO", "on")
    seed_controlled_cases()  # seeding never deletes
    assert {i["id"] for i in list_incidents()} == DEV | HELDOUT


def test_benchmark_selection_tolerates_absent_heldout_incidents(clean_modes):
    clean_modes.setenv("INCIDENTIQ_PUBLIC_DEMO", "on")
    _seed_ids()
    assert set(labeled_incidents("controlled", "heldout")) == set()  # manifests exist, incidents do not: skipped, no error
    assert set(labeled_incidents("controlled", "dev")) == DEV
    assert set(labeled_incidents("controlled")) == DEV


@pytest.fixture
def public_demo_client(clean_modes):
    from fastapi.testclient import TestClient
    from app.main import app
    clean_modes.setenv("INCIDENTIQ_PUBLIC_DEMO", "on")  # set before the app starts: lifespan seeds at start-up
    with TestClient(app) as c:
        yield c


def test_public_demo_start_up_serves_no_heldout_incident(public_demo_client):
    items = public_demo_client.get("/api/incidents").json()["items"]
    assert {i["id"] for i in items} == CATALOG & DEV
    assert public_demo_client.get("/api/incidents/hold_a").status_code == 404
    assert public_demo_client.post("/api/benchmarks", json={}).status_code == 403  # benchmarks cannot start in read-only mode
