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


# --- Task 7.1: public-demo mode (INCIDENTIQ_PUBLIC_DEMO=on) refuses every non-GET route registered on the app (Requirements 14.1, 14.3, 14.6) ---
import json
import re
import shutil
from pathlib import Path
from fastapi.testclient import TestClient
from app.main import app
from app.store import connect
from tests.fakes import ScriptedProvider, final, tool

SAFE = {"GET", "HEAD", "OPTIONS"}
REPO = Path(__file__).resolve().parents[2]


def registered_routes(routes, prefix: str = ""):
    """Yield (path, methods) for every route registered on the app, including routers added with include_router and mounted sub-apps.
    FastAPI wraps an included router in a private `_IncludedRouter`; the walk below only relies on its `effective_route_contexts()`, and
    `test_route_enumeration_matches_the_openapi_schema` fails if a FastAPI upgrade makes the walk miss routes."""
    for r in routes:
        if hasattr(r, "effective_route_contexts"):
            for ctx in r.effective_route_contexts():
                yield prefix + ctx.path, set(getattr(ctx.original_route, "methods", None) or [])
        elif hasattr(r, "routes") and getattr(r, "methods", None) is None:  # starlette Mount / Router
            yield from registered_routes(r.routes, prefix + getattr(r, "path", ""))
        else:
            yield prefix + r.path, set(getattr(r, "methods", None) or [])


def non_get_operations() -> list[tuple[str, str]]:
    return sorted({(m, p) for p, methods in registered_routes(app.routes) for m in methods - SAFE})


def dummy_path(path: str) -> str:
    return re.sub(r"\{[^}]+\}", "dummy", path)


@pytest.fixture
def public_demo(monkeypatch):
    monkeypatch.delenv("INCIDENTIQ_READ_ONLY", raising=False)
    monkeypatch.setenv("INCIDENTIQ_PUBLIC_DEMO", "on")
    monkeypatch.setenv("INCIDENTIQ_SCHEDULER", "on")  # even an explicit request must not start the scheduler
    for name in ("INCIDENTIQ_MODEL_PROVIDER", "INCIDENTIQ_MODEL_ID", "INCIDENTIQ_MODEL_API_KEY", "INCIDENTIQ_MODEL_BASE_URL", "INCIDENTIQ_HIDE_HELDOUT_LABELS"):
        monkeypatch.delenv(name, raising=False)  # no model credentials; INCIDENTIQ_ENV_FILE already points to a nonexistent file (conftest)


