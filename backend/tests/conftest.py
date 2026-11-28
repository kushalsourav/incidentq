import json
import shutil
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from app.api_investigations import provider_source
from app.main import app
from app.store import connect

REPO = Path(__file__).resolve().parents[2]
UNLABELED_FIXTURE = b'{"timestamp":"2026-11-20T10:00:00Z","service":"orders","level":"ERROR","message":"upstream 503 from inventory"}\n{"timestamp":"2026-11-20T10:01:00Z","service":"orders","level":"ERROR","message":"queue depth rising"}\n{"timestamp":"2026-11-20T10:02:00Z","service":"inventory","level":"WARN","message":"slow responses"}\n'


@pytest.fixture(autouse=True)
def isolated_env(tmp_path, monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_ENV_FILE", str(tmp_path / "no-such.env"))  # never read a developer's real backend/.env in tests
    monkeypatch.setenv("INCIDENTIQ_DB_PATH", str(tmp_path / "test.sqlite"))
    for name in ("INCIDENTIQ_MODEL_PROVIDER", "INCIDENTIQ_MODEL_ID", "INCIDENTIQ_MODEL_API_KEY", "INCIDENTIQ_MODEL_BASE_URL", "INCIDENTIQ_BENCHMARK_DIR",
                 "INCIDENTIQ_MODEL_POLICY", "INCIDENTIQ_MODEL_MAX_RETRIES", "INCIDENTIQ_MODEL_RETRY_MAX_WAIT_S", "INCIDENTIQ_MODEL_VERIFY_TTL_HOURS"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("INCIDENTIQ_MODEL_MIN_INTERVAL_S", "0")  # no request pacing delays in tests (pacing has its own test)
    yield
    app.dependency_overrides.clear()


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture
def use_provider(client):
    def _use(provider):
        from tests.fakes import FakeSource
        app.dependency_overrides[provider_source] = lambda: FakeSource(provider)
        return provider
    return _use


@pytest.fixture
def evidence_ids(client):
    def _ids(incident_id: str) -> dict[int, str]:
        rows = client.get(f"/api/incidents/{incident_id}/evidence").json()["items"]
        return {r["source_line"]: r["id"] for r in rows}
    return _ids


@pytest.fixture
def upload_unlabeled(client):
    def _up(title="Unlabeled upload"):
        r = client.post("/api/incidents/upload", data={"title": title}, files={"file": ("mine.jsonl", UNLABELED_FIXTURE, "application/x-ndjson")})
        assert r.status_code == 201, r.text
        return r.json()["id"]
    return _up


def dump_tables(names=("investigation_runs", "investigation_steps", "investigation_citations", "evidence", "incidents")) -> str:
    with connect() as conn:
        return json.dumps({n: [dict(r) for r in conn.execute(f"SELECT * FROM {n}")] for n in names}, default=str)
