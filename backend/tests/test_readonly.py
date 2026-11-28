"""Read-only public-demo mode: every non-GET request is refused before reaching a route."""
import pytest


@pytest.fixture
def ro(monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_READ_ONLY", "on")


def test_reads_work_and_health_reports_read_only(client, ro):
    h = client.get("/health").json()
    assert h["read_only"] is True and h["ai_investigator_available"] is False and h["ai_investigator_reason"] == "Read-only demo instance"
    assert client.get("/api/incidents").status_code == 200 and client.get("/api/incidents/sample_checkout/graph").status_code == 200


@pytest.mark.parametrize("method,path", [
    ("POST", "/api/incidents/upload"), ("POST", "/api/incidents/sample_checkout/investigations"), ("POST", "/api/incidents/sample_checkout/detections"),
    ("POST", "/api/incidents/sample_checkout/status"), ("POST", "/api/benchmarks"), ("POST", "/api/agent-versions/v2/activate"),
    ("POST", "/api/sources"), ("POST", "/api/datasets/petshop/import"), ("POST", "/api/notifications/read-all"), ("PUT", "/api/incidents"), ("DELETE", "/api/incidents/sample_checkout"),
])
def test_every_write_is_refused(client, ro, method, path):
    r = client.request(method, path, json={})
    assert r.status_code == 403 and "read-only" in r.json()["detail"]


def test_off_by_default(client):
    assert client.get("/health").json()["read_only"] is False
    assert client.post("/api/incidents/sample_checkout/detections").status_code == 201