def test_route_enumeration_matches_the_openapi_schema():
    """Guards the enumeration itself: every operation FastAPI documents must be in the walked set, so a route cannot hide from the 403 test."""
    documented = {(m.upper(), p) for p, item in app.openapi()["paths"].items() for m in item if m.upper() in {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"}}
    walked = {(m, p) for p, methods in registered_routes(app.routes) for m in methods}
    assert documented <= walked, sorted(documented - walked)
    assert len(non_get_operations()) >= 20, "the route walk found suspiciously few write routes"


def test_every_non_get_route_is_refused_with_403_in_public_demo_mode(public_demo):
    ops = non_get_operations()
    assert ("POST", "/api/benchmarks") in ops and ("POST", "/api/agent-versions/{version}/activate") in ops  # the walk sees the sensitive routes
    with TestClient(app) as c:  # temp database from conftest; no model configured
        def counts():
            with connect() as conn:
                tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
                return {t: conn.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0] for t in tables}
        before = counts()
        not_blocked = []
        for method, path in ops:
            r = c.request(method, dummy_path(path), json={})
            if r.status_code != 403:
                not_blocked.append((method, path, r.status_code))
        assert not_blocked == [], f"write routes reachable in public-demo mode: {not_blocked}"
        assert counts() == before  # refused requests changed nothing
        assert c.get("/health").json()["read_only"] is True


@pytest.mark.parametrize("method", ["PUT", "PATCH", "DELETE", "POST"])
def test_an_unregistered_path_with_a_write_method_is_also_403_in_public_demo_mode(public_demo, method):
    with TestClient(app) as c:
        assert c.request(method, "/api/not-a-route-yet", json={}).status_code == 403


def test_scheduler_stays_off_in_public_demo_mode(public_demo, monkeypatch):
    from app.monitoring import scheduler
    started = []

    async def fake_run_forever(*args, **kwargs):
        started.append(1)
    monkeypatch.setattr(scheduler, "run_forever", fake_run_forever)
    with TestClient(app) as c:
        assert c.get("/health").status_code == 200
    assert scheduler.enabled() is False and started == []


def test_heldout_labels_are_withheld_outside_the_evaluation_report_in_public_demo_mode(monkeypatch, tmp_path):
    """Build a held-out case copy and a saved evaluation while writes are allowed, then serve it in public-demo mode."""
    d = tmp_path / "heldout_controlled"
    shutil.copytree(REPO / "datasets" / "controlled", d)
    manifest = d / "case_004_manifest.json"
    raw = json.loads(manifest.read_text())
    raw["split"] = "heldout"
    manifest.write_text(json.dumps(raw))
    monkeypatch.setenv("INCIDENTIQ_BENCHMARK_DIR", str(d))
    monkeypatch.delenv("INCIDENTIQ_READ_ONLY", raising=False)
    monkeypatch.delenv("INCIDENTIQ_PUBLIC_DEMO", raising=False)
    from app.api_investigations import provider_source
    from tests.fakes import FakeSource
    with TestClient(app) as c:
        rows = c.get("/api/incidents/ctrl_healthy/evidence").json()["items"]
        line2 = {r["source_line"]: r["id"] for r in rows}[2]
        app.dependency_overrides[provider_source] = lambda: FakeSource(ScriptedProvider([tool("search_evidence", {}), final(status="diagnosed", root_cause="backup caused outage", root_cause_evidence_ids=[line2])]))
        run_id = c.post("/api/incidents/ctrl_healthy/investigations").json()["id"]
        ev = c.post(f"/api/investigations/{run_id}/evaluations").json()["id"]
        app.dependency_overrides.clear()
        assert c.get(f"/api/evaluations/{ev}").json()["ground_truth"]["split"] == "heldout"  # writable instance: evaluation report shows the label
        monkeypatch.setenv("INCIDENTIQ_PUBLIC_DEMO", "on")
        hidden = c.get(f"/api/evaluations/{ev}").json()
        assert "ground_truth" not in hidden and "withheld" in hidden["ground_truth_withheld"]
        metrics = {m["id"]: m for m in hidden["metrics"]}.get("insufficient_evidence_handling")
        assert metrics is None or metrics.get("status") in (None, "withheld")
        assert "INSUFFICIENT_EVIDENCE" not in {f["code"] for f in hidden["failures"]}
        for path in (f"/api/investigations/{run_id}/evaluations", f"/api/incidents/ctrl_healthy", "/api/incidents"):
            body = json.dumps(c.get(path).json())
            assert "ground_truth" not in body and "expected_outcome" not in body, path


def test_mcp_server_tool_set_is_read_only():
    import anyio
    from mcp_server import server
    names = {t.name for t in anyio.run(server.mcp.list_tools)}
    assert names == {"list_incidents", "get_incident", "search_evidence", "get_investigation", "get_evaluation", "list_regression_failures", "list_proposals",
                     "get_proposal", "list_agent_versions", "compare_benchmarks"}
    assert all(re.match(r"(get|list|search|compare)_", n) for n in names), names  # no create/run/activate/delete/update tool


# Feature: submission-freeze-readiness, Property 10: Every non-GET route is blocked in public-demo mode (backend). Validates: Requirements 14.1, 14.3
from urllib.parse import quote
from hypothesis import HealthCheck, given, settings, strategies as st

WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"]
PARAM_VALUES = st.text(alphabet=st.characters(blacklist_categories=("Cs",), blacklist_characters="\x00"), min_size=1, max_size=40)  # any id-like value; percent-encoded below so '/' stays one segment
REGISTERED_PATHS = sorted({p for p, _ in registered_routes(app.routes)})
OPERATION_OR_PATH_WITH_ANY_WRITE_METHOD = st.one_of(
    st.sampled_from(non_get_operations()),  # a registered (method, path)
    st.tuples(st.sampled_from(WRITE_METHODS), st.sampled_from(REGISTERED_PATHS)),  # any write method on any registered path
)


def _row_counts():
    with connect() as conn:
        tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
        return {t: conn.execute(f'SELECT COUNT(*) FROM "{t}"').fetchone()[0] for t in tables}


@settings(max_examples=150, deadline=None, suppress_health_check=[HealthCheck.function_scoped_fixture])
@given(op=OPERATION_OR_PATH_WITH_ANY_WRITE_METHOD, data=st.data(), body=st.one_of(st.none(), st.just({}), st.dictionaries(st.text(max_size=8), st.text(max_size=8), max_size=3)))
def test_property_every_non_get_route_is_blocked_in_public_demo_mode(public_demo, op, data, body):
    method, path = op
    filled = re.sub(r"\{[^}]+\}", lambda _m: quote(data.draw(PARAM_VALUES), safe=""), path)
    with TestClient(app) as c:
        before = _row_counts()
        r = c.request(method, filled, json=body)
        assert r.status_code == 403, (method, path, filled, r.status_code)
        assert _row_counts() == before, (method, filled)
