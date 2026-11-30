"""POST /api/incidents/{id}/investigations: optional explicit agent_version runs a version without activating it (Task 18.3, owner-approved)."""
import shutil
import pytest
from app.improvement import versions
from app.investigator.config import CONFIG_DIR, load_config
from app.store import connect
from tests.fakes import ScriptedProvider, final, tool

URL = "/api/incidents/sample_checkout/investigations"


def script():
    return ScriptedProvider([tool("list_services", {}), final(status="insufficient_evidence", summary="s")])


def run_count() -> int:
    with connect() as conn:
        return conn.execute("SELECT COUNT(*) FROM investigation_runs").fetchone()[0]


def no_activation_trace(client):
    with connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM agent_version_events").fetchone()[0] == 0
        assert conn.execute("SELECT COUNT(*) FROM app_settings WHERE key=?", (versions.ACTIVE_KEY,)).fetchone()[0] == 0
    assert versions.active_version() == "v1"


@pytest.mark.parametrize("version", ["v1", "v2", "v3"])
def test_explicit_version_selects_that_config_without_activating(client, use_provider, version):
    use_provider(script())
    r = client.post(URL, json={"agent_version": version})
    assert r.status_code == 202, r.text
    run = client.get(f"/api/investigations/{r.json()['id']}").json()
    cfg = load_config(version, CONFIG_DIR)
    assert (run["agent_config_version"], run["agent_config_hash"], run["prompt_hash"]) == (version, cfg.config_hash, cfg.prompt_hash)
    assert run["limits"] == cfg.limits.as_dict() and run["status"] == "succeeded"
    no_activation_trace(client)


def test_absent_or_empty_body_uses_the_active_version(client, use_provider):
    use_provider(script())
    v1 = load_config("v1", CONFIG_DIR)
    for kwargs in ({}, {"json": {}}, {"content": b""}):
        r = client.post(URL, **kwargs)
        assert r.status_code == 202, (kwargs, r.text)
        assert (r.json()["agent_config_version"], r.json()["agent_config_hash"]) == ("v1", v1.config_hash)
        use_provider(script())
    no_activation_trace(client)


def test_unknown_version_is_422_and_creates_no_run(client, use_provider):
    use_provider(script())
    for bad in ("v99", "", "../v1", "V1"):
        r = client.post(URL, json={"agent_version": bad})
        assert r.status_code == 422, (bad, r.text)
        assert "does not exist" in str(r.json()["detail"])
    assert run_count() == 0
    no_activation_trace(client)


def test_invalid_config_version_is_422_and_creates_no_run(client, use_provider, tmp_path, monkeypatch):
    d = tmp_path / "cfg"
    shutil.copytree(CONFIG_DIR, d)
    (d / "investigator.v9.json").write_text("{not json")
    monkeypatch.setenv("INCIDENTIQ_AGENT_CONFIG_DIR", str(d))
    use_provider(script())
    r = client.post(URL, json={"agent_version": "v9"})
    assert r.status_code == 422 and "cannot be loaded" in r.json()["detail"], r.text
    assert run_count() == 0
    no_activation_trace(client)


@pytest.mark.parametrize("body", [{"agent_version": "v1", "activate": True}, {"version": "v1"}, {"agent_version": 3}, {"agent_version": None}, {"agent_version": ["v1"]}])
def test_body_is_strict(client, use_provider, body):
    use_provider(script())
    assert client.post(URL, json=body).status_code == 422
    assert run_count() == 0


def test_explicit_version_keeps_the_one_active_run_rule(client, use_provider):
    use_provider(script())
    from app import runs_store as rs
    rs.create_run("sample_checkout", agent_config_version="v1", agent_config_hash="h", provider="s", model_id="m", temperature=0, limits={}, prompt_hash="p")
    assert client.post(URL, json={"agent_version": "v3"}).status_code == 409
    assert run_count() == 1


def test_public_demo_refuses_before_anything_else(client, use_provider, monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_PUBLIC_DEMO", "on")
    use_provider(script())
    for body in ({"agent_version": "v3"}, {"agent_version": "v99"}, {"bogus": 1}):
        r = client.post(URL, json=body)
        assert r.status_code == 403 and "read-only" in r.json()["detail"], r.text
    assert run_count() == 0
