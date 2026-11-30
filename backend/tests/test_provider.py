import json
import httpx
import pytest
from app.investigator.openai_compatible import OpenAICompatibleProvider
from app.investigator.provider import ProviderError, ProviderTimeout, ProviderUnavailable, get_provider, provider_status

KEY = "sk-test-KEY-should-never-leak"


def response(status=200, body=None):
    return httpx.Response(status, json=body or {}, request=httpx.Request("POST", "http://x/chat/completions"))


def make():
    return OpenAICompatibleProvider("m", KEY, "http://x/")


def call(p):
    return p.complete([{"role": "user", "content": "hi"}], [{"name": "t", "description": "d", "parameters": {}}], temperature=0, max_tokens=10, timeout=5)


def test_parses_tool_call_and_usage(monkeypatch):
    seen = {}

    def post(url, json, timeout, headers):
        seen.update(url=url, body=json, headers=headers, timeout=timeout)
        return response(200, {"choices": [{"message": {"content": None, "tool_calls": [{"id": "a", "type": "function", "function": {"name": "search_evidence", "arguments": "{\"query\": \"x\"}"}}]}}],
                             "usage": {"prompt_tokens": 7, "completion_tokens": 3}})
    monkeypatch.setattr(httpx, "post", post)
    r = call(make())
    assert r.tool_call.name == "search_evidence" and r.tool_call.arguments == {"query": "x"} and (r.tokens_in, r.tokens_out) == (7, 3)
    assert seen["url"] == "http://x/chat/completions" and seen["headers"]["Authorization"] == f"Bearer {KEY}"
    assert KEY not in json.dumps(seen["body"])
    assert seen["body"]["tools"][0]["type"] == "function"


def test_bad_json_arguments_are_kept_raw_for_rejection(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *a, **k: response(200, {"choices": [{"message": {"tool_calls": [{"id": "a", "function": {"name": "t", "arguments": "{oops"}}]}}]}))
    assert call(make()).tool_call.arguments == "{oops"


def test_http_error_does_not_echo_key_or_body(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *a, **k: response(401, {"error": {"message": f"Incorrect key {KEY}"}}))
    with pytest.raises(ProviderError) as exc:
        call(make())
    assert KEY not in str(exc.value) and "401" in str(exc.value)


def test_timeout_and_network_errors(monkeypatch):
    def boom(*a, **k):
        raise httpx.ReadTimeout("slow")
    monkeypatch.setattr(httpx, "post", boom)
    with pytest.raises(ProviderTimeout):
        call(make())
    monkeypatch.setattr(httpx, "post", lambda *a, **k: (_ for _ in ()).throw(httpx.ConnectError("down")))
    with pytest.raises(ProviderError):
        call(make())


def test_unexpected_shape(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *a, **k: response(200, {"nope": 1}))
    with pytest.raises(ProviderError, match="unexpected"):
        call(make())


def test_env_configuration(monkeypatch):
    assert provider_status()[0] is False
    with pytest.raises(ProviderUnavailable, match="INCIDENTIQ_MODEL_API_KEY"):
        get_provider()
    monkeypatch.setenv("INCIDENTIQ_MODEL_PROVIDER", "openai_compatible")
    monkeypatch.setenv("INCIDENTIQ_MODEL_ID", "some-model")
    monkeypatch.setenv("INCIDENTIQ_MODEL_API_KEY", KEY)
    ok, reason = provider_status()  # free-only policy: no base URL means no endpoint we can vouch for
    assert ok is False and "INCIDENTIQ_MODEL_BASE_URL" in reason
    monkeypatch.setenv("INCIDENTIQ_MODEL_BASE_URL", "http://127.0.0.1:9/v1")
    assert provider_status() == (True, None)
    p = get_provider()
    assert p.model_id == "some-model" and p.name == "openai_compatible"
    monkeypatch.setenv("INCIDENTIQ_MODEL_PROVIDER", "other")
    assert provider_status()[0] is False


# --- OpenRouter-specific response handling ---------------------------------------------------------------------

def openrouter():
    return OpenAICompatibleProvider("vendor/model-a", KEY, "https://openrouter.ai/api/v1")


def test_http_200_top_level_error_is_a_failure(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *a, **k: response(200, {"error": {"code": 502, "message": f"upstream died {KEY}"}}))
    with pytest.raises(ProviderError) as e:
        call(openrouter())
    assert "502" in str(e.value) and KEY not in str(e.value) and "upstream died" not in str(e.value)


