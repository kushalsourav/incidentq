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


def test_start_up_seeds_the_four_dev_and_the_five_heldout_incidents_with_neutral_ids_and_titles(client):
    items = client.get("/api/incidents").json()["items"]
    assert {i["id"] for i in items} == DEV | HELDOUT
    for item in items:
        if item["id"] in HELDOUT:
            assert not OUTCOME_WORD.search(json.dumps(item)), item["id"]  # id, title and every other served field
            assert 5 <= item["event_count"] <= 8
    # the held-out incidents are listed like any other incident (Open question for the public demo snapshot, see the build log)
    assert HELDOUT <= {i["id"] for i in items}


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
