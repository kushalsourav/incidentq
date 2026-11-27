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
    assert provider_status() == (True, None)
    p = get_provider()
    assert p.model_id == "some-model" and p.name == "openai_compatible"
    monkeypatch.setenv("INCIDENTIQ_MODEL_PROVIDER", "other")
    assert provider_status()[0] is False
