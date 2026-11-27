import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.ingestion import InvalidEvidence, parse_evidence, redact
from app.main import app


def test_jsonl_redaction():
    content = b'{"timestamp":"2026-11-20T00:00:00Z","service":"api","level":"ERROR","message":"token=topsecret failed"}\n'
    row = parse_evidence(content, "events.jsonl")[0]
    assert "topsecret" not in row["message"]
    assert "[REDACTED]" in row["message"]


def test_invalid_jsonl():
    with pytest.raises(InvalidEvidence):
        parse_evidence(b'{broken}\n', "data.jsonl")


def test_reject_large_file():
    with pytest.raises(InvalidEvidence):
        parse_evidence(b"a" * (2 * 1024 * 1024 + 1), "huge.log")


def test_simple_text_errors():
    entries = parse_evidence(b"hello\nERROR broken\n", "system.log")
    assert len(entries) == 2
    assert entries[1]["level"] == "ERROR"


def test_json_array():
    entries = parse_evidence(b'[{"message":"one"},{"message":"two"}]', "data.json")
    assert [r["message"] for r in entries] == ["one", "two"]


def test_api_roundtrip(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_DB_PATH", str(tmp_path / "test.sqlite"))
    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        assert health.json()["ai_investigator_available"] is False
        assert "INCIDENTIQ_MODEL" in health.json()["ai_investigator_reason"]
        result = client.post("/api/incidents/upload", data={"title": "Imported"}, files={"file": ("source.jsonl", b'{"service":"orders","level":"ERROR","message":"503"}\n', "application/x-ndjson")})
        assert result.status_code == 201, result.text
        incident_id = result.json()["id"]
        assert result.json()["event_count"] == 1
        evidence = client.get(f"/api/incidents/{incident_id}/evidence").json()["items"]
        assert len(evidence) == 1
        assert evidence[0]["message"] == "503"
        assert evidence[0]["id"].startswith("ev_")
        assert client.get(f"/api/incidents/{incident_id}").status_code == 200
        assert client.get("/api/incidents/missing").status_code == 404
