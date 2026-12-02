"""Picking the model for a run: Automatic, OpenRouter or Gemini. Scripted HTTP replies only: no network, no real keys."""
import json
import httpx
import pytest
from app import runs_store as rs
from app.investigator import failover
from app.investigator.config import load_config
from app.investigator.failover import FailoverProvider, pinned
from app.investigator.gemini import GeminiProvider
from app.investigator.openai_compatible import OpenAICompatibleProvider
from app.investigator.provider import ProviderUnavailable, RateLimited, get_provider
from app.investigator.runner import execute_run
from app.orchestrator import graph
from tests.fakes import FakeSource, ScriptedProvider, final
from app.main import app
from app.api_investigations import provider_source
KEYS = ["AIza-key-one", "AIza-key-two"]
OR_KEY = "sk-or-v1-primary-secret"
LOCAL = "http://127.0.0.1:9/v1"
def gemini_env(monkeypatch, keys=",".join(KEYS), ack=True):
    monkeypatch.setenv("INCIDENTIQ_FALLBACK_API_KEYS", keys)
    monkeypatch.setenv("INCIDENTIQ_FALLBACK_BASE_URL", LOCAL)
    if ack:
        monkeypatch.setenv("INCIDENTIQ_GOOGLE_FREE_TIER_ACK", "yes")
def primary_env(monkeypatch):
    for name, value in (("PROVIDER", "openai_compatible"), ("ID", "vendor/model-a:free"), ("API_KEY", OR_KEY), ("BASE_URL", LOCAL)):
        monkeypatch.setenv(f"INCIDENTIQ_MODEL_{name}", value)
def reply(status, body, headers=None):
    return httpx.Response(status, json=body, headers=headers or {}, request=httpx.Request("POST", LOCAL + "/chat/completions"))
def answer(text="ok", model="models/gemini-3.5-flash-lite"):
    return reply(200, {"model": model, "usage": {"prompt_tokens": 1, "completion_tokens": 1}, "choices": [{"message": {"content": text}, "finish_reason": "stop"}]})
# ---- what a person can pick ---------------------------------------------------------------------------------------------
def test_nothing_set_up_offers_nothing(client):
    body = client.get("/api/models").json()
    by = {c["id"]: c for c in body["choices"]}
    assert body["default"] == "auto" and not any(c["available"] for c in by.values())
    assert by["gemini"]["configured"] is False and "No Gemini key" in by["gemini"]["reason"]
def test_both_set_up_lists_automatic_openrouter_and_gemini_with_counts(client, monkeypatch):
    primary_env(monkeypatch); gemini_env(monkeypatch)
    monkeypatch.setenv("INCIDENTIQ_FALLBACK_RPD", "5")
    body = client.get("/api/models").json()
    by = {c["id"]: c for c in body["choices"]}
    assert [c["id"] for c in body["choices"]] == ["auto", "openrouter", "gemini"] and all(c["available"] for c in by.values())
    assert by["openrouter"]["model"] == "vendor/model-a:free" and by["gemini"]["model"] == "gemini-3.5-flash-lite" and by["gemini"]["keys"] == 2
    assert by["gemini"]["remaining"] == 10 and "Gemini takes over" in by["auto"]["detail"]
    assert not any(k in json.dumps(body) for k in KEYS + [OR_KEY])
def test_gemini_without_the_acknowledgement_is_listed_but_not_selectable(client, monkeypatch):
    primary_env(monkeypatch); gemini_env(monkeypatch, ack=False)
    gem = {c["id"]: c for c in client.get("/api/models").json()["choices"]}["gemini"]
    assert gem["configured"] is True and gem["available"] is False and "free-only policy" in gem["reason"]
    assert "INCIDENTIQ_" not in json.dumps(gem)  # said in plain words
def test_a_resting_key_is_not_counted_as_remaining(client, monkeypatch):
    gemini_env(monkeypatch)
    failover.status()
    from app.investigator import quota
    quota.REGISTRY.slot("google_ai_studio", 1, rpm=10, rpd=250, tz=quota.PACIFIC).rest(600, "rate limited")
    assert {c["id"]: c for c in client.get("/api/models").json()["choices"]}["gemini"]["remaining"] == 250
