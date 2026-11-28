"""Free-only model policy: configuration, catalog verification, request routing, response checks, rate limits,
data policy, benchmark capacity and the promotion guard. All remote calls are in-process fakes."""
import json
import sqlite3
from datetime import datetime, timedelta, timezone
import httpx
import pytest
from app.investigator import model_policy as mp
from app.investigator import openai_compatible as oc
from app.investigator.openai_compatible import OpenAICompatibleProvider
from app.investigator.provider import PolicyBreach, ProviderUnavailable, RateLimited, get_provider, provider_status
from app.improvement.versions import check_promotion
from app.store import connect
from tests.openrouter_fakes import BASE, FREE_MODEL, catalog_get

KEY = "sk-or-v1-TEST-never-leak"


@pytest.fixture
def openrouter_env(monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_MODEL_PROVIDER", "openai_compatible")
    monkeypatch.setenv("INCIDENTIQ_MODEL_ID", FREE_MODEL)
    monkeypatch.setenv("INCIDENTIQ_MODEL_API_KEY", KEY)
    monkeypatch.setenv("INCIDENTIQ_MODEL_BASE_URL", BASE)
    calls = []
    monkeypatch.setattr(httpx, "get", catalog_get(calls=calls))
    return calls


def completion(content=None, tool=None, model="vendor/model-a-20261015:free", cost=0, **extra):
    message = {"role": "assistant", "content": content}
    if tool:
        message["tool_calls"] = [{"id": "call_1", "type": "function", "function": {"name": tool[0], "arguments": json.dumps(tool[1])}}]
    body = {"id": "gen-x", "model": model, "provider": "Vendor", "choices": [{"finish_reason": "tool_calls" if tool else "stop", "message": message}],
            "usage": {"prompt_tokens": 3, "completion_tokens": 2, "cost": cost}}
    body.update(extra)
    return body


def post_replies(replies, sent=None):
    replies = list(replies)

    def post(url, json, timeout, headers):
        if sent is not None:
            sent.append(json)
        status, body, hdrs = replies.pop(0) if isinstance(replies[0], tuple) else (200, replies.pop(0), {})
        return httpx.Response(status, json=body, headers=hdrs, request=httpx.Request("POST", url))
    return post


# --- static configuration -------------------------------------------------------------------------------------------

@pytest.mark.parametrize("model_id", ["openai/gpt-4.1-mini", "nvidia/nemotron-3.5-super-vl", "openrouter/free", "openrouter/auto",
                                      "openrouter/some-model:free", "vendor/model:free,other/model:free", "../model:free", "vendor/model:FREEX"])
def test_paid_router_and_malformed_ids_are_rejected(model_id):
    assert mp.static_problems(model_id, BASE)


def test_real_free_ids_pass_the_static_check():
    for model_id in ("nvidia/nemotron-3.5-super-vl:free", "nvidia/nemotron-3-ultra-550b-a55b:free", "baidu/ernie-5.5-flash-preview:free"):
        assert mp.static_problems(model_id, BASE) == []


@pytest.mark.parametrize("base_url", ["", "https://api.openai.com/v1", "http://openrouter.ai/api/v1", "https://openrouter.ai.evil.example/api/v1",
                                      "https://evil.example/openrouter.ai/api/v1"])
def test_only_openrouter_https_or_loopback_endpoints(base_url):
    assert mp.static_problems(FREE_MODEL, base_url)


def test_loopback_endpoints_are_local_and_allowed():
    assert mp.static_problems("protocol-stub", "http://127.0.0.1:4010/v1") == [] and mp.endpoint_kind("http://localhost:1/v1") == "local"


def test_unknown_policy_fails_closed(monkeypatch, openrouter_env):
    monkeypatch.setenv("INCIDENTIQ_MODEL_POLICY", "allow_paid")
    ok, reason = provider_status()
    assert ok is False and "INCIDENTIQ_MODEL_POLICY" in reason


def test_paid_model_in_env_blocks_the_provider(monkeypatch, openrouter_env):
    monkeypatch.setenv("INCIDENTIQ_MODEL_ID", "openai/gpt-4.1-mini")
    assert provider_status()[0] is False
    with pytest.raises(ProviderUnavailable, match="free"):
        get_provider()
    assert openrouter_env == []  # rejected before any network call


# --- catalog verification -------------------------------------------------------------------------------------------

def test_verification_passes_is_stored_and_sends_no_key(client, openrouter_env):
    rec = mp.verify_model(FREE_MODEL, BASE)
    assert rec["ok"] is True and rec["checks"] == {"listed": True, "catalog_free": True, "catalog_tools": True, "endpoints_free": True, "endpoints_tools": True}
    assert all(c["auth"] is None for c in openrouter_env)
    assert mp.latest_verification(FREE_MODEL, "openrouter.ai")["id"] == rec["id"]
    with connect() as conn, pytest.raises(sqlite3.DatabaseError, match="append-only"):
        conn.execute("UPDATE model_verifications SET ok=1")


@pytest.mark.parametrize("models,endpoints,check", [
    ([{"id": FREE_MODEL, "pricing": {"prompt": "0.0000001", "completion": "0"}, "supported_parameters": ["tools"]}], None, "catalog_free"),
    ([{"id": FREE_MODEL, "pricing": {"prompt": "0", "completion": "0", "request": "0.01"}, "supported_parameters": ["tools"]}], None, "catalog_free"),
    ([{"id": FREE_MODEL, "pricing": {"prompt": "0", "completion": "0"}, "supported_parameters": ["temperature"]}], None, "catalog_tools"),
    (None, [{"name": "x", "provider_name": "P", "pricing": {"prompt": "0.5", "completion": "0"}, "supported_parameters": ["tools"]}], "endpoints_free"),
    (None, [{"name": "x", "provider_name": "P", "pricing": {"prompt": "0", "completion": "0"}, "supported_parameters": []}], "endpoints_tools"),
    ([{"id": "other/model:free", "pricing": {"prompt": "0", "completion": "0"}, "supported_parameters": ["tools"]}], None, "listed"),
    (None, [], None),
])
def test_verification_fails_for_paid_untooled_or_unlisted(client, monkeypatch, models, endpoints, check):
    monkeypatch.setattr(httpx, "get", catalog_get(models=models, endpoints=endpoints))
    rec = mp.verify_model(FREE_MODEL, BASE)
    assert rec["ok"] is False and rec["problems"]
    if check:
        assert rec["checks"].get(check) is False


def test_network_error_is_a_failed_verification(client, monkeypatch):
    monkeypatch.setattr(httpx, "get", lambda *a, **k: (_ for _ in ()).throw(httpx.ConnectError("down")))
    rec = mp.verify_model(FREE_MODEL, BASE)
    assert rec["ok"] is False and "ConnectError" in rec["problems"][0]


def test_get_provider_verifies_once_then_reuses_until_ttl(client, openrouter_env):
    p = get_provider()
    assert p.name == "openrouter" and p.model_id == FREE_MODEL and p.verification_id
    n = len(openrouter_env)
    get_provider()
    assert len(openrouter_env) == n  # fresh verification reused
    old = (datetime.now(timezone.utc) - timedelta(hours=25)).isoformat()
    with connect() as conn:
        conn.execute("INSERT INTO model_verifications SELECT 'mver_old', model_id, host, ?, ok, checks_json, problems_json, details_json FROM model_verifications LIMIT 1", (old,))
        conn.execute("DELETE FROM model_verifications WHERE id != 'mver_old'")
    get_provider()
    assert len(openrouter_env) > n  # stale verification refreshed


def test_failed_verification_means_no_provider_and_no_fallback(client, monkeypatch, openrouter_env):
    monkeypatch.setattr(httpx, "get", catalog_get(endpoints=[{"name": "x", "provider_name": "P", "pricing": {"prompt": "1", "completion": "1"}, "supported_parameters": ["tools"]}]))
    with pytest.raises(ProviderUnavailable, match="free-only verification"):
        get_provider()
    assert client.post("/api/incidents/sample_checkout/investigations").status_code == 503


# --- request routing and response checks ----------------------------------------------------------------------------

def call(p):
    return p.complete([{"role": "user", "content": "hi"}], [{"name": "t", "description": "d", "parameters": {}}], temperature=0, max_tokens=10, timeout=5)


def test_openrouter_requests_cap_price_and_disable_fallbacks(monkeypatch):
    sent = []
    monkeypatch.setattr(httpx, "post", post_replies([completion(content="ok")], sent))
    call(OpenAICompatibleProvider(FREE_MODEL, KEY, BASE))
    body = sent[0]
    assert body["model"] == FREE_MODEL and "models" not in body and "route" not in body
    assert body["provider"] == {"allow_fallbacks": False, "max_price": {"prompt": 0, "completion": 0, "request": 0, "image": 0}}


def test_local_requests_carry_no_routing_fields(monkeypatch):
    sent = []
    monkeypatch.setattr(httpx, "post", post_replies([completion(content="ok", model="anything")], sent))
    call(OpenAICompatibleProvider("protocol-stub", KEY, "http://127.0.0.1:9/v1"))
    assert "provider" not in sent[0]


def test_reported_cost_above_zero_is_a_policy_breach(monkeypatch):
    monkeypatch.setattr(httpx, "post", post_replies([completion(content="ok", cost=0.0002)]))
    with pytest.raises(PolicyBreach, match="Paid inference"):
        call(OpenAICompatibleProvider(FREE_MODEL, KEY, BASE))


@pytest.mark.parametrize("served,ok", [(FREE_MODEL, True), ("vendor/model-a", True), ("vendor/model-a-20261015:free", True), ("vendor/model-a-20261015", True),
                                       ("vendor/model-b:free", False), ("openrouter/free", False), ("vendor/model-a-pro", False), ("vendor/model-a-2026", False), (None, True)])
def test_served_model_must_be_the_pinned_model(served, ok):
    assert mp.served_model_matches(FREE_MODEL, served) is ok


def test_different_served_model_fails_the_run(client, monkeypatch, openrouter_env):
    monkeypatch.setattr(httpx, "post", post_replies([completion(tool=("list_services", {}), model="other/paid-model")]))
    run_id = client.post("/api/incidents/sample_checkout/investigations").json()["id"]
    run = client.get(f"/api/investigations/{run_id}").json()
    assert run["status"] == "failed" and run["failure_reason"] == "policy_violation" and run["provider"] == "openrouter" and run["model_id"] == FREE_MODEL


# --- rate limits ----------------------------------------------------------------------------------------------------

def test_retry_after_is_honored(monkeypatch):
    slept = []
    monkeypatch.setattr(oc.time, "sleep", slept.append)
    monkeypatch.setattr(httpx, "post", post_replies([(429, {"error": {"code": 429}}, {"Retry-After": "4"}), completion(content="ok")]))
    r = call(OpenAICompatibleProvider(FREE_MODEL, KEY, BASE))
    assert r.content == "ok" and r.retries == 1 and slept == [4.0]


def test_retry_after_beyond_budget_is_not_waited(monkeypatch):
    slept = []
    monkeypatch.setattr(oc.time, "sleep", slept.append)
    monkeypatch.setattr(httpx, "post", post_replies([(429, {"error": {"code": 429}}, {"Retry-After": "3600"})]))
    with pytest.raises(RateLimited):
        call(OpenAICompatibleProvider(FREE_MODEL, KEY, BASE))
    assert slept == []


def test_daily_limit_exhausted_is_not_retried(monkeypatch):
    slept = []
    monkeypatch.setattr(oc.time, "sleep", slept.append)
    reset_ms = str(int((datetime.now(timezone.utc) + timedelta(hours=6)).timestamp() * 1000))
    monkeypatch.setattr(httpx, "post", post_replies([(429, {"error": {"code": 429}}, {"X-RateLimit-Remaining": "0", "X-RateLimit-Reset": reset_ms})]))
    with pytest.raises(RateLimited, match="resets at"):
        call(OpenAICompatibleProvider(FREE_MODEL, KEY, BASE))
    assert slept == []


def test_exponential_backoff_is_bounded(monkeypatch):
    slept = []
    monkeypatch.setattr(oc.time, "sleep", slept.append)
    monkeypatch.setenv("INCIDENTIQ_MODEL_MAX_RETRIES", "3")
    monkeypatch.setattr(httpx, "post", post_replies([(429, {"error": {"code": 429}}, {})] * 4))
    with pytest.raises(RateLimited, match="3 retries"):
        call(OpenAICompatibleProvider(FREE_MODEL, KEY, BASE))
    assert len(slept) == 3 and all(0 < s <= 30 for s in slept) and slept[0] < slept[2]


def test_free_models_are_paced(monkeypatch):
    monkeypatch.delenv("INCIDENTIQ_MODEL_MIN_INTERVAL_S")
    slept = []
    monkeypatch.setattr(oc.time, "sleep", slept.append)
    monkeypatch.setattr(oc, "_last_request_at", {})
    monkeypatch.setattr(httpx, "post", post_replies([completion(content="a"), completion(content="b")]))
    p = OpenAICompatibleProvider(FREE_MODEL, KEY, BASE)
    assert p.min_interval_s == oc.DEFAULT_FREE_MIN_INTERVAL_S
    call(p)
    call(p)
    assert len(slept) == 1 and 0 < slept[0] <= oc.DEFAULT_FREE_MIN_INTERVAL_S


# --- data policy ----------------------------------------------------------------------------------------------------

def test_uploads_are_not_sent_to_free_remote_endpoints(client, monkeypatch, openrouter_env, upload_unlabeled):
    monkeypatch.setattr(httpx, "post", lambda *a, **k: (_ for _ in ()).throw(AssertionError("upload data must not be sent")))
    incident = upload_unlabeled()
    r = client.post(f"/api/incidents/{incident}/investigations")
    assert r.status_code == 403 and "customer or production data" in r.json()["detail"]
    assert client.get(f"/api/incidents/{incident}/investigations").json()["items"] == []


def test_runner_blocks_disallowed_incident_as_defense_in_depth(client, monkeypatch, openrouter_env, upload_unlabeled):
    from app import runs_store as rs
    from app.improvement.versions import active_config
    from app.investigator.runner import execute_run
    monkeypatch.setattr(httpx, "post", lambda *a, **k: (_ for _ in ()).throw(AssertionError("must not be sent")))
    incident, cfg, provider = upload_unlabeled(), active_config(), get_provider()
    run = rs.create_run(incident, agent_config_version=cfg.version, agent_config_hash=cfg.config_hash, provider=provider.name, model_id=provider.model_id,
                        temperature=cfg.temperature, limits=cfg.limits.as_dict(), prompt_hash=cfg.prompt_hash)
    execute_run(run["id"], provider, cfg)
    assert rs.get_run(run["id"])["failure_reason"] == "data_policy_blocked"


def test_live_connector_incidents_are_blocked_but_controlled_and_public_allowed():
    remote = OpenAICompatibleProvider(FREE_MODEL, KEY, BASE)
    local = OpenAICompatibleProvider("protocol-stub", KEY, "http://127.0.0.1:9/v1")
    for kind in ("live-cloudwatch", "live-opensearch", "user-upload", None):
        assert mp.incident_problem(remote, {"source_kind": kind})
        assert mp.incident_problem(local, {"source_kind": kind}) is None
    for kind in ("controlled-synthetic", "public-dataset"):
        assert mp.incident_problem(remote, {"source_kind": kind}) is None


# --- records, evaluation, benchmark capacity ------------------------------------------------------------------------

def test_run_and_evaluation_store_provider_model_and_served_model(client, monkeypatch, openrouter_env):
    final = json.dumps({"status": "insufficient_evidence", "summary": "s"})
    monkeypatch.setattr(httpx, "post", post_replies([completion(tool=("list_services", {})), completion(content=final)]))
    run_id = client.post("/api/incidents/sample_checkout/investigations").json()["id"]
    run = client.get(f"/api/investigations/{run_id}").json()
    assert run["status"] == "succeeded" and (run["provider"], run["model_id"]) == ("openrouter", FREE_MODEL)
    assert run["served_models"] == ["vendor/model-a-20261015:free"] and run["upstream_providers"] == ["Vendor"] and run["cost_total"] == 0
    ev = client.post(f"/api/investigations/{run_id}/evaluations").json()
    assert (ev["provider"], ev["model_id"]) == ("openrouter", FREE_MODEL)
    assert KEY not in json.dumps(run) + json.dumps(ev)


def test_health_and_status_show_policy_not_secrets(client, openrouter_env):
    get_provider()
    health = client.get("/health").json()
    assert health["model"] == {"policy": "free_only", "model_id": FREE_MODEL, "endpoint": "openrouter", "verified": True}
    status = client.get("/api/model/status").json()
    assert status["verification"]["ok"] is True and status["router_model"] is False
    text = client.get("/health").text + client.get("/api/model/status").text
    assert KEY not in text and "openrouter.ai/api" not in text


def test_capacity_endpoint_estimates_v1_and_v2(client, openrouter_env):
    body = client.get("/api/model/capacity", params={"agent_versions": "v1,v2"}).json()
    assert [p["worst_case_requests"] for p in body["plan"]] == [32, 40] and body["worst_case_requests"] == 72 and body["reserve"] == 10
    assert body["capacity"]["free_model_daily_requests"]["remaining"] == 990 and body["sufficient"] is True
    assert "label" not in json.dumps(body["capacity"]) and KEY not in json.dumps(body)


def test_benchmark_refused_when_capacity_is_short(client, monkeypatch, openrouter_env):
    monkeypatch.setattr(httpx, "get", catalog_get(key={"data": {"free_model_daily_requests": {"used": 990, "limit": 1000, "remaining": 10}}}))
    monkeypatch.setattr(httpx, "post", lambda *a, **k: (_ for _ in ()).throw(AssertionError("no requests")))
    r = client.post("/api/benchmarks", json={"agent_version": "v1"})
    assert r.status_code == 429 and "10 remaining" in r.json()["detail"]
    assert client.get("/api/benchmarks").json()["items"] == []


def test_reserve_covers_counter_lag(client, monkeypatch, openrouter_env):
    # 40 remaining covers v1's worst case (32) but not the default reserve of 10 on top
    monkeypatch.setattr(httpx, "get", catalog_get(key={"data": {"free_model_daily_requests": {"used": 10, "limit": 50, "remaining": 40}}}))
    monkeypatch.setattr(httpx, "post", lambda *a, **k: (_ for _ in ()).throw(AssertionError("no requests")))
    assert client.get("/api/model/capacity").json()["sufficient"] is False
    r = client.post("/api/benchmarks", json={"agent_version": "v1"})
    assert r.status_code == 429 and "reserve of 10" in r.json()["detail"]


def test_benchmark_fails_closed_when_capacity_unknown(client, monkeypatch, openrouter_env):
    monkeypatch.setattr(httpx, "get", catalog_get(key={"data": {}}))
    assert client.post("/api/benchmarks", json={"agent_version": "v1"}).status_code == 429


def test_benchmark_rejects_paid_comparison_model(client, openrouter_env):
    r = client.post("/api/benchmarks", json={"agent_version": "v1", "model_id": "openai/gpt-4.1-mini"})
    assert r.status_code == 503 and "free" in r.json()["detail"].lower()


def test_benchmark_aborts_after_policy_breach(client, monkeypatch, openrouter_env):
    monkeypatch.setattr(httpx, "post", post_replies([completion(content="x", cost=0.5)]))
    bid = client.post("/api/benchmarks", json={"agent_version": "v1"}).json()["id"]
    bm = client.get(f"/api/benchmarks/{bid}").json()
    statuses = [c["status"] for c in bm["cases"]]
    assert bm["model_endpoints"] == ["Vendor | vendor/model-a-20261015:free"] and bm["model_verification_id"].startswith("mver_")
    assert bm["status"] == "failed" and bm["error"].startswith("aborted: policy_violation")
    assert statuses.count("done") == 1 and statuses.count("skipped") == len(statuses) - 1


def test_guard_blocks_router_and_mixed_served_models():
    def bm(version, model, served):
        return {"id": f"b_{version}", "status": "completed", "agent_version": version, "model_id": model, "served_models": served,
                "cases": [{"incident_id": "a"}]}
    comp = {"summary": {"regressed": 0, "improved": 1, "incomparable": 0}, "consistent_scoring": True}
    assert "router_model" in check_promotion("v1", "v2", bm("v1", "openrouter/free", []), bm("v2", "openrouter/free", []), comp, None)
    reasons = check_promotion("v1", "v2", bm("v1", FREE_MODEL, ["vendor/model-a-20261015:free"]), bm("v2", FREE_MODEL, ["vendor/model-a-20270101:free"]), comp, None)
    assert reasons == ["served_model_mismatch"]
    assert check_promotion("v1", "v2", bm("v1", FREE_MODEL, ["s"]), bm("v2", FREE_MODEL, ["s"]), comp, None) == []
    a, b = bm("v1", FREE_MODEL, ["s"]), bm("v2", FREE_MODEL, ["s"])
    a["model_endpoints"], b["model_endpoints"] = ["P | m-20261015:free"], ["P | m-20270101:free"]
    assert check_promotion("v1", "v2", a, b, comp, None) == ["model_snapshot_mismatch"]
