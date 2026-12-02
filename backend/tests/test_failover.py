"""OpenRouter primary with Gemini fallback keys: policy, failover order and triggers, resting keys, local budgets, thought signatures, recording, secrets.
Everything is scripted: no network, no real keys, no real sleeping."""
import json
import logging
import httpx
import pytest
from langchain_core.messages import HumanMessage, ToolMessage
from app import runs_store as rs
from app.investigator import failover, model_policy as mp, quota
from app.investigator.config import load_config
from app.investigator.failover import FailoverProvider, pinned
from app.investigator.gemini import SIGNATURE_PLACEHOLDER, GeminiProvider
from app.investigator.openai_compatible import OpenAICompatibleProvider
from app.investigator.provider import ModelResponse, PolicyBreach, ProviderError, ProviderTimeout, RateLimited, ServiceUnavailable, ToolCallRequest, get_provider
from app.investigator.runner import execute_run
KEYS = ["AIza-secret-key-one", "AIza-secret-key-two"]
OR_KEY = "sk-or-v1-secret-primary"
INC = "sample_checkout"
CALL = dict(temperature=0, max_tokens=50, timeout=30)
MESSAGES = [{"role": "user", "content": "hi"}]
TOOLS = [{"name": "t", "description": "d", "parameters": {"type": "object", "properties": {}}}]
class Fake:
    """A provider that replays a script: a ModelResponse is returned, an exception is raised."""
    def __init__(self, name, slot, script, model="m"):
        self.name, self.key_slot, self.model_id, self.script, self.calls, self.max_retries = name, slot, model, list(script), [], 5
    def complete(self, messages, tools, *, temperature, max_tokens, timeout, tool_choice=None):
        self.calls.append({"messages": messages, "tool_choice": tool_choice})
        item = self.script.pop(0)
        if isinstance(item, Exception):
            raise item
        return item
def ok(text="done"):
    return ModelResponse(content=text, tokens_in=1, tokens_out=1)
def build(primary_script, g1_script=(), g2_script=(), registry=None):
    primary = Fake("openrouter", 1, primary_script)
    fallbacks = [f for f in (Fake("google_ai_studio", 1, g1_script) if g1_script is not None else None, Fake("google_ai_studio", 2, g2_script) if g2_script is not None else None) if f]
    return FailoverProvider(primary, fallbacks, registry=registry or quota.Registry()), primary, fallbacks
def three(primary_script, g1_script=(), g2_script=()):
    provider, primary, (g1, g2) = build(primary_script, g1_script, g2_script)
    return provider, primary, g1, g2
def calls_of(provider):
    return [len(m.provider.calls) for m in provider.members]
@pytest.fixture
def clock(monkeypatch):
    now = [1_800_000_000.0]
    monkeypatch.setattr(quota, "clock", lambda: now[0])
    return now
# ---- policy: Gemini only with the acknowledgement ------------------------------------------------------------------------
def fallback_env(monkeypatch, ack=True, keys=",".join(KEYS), model="gemini-3.5-flash-lite", base="http://127.0.0.1:9/v1"):
    monkeypatch.setenv("INCIDENTIQ_FALLBACK_API_KEYS", keys)
    monkeypatch.setenv("INCIDENTIQ_FALLBACK_MODEL_ID", model)
    if base:
        monkeypatch.setenv("INCIDENTIQ_FALLBACK_BASE_URL", base)
    if ack:
        monkeypatch.setenv("INCIDENTIQ_GOOGLE_FREE_TIER_ACK", "yes")
def test_gemini_is_allowed_only_with_the_acknowledgement(monkeypatch):
    fallback_env(monkeypatch, ack=False)
    assert failover.build_fallbacks() == []
    cfg = failover.fallback_config()
    assert cfg["enabled"] is False and any("INCIDENTIQ_GOOGLE_FREE_TIER_ACK" in p for p in cfg["problems"])
    for value in ("no", "true", "1", "YES please", ""):
        monkeypatch.setenv("INCIDENTIQ_GOOGLE_FREE_TIER_ACK", value)
        assert failover.build_fallbacks() == [], value
    monkeypatch.setenv("INCIDENTIQ_GOOGLE_FREE_TIER_ACK", "yes")
    built = failover.build_fallbacks()
    assert [(g.name, g.key_slot, g.model_id) for g in built] == [("google_ai_studio", 1, "gemini-3.5-flash-lite"), ("google_ai_studio", 2, "gemini-3.5-flash-lite")]
