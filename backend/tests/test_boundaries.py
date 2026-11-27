"""Ground-truth isolation, secret handling and structural boundary tests."""
import ast
import json
import shutil
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from app.api_investigations import provider_source
from app.main import app
from tests.conftest import dump_tables
from tests.fakes import FakeSource, ScriptedProvider, final, tool

REPO = Path(__file__).resolve().parents[2]
SENTINEL = "CANARY-7f3a91-DO-NOT-LEAK"
PACKAGE = REPO / "backend" / "app" / "investigator"


@pytest.fixture
def canary_client(tmp_path, monkeypatch):
    bench = tmp_path / "bench"
    bench.mkdir()
    shutil.copy(REPO / "datasets" / "controlled" / "case_001.jsonl", bench / "case_001.jsonl")
    manifest = json.loads((REPO / "datasets" / "controlled" / "case_001_manifest.json").read_text())
    manifest["ground_truth"]["root_cause"]["text"] += f" {SENTINEL}"
    manifest["notes"] += f" {SENTINEL}"
    manifest["ground_truth"]["root_cause"]["aliases"].append(SENTINEL.lower())
    (bench / "case_001_manifest.json").write_text(json.dumps(manifest))
    monkeypatch.setenv("INCIDENTIQ_BENCHMARK_DIR", str(bench))
    with TestClient(app) as c:
        yield c


def test_label_canary_never_reaches_investigator_or_public_surface(canary_client, evidence_ids_fn=None):
    client = canary_client
    rows = client.get("/api/incidents/sample_checkout/evidence").json()["items"]
    ids = {r["source_line"]: r["id"] for r in rows}
    provider = ScriptedProvider([tool("search_evidence", {}), tool("list_services", {}, "c2"), tool("service_summary", {"service": "payment-api"}, "c3"),
                                 tool("get_evidence", {"evidence_id": ids[2]}, "c4"),
                                 final(status="diagnosed", root_cause="payment-api connection pool exhaustion", root_cause_evidence_ids=[ids[2], ids[3]])])
    app.dependency_overrides[provider_source] = lambda: FakeSource(provider)
    run_id = client.post("/api/incidents/sample_checkout/investigations").json()["id"]
    pages = [client.get(p).text for p in ("/api/incidents", "/api/incidents/sample_checkout", "/api/incidents/sample_checkout/evidence", "/health",
                                          f"/api/incidents/sample_checkout/investigations", f"/api/investigations/{run_id}", f"/api/investigations/{run_id}/steps", f"/api/evidence/{ids[2]}")]
    assert json.loads(pages[-3])["status"] == "succeeded"
    blob = json.dumps(provider.requests) + "".join(pages) + dump_tables()
    assert SENTINEL not in blob and SENTINEL.lower() not in blob
    for forbidden in ("ground_truth", "expected_outcome", "mechanism_groups", "payment-api connection-pool exhaustion"):
        assert forbidden not in blob, forbidden
    # After the run is saved, the evaluation report (and only it) shows the label.
    ev_id = client.post(f"/api/investigations/{run_id}/evaluations").json()["id"]
    from app.store import connect
    with connect() as c:
        stored = json.dumps([dict(r) for r in c.execute("SELECT * FROM evaluations")])
    assert SENTINEL not in stored  # evaluation rows keep a hash, not label text
    assert SENTINEL in client.get(f"/api/evaluations/{ev_id}").text


def test_investigator_package_does_not_import_evaluator_or_labels():
    banned = ("evaluation", "labels", "cases", "benchmark_dir")
    for path in PACKAGE.glob("*.py"):
        tree = ast.parse(path.read_text())
        for node in ast.walk(tree):
            names = []
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom):
                names = [(node.module or "")] + [a.name for a in node.names]
            for name in names:
                assert not any(part in banned for part in name.split(".")), f"{path.name} imports {name}"
        text = path.read_text()
        assert "datasets" not in text and "_manifest" not in text and "ground_truth" not in text, path.name


def test_agent_config_and_prompt_contain_no_labels():
    text = "".join(p.read_text() for p in (REPO / "backend" / "agent_config").glob("*"))
    for word in ("ground_truth", "expected_outcome", "connection pool", "certificate", "payment-api"):
        assert word not in text.lower()


def test_evaluation_never_imports_into_investigator_direction_is_one_way():
    # metrics.py must stay pure: no I/O or investigator imports
    tree = ast.parse((REPO / "backend" / "app" / "evaluation" / "metrics.py").read_text())
    imported = {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)} | {a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
    assert not any(m and ("investigator" in m or "store" in m or "sqlite3" in m) for m in imported)


def test_api_key_never_stored_or_returned(client, monkeypatch, use_provider):
    secret = "sk-test-SUPER-SECRET-KEY-123"
    monkeypatch.setenv("INCIDENTIQ_MODEL_API_KEY", secret)
    use_provider(ScriptedProvider([tool("list_services", {}), final(status="insufficient_evidence")]))
    r = client.post("/api/incidents/sample_checkout/investigations")
    body = r.text + client.get("/health").text + client.get(f"/api/investigations/{r.json()['id']}/steps").text
    assert secret not in body and secret not in dump_tables()


def test_cors_allows_only_get_and_post():
    cors = next(m for m in app.user_middleware if m.cls.__name__ == "CORSMiddleware")
    assert set(cors.kwargs["allow_methods"]) == {"GET", "POST"}