# ---- get_provider(choice=...) -------------------------------------------------------------------------------------------
def test_gemini_choice_uses_only_the_gemini_keys_and_needs_no_openrouter(client, monkeypatch):
    gemini_env(monkeypatch)  # no OpenRouter model at all
    p = get_provider(choice="gemini")
    assert isinstance(p, FailoverProvider) and (p.name, p.model_id) == ("google_ai_studio", "gemini-3.5-flash-lite")
    assert [m.slot.label for m in p.members] == ["google_ai_studio#1", "google_ai_studio#2"] and isinstance(pinned(p), GeminiProvider)
def test_openrouter_choice_is_openrouter_alone(client, monkeypatch):
    primary_env(monkeypatch); gemini_env(monkeypatch)
    assert isinstance(get_provider(choice="openrouter"), OpenAICompatibleProvider)  # this endpoint is a local test one: no wrapper, and no Gemini
    assert isinstance(get_provider(choice="auto"), FailoverProvider) and len(get_provider(choice="auto").members) == 3
    assert isinstance(get_provider(), FailoverProvider)
def test_automatic_without_an_openrouter_model_means_gemini(client, monkeypatch):
    gemini_env(monkeypatch)
    assert get_provider().name == "google_ai_studio" and get_provider(choice="auto").name == "google_ai_studio"
def test_openrouter_choice_without_an_openrouter_model_is_refused(client, monkeypatch):
    gemini_env(monkeypatch)
    with pytest.raises(ProviderUnavailable):
        get_provider(choice="openrouter")
def test_gemini_choice_is_refused_in_plain_words_when_not_usable(client, monkeypatch):
    with pytest.raises(ProviderUnavailable, match="No Gemini key"):
        get_provider(choice="gemini")
    gemini_env(monkeypatch, ack=False)
    with pytest.raises(ProviderUnavailable) as exc:
        get_provider(choice="gemini")
    assert "free-only policy" in str(exc.value) and "INCIDENTIQ_" not in str(exc.value)
def test_unknown_choice_and_nothing_configured(client):
    with pytest.raises(ProviderUnavailable, match="Unknown"):
        get_provider(choice="claude")
    with pytest.raises(ProviderUnavailable):
        get_provider()
def test_an_explicit_model_id_ignores_the_choice_of_gemini_fallback(client, monkeypatch):
    primary_env(monkeypatch); gemini_env(monkeypatch)
    assert isinstance(get_provider("other-model"), OpenAICompatibleProvider)
# ---- a Gemini-only call -------------------------------------------------------------------------------------------------
def test_gemini_choice_never_calls_openrouter_and_moves_between_keys(client, monkeypatch):
    primary_env(monkeypatch); gemini_env(monkeypatch)
    seen = []
    replies = [reply(429, {"error": {"code": 429, "status": "RESOURCE_EXHAUSTED"}}, {"Retry-After": "30"}), answer("from key two")]
    def post(url, json, timeout, headers):
        seen.append((url, headers["Authorization"], json["model"]))
        return replies.pop(0)
    monkeypatch.setattr(httpx, "post", post)
    r = get_provider(choice="gemini").complete([{"role": "user", "content": "hi"}], [{"name": "t", "description": "d", "parameters": {}}], temperature=0, max_tokens=10, timeout=30)
    assert r.content == "from key two" and (r.model_provider, r.key_slot, r.served_model) == ("google_ai_studio", 2, "gemini-3.5-flash-lite")
    assert [s[1] for s in seen] == [f"Bearer {KEYS[0]}", f"Bearer {KEYS[1]}"] and {s[2] for s in seen} == {"gemini-3.5-flash-lite"}  # never the OpenRouter key or model
def test_gemini_capacity_is_the_servers_own_count(client, monkeypatch):
    gemini_env(monkeypatch)
    monkeypatch.setenv("INCIDENTIQ_FALLBACK_RPD", "7")
    p = get_provider(choice="gemini")
    assert p.capacity()["free_model_daily_requests"] == {"used": 0, "limit": 14, "remaining": 14}
    p.members[0].slot.acquire()
    p.members[1].slot.rest(60, "rate limited")
    assert p.capacity()["free_model_daily_requests"]["remaining"] == 6 and p.capacity()["source"] == "counted by this server"