def test_http_200_choice_error_is_a_failure(monkeypatch):
    body = {"id": "gen-1", "model": "vendor/model-a", "choices": [{"finish_reason": "error", "error": {"code": "server_error", "message": "mid-stream"}, "message": {"content": ""}}]}
    monkeypatch.setattr(httpx, "post", lambda *a, **k: response(200, body))
    with pytest.raises(ProviderError) as e:
        call(openrouter())
    assert "server_error" in str(e.value)


def test_records_served_model_generation_cost_and_finish_reason(monkeypatch):
    body = {"id": "gen-abc", "model": "vendor/model-a-20261015", "provider": "Vendor", "choices": [{"finish_reason": "tool_calls", "message": {"content": None, "tool_calls": [
        {"id": "c1", "type": "function", "function": {"name": "search_evidence", "arguments": "{}"}},
        {"id": "c2", "type": "function", "function": {"name": "list_services", "arguments": "{}"}}]}}],
        "usage": {"prompt_tokens": 5, "completion_tokens": 2, "cost": 0}}
    monkeypatch.setattr(httpx, "post", lambda *a, **k: response(200, body))
    r = call(openrouter())
    assert (r.served_model, r.generation_id, r.finish_reason, r.cost, r.upstream_provider) == ("vendor/model-a-20261015", "gen-abc", "tool_calls", 0, "Vendor")
    assert r.tool_call.id == "c1" and r.extra_tool_calls == 1
    assert [(c.id, c.name) for c in r.extra_calls] == [("c2", "list_services")], r.extra_calls


def test_extra_tool_calls_tolerate_malformed_entries(monkeypatch):
    body = {"model": "vendor/model-a", "choices": [{"finish_reason": "tool_calls", "message": {"content": None, "tool_calls": [
        {"id": "c1", "type": "function", "function": {"name": "list_services", "arguments": "{}"}},
        {"id": "c2", "function": {"arguments": "{}"}}, "junk", {"function": {"name": "get_evidence", "arguments": "not json"}}]}}]}
    monkeypatch.setattr(httpx, "post", lambda *a, **k: response(200, body))
    r = call(openrouter())
    assert r.extra_tool_calls == 3 and [(c.name, c.arguments) for c in r.extra_calls] == [("get_evidence", "not json")]
    assert r.extra_calls[0].id and r.extra_calls[0].id != "c1"


def test_tool_choice_is_sent_only_when_requested(monkeypatch):
    seen = []
    monkeypatch.setattr(httpx, "post", lambda url, json, timeout, headers: seen.append(json) or response(200, {"choices": [{"message": {"content": "ok"}}]}))
    p = openrouter()
    call(p)
    p.complete([{"role": "user", "content": "x"}], [{"name": "t", "description": "d", "parameters": {}}], temperature=0, max_tokens=10, timeout=5, tool_choice="none")
    assert "tool_choice" not in seen[0] and seen[1]["tool_choice"] == "none" and seen[1]["tools"], "tools stay in the request so the tool history stays valid"


def test_openrouter_headers_and_single_tool_call_request(monkeypatch):
    seen = {}

    def post(url, json, timeout, headers):
        seen.update(body=json, headers=headers)
        return response(200, {"choices": [{"message": {"content": "ok"}}]})
    monkeypatch.setattr(httpx, "post", post)
    monkeypatch.delenv("INCIDENTIQ_APP_URL", raising=False)
    r = call(openrouter())
    assert r.content == "ok" and r.served_model is None and r.cost is None
    assert seen["headers"]["X-Title"] == "IncidentIQ" and "HTTP-Referer" not in seen["headers"]
    assert seen["body"]["parallel_tool_calls"] is False and seen["body"]["model"] == "vendor/model-a"


def test_non_openrouter_sends_no_attribution_headers(monkeypatch):
    seen = {}
    monkeypatch.setattr(httpx, "post", lambda url, json, timeout, headers: seen.update(headers=headers) or response(200, {"choices": [{"message": {"content": "x"}}]}))
    call(make())
    assert set(seen["headers"]) == {"Authorization"}


def test_content_parts_are_joined(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *a, **k: response(200, {"choices": [{"message": {"content": [{"type": "text", "text": "a"}, {"type": "text", "text": "b"}]}}]}))
    assert call(make()).content == "ab"


def test_http_error_reports_provider_code_only(monkeypatch):
    monkeypatch.setattr(httpx, "post", lambda *a, **k: response(402, {"error": {"code": "insufficient_credits", "message": f"key {KEY} has no credits"}}))
    with pytest.raises(ProviderError) as e:
        call(openrouter())
    assert "HTTP 402" in str(e.value) and "insufficient_credits" in str(e.value) and KEY not in str(e.value) and "no credits" not in str(e.value)


def test_repr_never_contains_key():
    assert KEY not in repr(openrouter())