def test_default_model_and_google_endpoint(monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_FALLBACK_API_KEYS", KEYS[0])
    monkeypatch.setenv("INCIDENTIQ_GOOGLE_FREE_TIER_ACK", "yes")
    cfg = failover.fallback_config()
    assert cfg["enabled"] and cfg["model_id"] == "gemini-3.5-flash-lite" and cfg["base_url"] == "https://generativelanguage.googleapis.com/v1beta/openai/"
@pytest.mark.parametrize("model", ["gemini-flash-latest", "gemini-3.5-flash-latest", "gemini-latest", "models/gemini-3.5-flash", "gpt-4o", "gemini-", "GEMINI-3.5-flash", "gemini-3.5 flash"])
def test_aliases_and_other_names_are_refused(monkeypatch, model):
    fallback_env(monkeypatch, model=model)
    assert failover.build_fallbacks() == []
    assert any("INCIDENTIQ_FALLBACK_MODEL_ID" in p for p in failover.fallback_config()["problems"])
def test_other_hosts_are_refused(monkeypatch):
    fallback_env(monkeypatch, base="https://api.example.com/v1")
    assert failover.build_fallbacks() == [] and any("base URL" in p for p in failover.fallback_config()["problems"])
    fallback_env(monkeypatch, base="http://generativelanguage.googleapis.com/v1beta/openai/")  # plain http
    assert failover.build_fallbacks() == []
def test_at_most_four_distinct_keys(monkeypatch):
    fallback_env(monkeypatch, keys="a1,a2,a3,a4")
    assert len(failover.build_fallbacks()) == 4
    fallback_env(monkeypatch, keys="a1,a2,a3,a4,a5")
    assert failover.build_fallbacks() == [] and any("more than 4" in p for p in failover.fallback_config()["problems"])
    fallback_env(monkeypatch, keys=" a1 , a1 ,, a2 ")
    assert [g.key_slot for g in failover.build_fallbacks()] == [1, 2]  # blanks and duplicates dropped
def test_reasoning_effort_is_passed_and_defaults_to_low(monkeypatch):
    body = lambda p: p._body(MESSAGES, TOOLS, 0, 10)  # noqa: E731
    assert body(GeminiProvider("gemini-3.5-flash-lite", "k", "http://x/v1", 1))["reasoning_effort"] == "low"
    for effort in ("minimal", "low", "medium"):
        assert body(GeminiProvider("gemini-3.5-flash-lite", "k", "http://x/v1", 1, reasoning_effort=effort))["reasoning_effort"] == effort
    assert body(GeminiProvider("gemini-3.5-flash-lite", "k", "http://x/v1", 1, reasoning_effort="extreme"))["reasoning_effort"] == "low"
    monkeypatch.setenv("INCIDENTIQ_FALLBACK_REASONING_EFFORT", "minimal")
    fallback_env(monkeypatch)
    assert failover.build_fallbacks()[0].reasoning_effort == "minimal"
def test_gemini_request_has_no_openrouter_or_parallel_fields():
    body = GeminiProvider("gemini-3.5-flash-lite", "k", "http://x/v1", 1)._body(MESSAGES, TOOLS, 0, 10)
    assert "provider" not in body and "parallel_tool_calls" not in body and body["model"] == "gemini-3.5-flash-lite"
def test_free_data_policy_covers_the_failover_provider():
    provider, *_ = build([ok()])
    assert mp.is_remote_free(provider)
    assert mp.incident_problem(provider, {"source_kind": "user-upload"}) is not None
    assert mp.incident_problem(provider, {"source_kind": "controlled-synthetic"}) is None
# ---- get_provider -------------------------------------------------------------------------------------------------------
def primary_env(monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_MODEL_PROVIDER", "openai_compatible")
    monkeypatch.setenv("INCIDENTIQ_MODEL_ID", "stub-model")
    monkeypatch.setenv("INCIDENTIQ_MODEL_API_KEY", OR_KEY)
    monkeypatch.setenv("INCIDENTIQ_MODEL_BASE_URL", "http://127.0.0.1:9/v1")
def test_get_provider_wraps_only_when_a_fallback_is_allowed(client, monkeypatch):
    primary_env(monkeypatch)
    assert isinstance(get_provider(), OpenAICompatibleProvider)  # local test endpoint, no fallback: unchanged
    fallback_env(monkeypatch, ack=False)
    assert isinstance(get_provider(), OpenAICompatibleProvider)
    fallback_env(monkeypatch)
    wrapped = get_provider()
    assert isinstance(wrapped, FailoverProvider) and [m.slot.label for m in wrapped.members] == ["openai_compatible#1", "google_ai_studio#1", "google_ai_studio#2"]
    assert wrapped.name == "openai_compatible" and wrapped.model_id == "stub-model"  # the run records the primary, which is what the benchmarks used
    assert isinstance(get_provider("another-model"), OpenAICompatibleProvider)  # an explicitly chosen model never fails over
    assert isinstance(get_provider(allow_fallback=False), OpenAICompatibleProvider)
def test_benchmarks_use_the_pinned_primary_with_its_normal_retries(monkeypatch):
    provider, primary, *_ = three([ok()])
    assert pinned(provider) is primary and primary.max_retries == 5  # the wrapper changes only its own copy
    assert [m.provider.max_retries for m in provider.members] == [0, 0, 5]  # all but the last hand over at the first 429
    assert pinned(primary) is primary
# ---- order and triggers -------------------------------------------------------------------------------------------------
def test_order_is_primary_then_key_one_then_key_two():
    provider, primary, g1, g2 = three([RateLimited("429")], [RateLimited("429")], [ok("from g2")])
    response = provider.complete(MESSAGES, TOOLS, **CALL)
    assert response.content == "from g2" and (response.model_provider, response.key_slot) == ("google_ai_studio", 2)
    assert (len(primary.calls), len(g1.calls), len(g2.calls)) == (1, 1, 1)
def test_primary_is_tried_first_on_every_call_no_round_robin():
    provider, primary, g1, g2 = three([ok(), ok(), ok()], [ok()], [ok()])
    for _ in range(3):
        assert provider.complete(MESSAGES, TOOLS, **CALL).model_provider == "openrouter"
    assert (len(primary.calls), len(g1.calls), len(g2.calls)) == (3, 0, 0)
def test_503_moves_on_and_rests_the_key(clock):
    provider, primary, g1, g2 = three([ServiceUnavailable("503")], [ok("g1")])
    assert provider.complete(MESSAGES, TOOLS, **CALL).content == "g1"
    assert provider.members[0].slot.resting()
@pytest.mark.parametrize("error", [ProviderError("Model API returned HTTP 400"), ProviderError("Model API returned HTTP 401"), PolicyBreach("paid"), ProviderTimeout("slow"),
                                   ProviderError("Model API returned HTTP 500"), ValueError("bug")])
def test_other_errors_never_move_to_the_next_key(error):
    provider, primary, g1, g2 = three([error], [ok()], [ok()])
    with pytest.raises(type(error)):
        provider.complete(MESSAGES, TOOLS, **CALL)
    assert len(g1.calls) == 0 and len(g2.calls) == 0 and not provider.members[0].slot.resting()
def test_local_budget_used_up_moves_to_the_next_key(monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_MODEL_RPD", "1")
    monkeypatch.setenv("INCIDENTIQ_FALLBACK_RPD", "1")
    provider, primary, g1, g2 = three([ok("or")], [ok("g1")], [ok("g2")])
    assert [provider.complete(MESSAGES, TOOLS, **CALL).content for _ in range(3)] == ["or", "g1", "g2"]
    assert (len(primary.calls), len(g1.calls), len(g2.calls)) == (1, 1, 1)  # each key got exactly its own budget
    with pytest.raises(RateLimited) as exc:
        provider.complete(MESSAGES, TOOLS, **CALL)
    assert "daily budget used" in str(exc.value) and all(k not in str(exc.value) for k in KEYS + [OR_KEY])
def test_the_daily_budget_resets_at_the_providers_midnight(monkeypatch, clock):
    monkeypatch.setenv("INCIDENTIQ_MODEL_RPD", "1")
    clock[0] = 1_800_000_000.0  # 2027-01-15 08:00 UTC
    provider, primary, *_ = build([ok(), ok()], None, None)
    provider.complete(MESSAGES, TOOLS, **CALL)
    with pytest.raises(RateLimited):
        provider.complete(MESSAGES, TOOLS, **CALL)
    clock[0] += 17 * 3600  # past 00:00 UTC
    assert provider.complete(MESSAGES, TOOLS, **CALL).model_provider == "openrouter"
def test_per_minute_budget_waits_instead_of_failing_when_nothing_else_is_free(monkeypatch, clock):
    monkeypatch.setenv("INCIDENTIQ_MODEL_RPM", "1")
    slept = []
    def sleep(seconds):
        slept.append(seconds)
        clock[0] += seconds
    monkeypatch.setattr(failover.time, "sleep", sleep)
    provider, primary, *_ = build([ok("1"), ok("2"), ok("3")], None, None)
    patient = {**CALL, "timeout": 120}
    assert provider.complete(MESSAGES, TOOLS, **patient).content == "1"
    assert provider.complete(MESSAGES, TOOLS, **patient).content == "2"
    assert len(slept) == 1 and 59 <= slept[0] <= 61
    with pytest.raises(RateLimited):  # a wait that does not fit in the call's own deadline is not attempted
        provider.complete(MESSAGES, TOOLS, **CALL)
    assert len(slept) == 1
def test_per_minute_budget_moves_to_the_next_key_first(monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_MODEL_RPM", "1")
    provider, primary, g1, g2 = three([ok("or")], [ok("g1")])
    assert [provider.complete(MESSAGES, TOOLS, **CALL).content for _ in range(2)] == ["or", "g1"]
def test_every_key_exhausted_raises_rate_limited_with_a_retry_time(clock):
    provider, *_ = three([RateLimited("a", retry_after=120)], [RateLimited("b", retry_after=30)], [RateLimited("c", retry_after=300)])
    with pytest.raises(RateLimited) as exc:
        provider.complete(MESSAGES, TOOLS, **CALL)
    assert exc.value.retry_after == 30 and "No model is available" in str(exc.value)
    with pytest.raises(RateLimited) as again:  # now every key is resting: nothing is called
        provider.complete(MESSAGES, TOOLS, **CALL)
    assert [len(m.provider.calls) for m in provider.members] == [1, 1, 1] and "resting" in str(again.value)
def test_all_unavailable_raises_the_503():
    provider, *_ = three([ServiceUnavailable("p")], [ServiceUnavailable("g1")], [ServiceUnavailable("g2")])
    with pytest.raises(ServiceUnavailable):
        provider.complete(MESSAGES, TOOLS, **CALL)
def test_tool_choice_is_passed_only_when_given():
    provider, primary, *_ = three([ok(), ok()])
    provider.complete(MESSAGES, TOOLS, **CALL)
    provider.complete(MESSAGES, TOOLS, tool_choice="none", **CALL)
    assert [c["tool_choice"] for c in primary.calls] == [None, "none"]
# ---- resting keys -------------------------------------------------------------------------------------------------------
def test_a_key_rests_until_its_retry_after_time_and_is_then_used_again(clock):
    provider, primary, g1, g2 = three([RateLimited("429", retry_after=30), ok("back")], [ok("g1"), ok("g1")])
    assert provider.complete(MESSAGES, TOOLS, **CALL).content == "g1"
    clock[0] += 10
    assert provider.complete(MESSAGES, TOOLS, **CALL).content == "g1" and len(primary.calls) == 1  # still resting: skipped
    clock[0] += 21
    assert provider.complete(MESSAGES, TOOLS, **CALL).content == "back" and len(primary.calls) == 2
def test_without_retry_after_a_per_minute_limit_rests_sixty_seconds(clock):
    provider, primary, g1, g2 = three([RateLimited("429"), ok("back")], [ok(), ok()])
    provider.complete(MESSAGES, TOOLS, **CALL)
    clock[0] += 59
    provider.complete(MESSAGES, TOOLS, **CALL)
    assert len(primary.calls) == 1
    clock[0] += 2
    assert provider.complete(MESSAGES, TOOLS, **CALL).content == "back"
def test_a_daily_limit_rests_until_midnight_pacific_time():
    # 2026-07-15 20:00 in Los Angeles (PDT, UTC-7) is 2026-07-16 03:00 UTC: four hours to midnight.
    evening = 1_784_170_800.0
    assert quota.rest_seconds(None, True, quota.PACIFIC, now=evening) == 4 * 3600
    # in winter (PST, UTC-8): 2027-01-15 20:00 PST = 2027-01-16 04:00 UTC
    winter = 1_800_072_000.0
    assert quota.rest_seconds(None, True, quota.PACIFIC, now=winter) == 4 * 3600
    assert quota.rest_seconds(None, True, quota.UTC, now=evening) == 21 * 3600  # OpenRouter's day ends at 00:00 UTC (03:00 UTC now)
    assert quota.rest_seconds(45, True, quota.PACIFIC, now=evening) == 45  # the provider's own time wins
    assert quota.rest_seconds(None, False, quota.PACIFIC, now=evening) == 60
    assert quota.rest_seconds(10**9, False, quota.PACIFIC, now=evening) <= quota.MAX_REST_S
def test_a_daily_429_on_a_gemini_key_rests_it_until_midnight_pacific(clock):
    clock[0] = 1_784_170_800.0
    provider, primary, g1, g2 = three([RateLimited("429", retry_after=5)], [RateLimited("daily", daily=True)], [ok("g2")])
    assert provider.complete(MESSAGES, TOOLS, **CALL).content == "g2"
    assert provider.members[1].slot.rest_until == clock[0] + 4 * 3600
    assert provider.members[1].slot.snapshot()["resting_reason"] == "daily limit"
# ---- HTTP level: what the adapters make of 429, 503 and signatures ------------------------------------------------------
def reply(status, body, headers=None, url="http://127.0.0.1:9/v1/chat/completions"):
    return httpx.Response(status, json=body, headers=headers or {}, request=httpx.Request("POST", url))
def gemini(slot=1, **kw):
    return GeminiProvider("gemini-3.5-flash-lite", KEYS[slot - 1], "http://127.0.0.1:9/v1", key_slot=slot, **kw)
def complete(provider, messages=None):
    return provider.complete(messages or MESSAGES, TOOLS, **CALL)
PER_MINUTE = {"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "quota", "details": [
    {"@type": "type.googleapis.com/google.rpc.QuotaFailure", "violations": [{"quotaId": "GenerateRequestsPerMinutePerProjectPerModel-FreeTier"}]},
    {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "22s"}]}}
PER_DAY = {"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "quota", "details": [
    {"@type": "type.googleapis.com/google.rpc.QuotaFailure", "violations": [{"quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}]}}
def test_gemini_per_minute_429_carries_the_retry_delay(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *a, **k: reply(429, PER_MINUTE))
    p = gemini()
    p.max_retries = 0
    with pytest.raises(RateLimited) as exc:
        complete(p)
    assert exc.value.retry_after == 22 and exc.value.daily is False
def test_gemini_per_day_429_is_marked_daily_and_a_list_shaped_body_works(monkeypatch):
    for body in (PER_DAY, [PER_DAY]):
        monkeypatch.setattr(httpx, "post", lambda *a, _b=body, **k: reply(429, _b))
        p = gemini()
        p.max_retries = 0
        with pytest.raises(RateLimited) as exc:
            complete(p)
        assert exc.value.daily is True and exc.value.retry_after is None
def test_resource_exhausted_inside_a_200_body_counts_as_a_rate_limit(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *a, **k: reply(200, {"error": {"status": "RESOURCE_EXHAUSTED", "message": "x"}}))
    p = gemini()
    p.max_retries = 0
    with pytest.raises(RateLimited):
        complete(p)
def test_retry_after_header_wins(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *a, **k: reply(429, PER_MINUTE, {"Retry-After": "7"}))
    p = gemini()
    p.max_retries = 0
    with pytest.raises(RateLimited) as exc:
        complete(p)
    assert exc.value.retry_after == 7
def test_openrouter_reset_header_gives_the_rest_time(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *a, **k: reply(429, {"error": {"code": 429, "message": "free-models-per-day"}}, {"X-RateLimit-Reset": str(int((1_800_000_000 + 3600) * 1000))}))
    monkeypatch.setattr("time.time", lambda: 1_800_000_000.0)
    p = OpenAICompatibleProvider("m", OR_KEY, "http://127.0.0.1:9/v1")
    p.max_retries = 0
    with pytest.raises(RateLimited) as exc:
        complete(p)
    assert 3590 <= exc.value.retry_after <= 3600 and exc.value.daily is True
def test_503_is_a_service_unavailable_and_still_a_provider_error(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *a, **k: reply(503, {"error": {"code": 503, "message": f"overloaded {KEYS[0]}"}}))
    with pytest.raises(ServiceUnavailable) as exc:
        complete(gemini())
    assert isinstance(exc.value, ProviderError) and KEYS[0] not in str(exc.value) and "503" in str(exc.value)
def test_the_last_key_keeps_the_bounded_retries(monkeypatch):
    sleeps, posts = [], []
    monkeypatch.setattr("time.sleep", lambda s: sleeps.append(s))
    monkeypatch.setattr(httpx, "post", lambda *a, **k: (posts.append(1), reply(429, PER_MINUTE, {"Retry-After": "2"}))[1] if len(posts) < 2 else (posts.append(1), reply(200, {"model": "models/gemini-3.5-flash-lite", "choices": [{"message": {"content": "hi"}}]}))[1])
    p = gemini()
    p.max_retries = 3
    assert complete(p).content == "hi" and len(posts) == 3 and sleeps[:2] == [2.0, 2.0]
# ---- Gemini 3 thought signatures ----------------------------------------------------------------------------------------
def sig(value):
    return {"google": {"thought_signature": value}}
def gemini_reply(message, model="models/gemini-3.5-flash-lite"):
    return reply(200, {"id": "g", "model": model, "usage": {"prompt_tokens": 5, "completion_tokens": 5}, "choices": [{"message": message, "finish_reason": "stop"}]})
def tool_message(call_id, name, arguments, signature=None):
    call = {"id": call_id, "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)}}
    if signature:
        call["extra_content"] = sig(signature)
    return {"content": None, "tool_calls": [call]}
def test_a_signed_tool_call_is_parsed_and_the_model_name_is_cleaned(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *a, **k: gemini_reply(tool_message("c1", "t", {}, "SIG-A")))
    r = complete(gemini())
    assert r.tool_call.extra_content == sig("SIG-A") and r.served_model == "gemini-3.5-flash-lite" and (r.model_provider, r.key_slot) == ("google_ai_studio", 1)
def test_two_step_tool_run_on_gemini_keeps_each_signature_and_records_who_answered(client, monkeypatch):
    bodies = []
    answer = json.dumps({"status": "insufficient_evidence", "summary": "cannot tell", "next_checks": ["more logs"], "confidence": 0.2})
    replies = [gemini_reply(tool_message("call_a", "list_services", {}, "SIG-ONE")),
               gemini_reply(tool_message("call_b", "search_evidence", {"query": "pool"}, "SIG-TWO")),
               gemini_reply({"content": answer})]
    def post(url, json, timeout, headers):
        bodies.append(json)
        assert headers["Authorization"] == f"Bearer {KEYS[1]}"  # the key travels only in this header
        return replies.pop(0)
    monkeypatch.setattr(httpx, "post", post)
    provider = gemini(slot=2)
    config = load_config()
    run = rs.create_run(INC, agent_config_version=config.version, agent_config_hash=config.config_hash, provider=provider.name, model_id=provider.model_id,
                        temperature=config.temperature, limits=config.limits.as_dict(), prompt_hash=config.prompt_hash)
    execute_run(run["id"], provider, config)
    done = rs.get_run(run["id"])
    assert done["status"] == "succeeded", done["failure_reason"]
    assistant = lambda body: [m for m in body["messages"] if m["role"] == "assistant" and m.get("tool_calls")]  # noqa: E731
    assert [c["extra_content"] for m in assistant(bodies[1]) for c in m["tool_calls"]] == [sig("SIG-ONE")]
    assert [c["extra_content"] for m in assistant(bodies[2]) for c in m["tool_calls"]] == [sig("SIG-ONE"), sig("SIG-TWO")]  # unchanged, in order
    assert all(SIGNATURE_PLACEHOLDER not in json_dump(b) for b in bodies)  # real signatures are never replaced by the placeholder
    assert all(b["reasoning_effort"] == "low" and "parallel_tool_calls" not in b for b in bodies)
    turns = [json.loads(s["result_json"]) for s in rs.list_steps(run["id"]) if s["kind"] == "model_turn"]
    assert [(t["model_provider"], t["key_slot"], t["served_model"]) for t in turns] == [("google_ai_studio", 2, "gemini-3.5-flash-lite")] * 3
    assert done["answered_by"] == [{"provider": "google_ai_studio", "model": "gemini-3.5-flash-lite", "key_slot": 2, "turns": 3}]
    stored = json_dump([dict(s) for s in rs.list_steps(run["id"])]) + json_dump(done)
    assert "SIG-ONE" not in stored and "SIG-TWO" not in stored and KEYS[1] not in stored  # neither the signature nor the key is stored
def json_dump(value):
    return json.dumps(value, default=str)
def test_calls_from_another_model_get_the_placeholder_only_on_the_first_unsigned_call():
    history = [{"role": "user", "content": "x"},
               {"role": "assistant", "content": None, "tool_calls": [{"id": "a", "type": "function", "function": {"name": "t", "arguments": "{}"}},
                                                                     {"id": "b", "type": "function", "function": {"name": "t", "arguments": "{}"}}]},
               {"role": "assistant", "content": None, "tool_calls": [{"id": "c", "type": "function", "function": {"name": "t", "arguments": "{}"}, "extra_content": sig("REAL")}]}]
    out = gemini()._body(history, TOOLS, 0, 10)["messages"]
    assert out[1]["tool_calls"][0]["extra_content"] == sig(SIGNATURE_PLACEHOLDER) and "extra_content" not in out[1]["tool_calls"][1]
    assert out[2]["tool_calls"][0]["extra_content"] == sig("REAL")
    assert "extra_content" not in history[1]["tool_calls"][0]  # the run's own transcript is not modified
def test_signatures_are_not_sent_to_other_providers():
    history = [{"role": "assistant", "content": None, "tool_calls": [{"id": "c", "type": "function", "function": {"name": "t", "arguments": "{}"}, "extra_content": sig("REAL")}]}]
    openrouter = OpenAICompatibleProvider("vendor/m:free", OR_KEY, "https://openrouter.ai/api/v1")
    assert "extra_content" not in openrouter._body(history, TOOLS, 0, 10)["messages"][0]["tool_calls"][0]
    assert history[0]["tool_calls"][0]["extra_content"] == sig("REAL")
def test_langchain_chat_model_keeps_the_signature():
    from app.agents.llm import ProviderChatModel, _to_wire
    seen = []
    class Scripted(Fake):
        def complete(self, messages, tools, **kw):
            seen.append(messages)
            return ModelResponse(tool_call=ToolCallRequest("call_1", "t", {"a": 1}, extra_content=sig("LC-SIG")), model_provider="google_ai_studio", key_slot=1)
    model = ProviderChatModel(provider=Scripted("google_ai_studio", 1, []), tools_schema=TOOLS)
    first = model._generate([HumanMessage("go")]).generations[0].message
    assert first.tool_calls[0]["id"] == "call_1" and first.response_metadata["model_provider"] == "google_ai_studio"
    wire = _to_wire([HumanMessage("go"), first, ToolMessage("{}", tool_call_id="call_1")])
    assert wire[1]["tool_calls"][0]["extra_content"] == sig("LC-SIG")
    model._generate([HumanMessage("go"), first, ToolMessage("{}", tool_call_id="call_1")])
    assert seen[1][1]["tool_calls"][0]["extra_content"] == sig("LC-SIG")  # what the next request carries
# ---- recording and secrets ----------------------------------------------------------------------------------------------
def test_response_names_provider_and_key_slot_only():
    provider, *_ = three([RateLimited("429")], [ok()])
    r = provider.complete(MESSAGES, TOOLS, **CALL)
    assert (r.model_provider, r.key_slot) == ("google_ai_studio", 1)
    assert not any(isinstance(v, str) and any(k in v for k in KEYS) for v in vars(r).values())
def test_keys_never_appear_in_logs_errors_representations_or_status(client, monkeypatch, caplog):
    fallback_env(monkeypatch)
    primary_env(monkeypatch)
    monkeypatch.setattr(httpx, "post", lambda *a, **k: reply(429, {"error": {"code": 429, "message": f"key {OR_KEY} {KEYS[0]} exhausted"}}))
    provider = get_provider()
    with caplog.at_level(logging.DEBUG):
        with pytest.raises(RateLimited) as exc:
            provider.complete(MESSAGES, TOOLS, **CALL)
        logged = caplog.text + str(exc.value) + repr(provider) + repr(provider.members[1].provider) + json_dump(failover.status()) + json_dump(client.get("/health").json())
    assert "429" in caplog.text or "resting" in caplog.text
    for secret in KEYS + [OR_KEY]:
        assert secret not in logged
def test_status_lists_every_slot_with_remaining_quota_and_resting_time(client, monkeypatch, clock):
    primary_env(monkeypatch)
    fallback_env(monkeypatch)
    monkeypatch.setenv("INCIDENTIQ_FALLBACK_RPD", "5")
    s = failover.status()
    assert s["fallback"] == {"configured": True, "enabled": True, "model_id": "gemini-3.5-flash-lite", "keys": 2, "problems": []}
    assert [(x["provider"], x["slot"], x["day_remaining"]) for x in s["slots"]] == [("google_ai_studio", 1, 5), ("google_ai_studio", 2, 5)]  # a local primary has no OpenRouter slot
    quota.REGISTRY.slot("google_ai_studio", 1, rpm=10, rpd=5, tz=quota.PACIFIC).acquire()
    quota.REGISTRY.slot("google_ai_studio", 2, rpm=10, rpd=5, tz=quota.PACIFIC).rest(90, "rate limited")
    by_slot = {(x["provider"], x["slot"]): x for x in failover.status()["slots"]}
    assert by_slot[("google_ai_studio", 1)]["day_remaining"] == 4 and by_slot[("google_ai_studio", 1)]["resting_until"] is None
    assert by_slot[("google_ai_studio", 2)]["resting_until"] and by_slot[("google_ai_studio", 2)]["resting_reason"] == "rate limited"
def test_fallback_problems_are_reported_in_the_status_without_values(client, monkeypatch):
    fallback_env(monkeypatch, ack=False)
    s = client.get("/health").json()["providers"]["fallback"]
    assert s["configured"] is True and s["enabled"] is False and "INCIDENTIQ_GOOGLE_FREE_TIER_ACK" in s["problems"][0]
    assert not any(k in json_dump(s) for k in KEYS)