def test_a_run_on_gemini_records_google_as_its_provider(client, monkeypatch):
    gemini_env(monkeypatch)
    text = json.dumps({"status": "insufficient_evidence", "summary": "cannot tell", "next_checks": ["more"], "confidence": 0.2})
    monkeypatch.setattr(httpx, "post", lambda *a, **k: answer(text))
    provider, config = get_provider(choice="gemini"), load_config()
    run = rs.create_run("sample_checkout", agent_config_version=config.version, agent_config_hash=config.config_hash, provider=provider.name, model_id=provider.model_id,
                        temperature=config.temperature, limits=config.limits.as_dict(), prompt_hash=config.prompt_hash)
    execute_run(run["id"], provider, config)
    done = rs.get_run(run["id"])
    assert done["status"] == "succeeded" and (done["provider"], done["model_id"]) == ("google_ai_studio", "gemini-3.5-flash-lite")
    assert done["answered_by"] == [{"provider": "google_ai_studio", "model": "gemini-3.5-flash-lite", "key_slot": 1, "turns": 1}]
# ---- the API ------------------------------------------------------------------------------------------------------------
def test_investigation_passes_the_choice_on(client):
    source = FakeSource(ScriptedProvider([final(status="insufficient_evidence", summary="x", next_checks=["y"], confidence=0.1)] * 3))
    app.dependency_overrides[provider_source] = lambda: source
    ids = [i["id"] for i in client.get("/api/incidents").json()["items"]][:4]
    assert client.post(f"/api/incidents/{ids[0]}/investigations").status_code == 202
    assert client.post(f"/api/incidents/{ids[1]}/investigations", json={"model": "auto"}).status_code == 202
    assert client.post(f"/api/incidents/{ids[2]}/investigations", json={"model": "gemini"}).status_code == 202
    assert source.choices == [None, None, "gemini"]  # nothing picked and "auto" both leave the default behaviour alone
    assert client.post(f"/api/incidents/{ids[3]}/investigations", json={"model": "claude"}).status_code == 422
def test_an_unusable_choice_is_a_plain_503(client, monkeypatch):
    primary_env(monkeypatch)
    r = client.post("/api/incidents/sample_checkout/investigations", json={"model": "gemini"})
    assert r.status_code == 503 and r.json()["detail"] == "No Gemini key has been added on this machine."
def test_runs_and_replays_refuse_an_unusable_choice_before_starting(client):
    for path, body in (("/api/orchestrator/runs", {"mode": "live", "incident_id": "sample_checkout", "model": "gemini"}), ("/api/live/replays", {"model": "gemini"})):
        r = client.post(path, json=body)
        assert r.status_code == 503 and "No Gemini key" in r.json()["detail"], path
    assert client.post("/api/orchestrator/runs", json={"mode": "live", "incident_id": "x", "model": "claude"}).status_code == 422
def test_the_choice_is_kept_in_the_runs_options_and_reaches_the_agents(client, monkeypatch):
    assert graph._choice({"options": {"model": "gemini"}}) == "gemini" and graph._choice({"options": {}}) is None and graph._choice(None) is None
    seen = []
    monkeypatch.setattr(graph, "get_provider", lambda *a, **k: (seen.append(k.get("choice")), ScriptedProvider([]))[1])
    monkeypatch.setattr(graph, "_budget_check", lambda *a: None)
    graph._soft_provider(5, {"options": {"model": "gemini"}})
    graph._soft_provider(5)
    assert seen == ["gemini", None]
def test_budget_follows_the_chosen_model(client, monkeypatch):
    gemini_env(monkeypatch)
    monkeypatch.setenv("INCIDENTIQ_FALLBACK_RPD", "500")
    body = client.get("/api/orchestrator/budget?model=gemini").json()
    assert body["available"] is True and body["limited"] is True and body["remaining"] == 1000 and body["resets_at"] == "midnight Pacific time"
    assert client.get("/api/orchestrator/budget?model=claude").status_code == 422
    assert client.get("/api/orchestrator/budget").json()["available"] is True  # automatic: Gemini answers when there is no OpenRouter model
def test_the_service_counts_as_available_when_only_gemini_is_set_up(client, monkeypatch):
    assert client.get("/health").json()["ai_investigator_available"] is False
    gemini_env(monkeypatch)
    body = client.get("/health").json()
    assert body["ai_investigator_available"] is True and body["ai_investigator_reason"] is None
