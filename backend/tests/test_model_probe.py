import json
import httpx
from app import model_probe
from tests.openrouter_fakes import BASE, FREE_MODEL, catalog_get

KEY = "sk-probe-KEY-never-print"


def _env(monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_MODEL_PROVIDER", "openai_compatible")
    monkeypatch.setenv("INCIDENTIQ_MODEL_ID", FREE_MODEL)
    monkeypatch.setenv("INCIDENTIQ_MODEL_API_KEY", KEY)
    monkeypatch.setenv("INCIDENTIQ_MODEL_BASE_URL", BASE)
    monkeypatch.setattr(httpx, "get", catalog_get())


def _resp(body, status=200):
    return httpx.Response(status, json=body, request=httpx.Request("POST", f"{BASE}/chat/completions"))


def test_unconfigured_reports_missing_names(client):
    report = model_probe.probe()
    assert report["ok"] is False and "INCIDENTIQ_MODEL_ID" in report["error"]


def test_paid_model_is_rejected_before_any_request(client, monkeypatch):
    _env(monkeypatch)
    monkeypatch.setattr(httpx, "post", lambda *a, **k: (_ for _ in ()).throw(AssertionError("no request may be sent")))
    report = model_probe.probe("openai/gpt-4.1-mini")
    assert report["ok"] is False and "free-only" in report["error"].lower()


def test_two_turn_tool_calling_and_structured_answer(client, monkeypatch):
    _env(monkeypatch)
    sent = []

    def post(url, json, timeout, headers):
        sent.append(json)
        if len(sent) == 1:
            marker = json["messages"][-1]["content"].split('"')[1]
            return _resp({"id": "gen-1", "model": "vendor/model-a-20261015:free", "choices": [{"finish_reason": "tool_calls", "message": {"content": None, "tool_calls": [
                {"id": "c1", "type": "function", "function": {"name": "echo_marker", "arguments": f'{{"marker": "{marker}"}}'}}]}}],
                "usage": {"prompt_tokens": 40, "completion_tokens": 9, "cost": 0}})
        return _resp({"id": "gen-2", "model": "vendor/model-a-20261015:free", "choices": [{"finish_reason": "stop", "message": {
            "content": '```json\n{"status": "insufficient_evidence", "summary": "probe", "next_checks": ["none"], "confidence": 0.1}\n```'}}]})
    monkeypatch.setattr(httpx, "post", post)
    report = model_probe.probe()
    assert report["ok"] is True and report["turn1"]["arguments_valid"] is True and report["turn2"]["answer_parsed"] is True
    assert report["capacity_before"]["remaining"] == 990 and report["verification_id"].startswith("mver_")
    assert sent[1]["messages"][-3]["tool_calls"][0]["id"] == "c1" and sent[1]["messages"][-2]["role"] == "tool"
    assert sent[0]["provider"]["max_price"]["completion"] == 0 and sent[0]["provider"]["allow_fallbacks"] is False and "models" not in sent[0]
    blob = json.dumps(report)
    assert KEY not in blob and "openrouter.ai" not in blob and "sk-or-v1" not in blob


def test_malformed_final_answer_is_reported_not_passed(client, monkeypatch):
    _env(monkeypatch)
    replies = iter([
        {"choices": [{"message": {"tool_calls": [{"id": "c1", "function": {"name": "echo_marker", "arguments": "{}"}}]}}]},
    ])
    monkeypatch.setattr(httpx, "post", lambda *a, **k: _resp(next(replies)))
    report = model_probe.probe()
    assert report["ok"] is False and report["turn1"]["arguments_valid"] is False  # wrong marker


def test_truncated_json_answer_fails_parse(client, monkeypatch):
    _env(monkeypatch)
    sent = []

    def post(url, json, timeout, headers):
        sent.append(1)
        if len(sent) == 1:
            marker = json["messages"][-1]["content"].split('"')[1]
            return _resp({"choices": [{"message": {"tool_calls": [{"id": "c1", "function": {"name": "echo_marker", "arguments": f'{{"marker": "{marker}"}}'}}]}}]})
        return _resp({"choices": [{"finish_reason": "length", "message": {"content": '{"status": "insufficient_evid'}}]})
    monkeypatch.setattr(httpx, "post", post)
    report = model_probe.probe()
    assert report["ok"] is False and report["turn2"]["answer_parsed"] is False and report["turn2"]["finish_reason"] == "length"


def test_model_without_tool_call_fails(client, monkeypatch):
    _env(monkeypatch)
    monkeypatch.setattr(httpx, "post", lambda *a, **k: _resp({"choices": [{"finish_reason": "stop", "message": {"content": "I cannot call tools"}}]}))
    report = model_probe.probe()
    assert report["ok"] is False and report["turn1"]["arguments_valid"] is False


def test_provider_error_is_reported_without_body(client, monkeypatch):
    _env(monkeypatch)
    monkeypatch.setattr(httpx, "post", lambda *a, **k: _resp({"error": {"code": 404, "message": f"No endpoints support tools {KEY}"}}, 404))
    report = model_probe.probe()
    assert report["ok"] is False and "HTTP 404" in report["error"] and KEY not in json.dumps(report)


def test_capacity_only_sends_no_completion(client, monkeypatch):
    _env(monkeypatch)
    monkeypatch.setattr(httpx, "post", lambda *a, **k: (_ for _ in ()).throw(AssertionError("no completion request")))
    report = model_probe.probe(capacity_only=True)
    assert report["ok"] is True and report["capacity_before"] == {"used": 10, "limit": 1000, "remaining": 990}
