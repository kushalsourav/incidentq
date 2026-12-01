import json
import pytest
from app.investigator.tools import ToolError, ToolRegistry, arguments_hash


def reg(incident="sample_checkout"):
    return ToolRegistry(incident)


def test_search_returns_only_this_incident(client, upload_unlabeled):
    other = upload_unlabeled()
    res = reg("sample_checkout").execute("search_evidence", {"query": "upstream"})
    assert res.data["count"] == 0  # string only exists in the other incident
    assert reg(other).execute("search_evidence", {"query": "upstream"}).data["count"] == 1


def test_search_filters_and_alias_not_file_name(client):
    res = reg().execute("search_evidence", {"service": "checkout-api", "level": "error"})
    assert res.data["count"] == 2
    for row in res.data["rows"]:
        assert row["source"].startswith("file-1:")
        assert "case_001" not in json.dumps(row)
    since = reg().execute("search_evidence", {"since": "2026-11-12T10:03:30Z"})
    assert {r["service"] for r in since.data["rows"]} == {"checkout-api", "db"}


def test_extra_and_foreign_arguments_rejected(client):
    for args in ({"incident_id": "other"}, {"path": "/etc/passwd"}, {"query": "x", "file": "a"}):
        with pytest.raises(ToolError, match="Invalid arguments"):
            reg().execute("search_evidence", args)


def test_unknown_tool_and_bad_shapes(client):
    with pytest.raises(ToolError, match="not permitted"):
        reg().execute("run_shell", {"cmd": "ls"})
    with pytest.raises(ToolError, match="JSON object"):
        reg().execute("search_evidence", ["x"])
    with pytest.raises(ToolError, match="Invalid arguments"):
        reg().execute("search_evidence", {"limit": 51})
    with pytest.raises(ToolError, match="Invalid since"):
        reg().execute("search_evidence", {"since": "yesterday"})


def test_registry_has_no_path_or_incident_parameters(client):
    for schema in reg().schemas():
        props = set(schema["parameters"].get("properties", {}))
        assert not props & {"path", "file", "filename", "incident_id", "command", "cmd"}, schema["name"]
    assert set(reg().names()) == {"search_evidence", "get_evidence", "list_services", "service_summary",
                                  "rank_metric_changes", "compare_windows", "component_neighbors"}  # no allowlist: every tool; a version's allowlist narrows it


def test_get_evidence_cannot_cross_incidents(client, upload_unlabeled, evidence_ids):
    foreign = next(iter(evidence_ids("sample_checkout").values()))
    other = upload_unlabeled()
    with pytest.raises(ToolError, match="No evidence"):
        reg(other).execute("get_evidence", {"evidence_id": foreign})
    assert reg().execute("get_evidence", {"evidence_id": foreign}).evidence_ids == [foreign]


def test_summary_ids_do_not_count_as_retrieved(client):
    res = reg().execute("service_summary", {"service": "checkout-api"})
    assert res.data["events"] == 2 and res.data["severe_evidence_ids"]
    assert res.evidence_ids == []
    with pytest.raises(ToolError, match="No events"):
        reg().execute("service_summary", {"service": "nope"})


def test_list_services(client):
    services = {s["service"]: s for s in reg().execute("list_services", {}).data["services"]}
    assert services["checkout-api"]["errors"] == 2 and services["db"]["errors"] == 0


def test_secrets_in_results_are_redacted(client, upload_unlabeled):
    r = client.post("/api/incidents/upload", data={"title": "s"}, files={"file": ("a.log", b"ERROR something token=abc123 happened\n", "text/plain")})
    res = reg(r.json()["id"]).execute("search_evidence", {})
    assert "abc123" not in json.dumps(res.data)


def test_argument_hash_is_canonical():
    assert arguments_hash("t", {"a": 1, "b": 2}) == arguments_hash("t", {"b": 2, "a": 1})
    assert arguments_hash("t", {"a": 1}) != arguments_hash("u", {"a": 1})
