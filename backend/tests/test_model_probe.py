import json
import httpx
from app import model_probe

KEY = "sk-probe-KEY-never-print"


def _env(monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_MODEL_PROVIDER", "openai_compatible")
    monkeypatch.setenv("INCIDENTIQ_MODEL_ID", "vendor/model-a")
    monkeypatch.setenv("INCIDENTIQ_MODEL_API_KEY", KEY)
    monkeypatch.setenv("INCIDENTIQ_MODEL_BASE_URL", "https://openrouter.ai/api/v1")


def _resp(body):
    return httpx.Response(200, json=body, request=httpx.Request("POST", "https://openrouter.ai/api/v1/chat/completions"))


def test_unconfigured_reports_missing_names(monkeypatch):
    for name in ("INCIDENTIQ_MODEL_PROVIDER", "INCIDENTIQ_MODEL_ID", "INCIDENTIQ_MODEL_API_KEY"):
        monkeypatch.delenv(name, raising=False)
    report = model_probe.probe()
    assert report["ok"] is False and "INCIDENTIQ_MODEL_ID" in report["error"]


def test_two_turn_tool_calling_passes_and_never_prints_key(monkeypatch):
    _env(monkeypatch)
    sent = []

    def post(url, json, timeout, headers):
        sent.append(json)
        if len(sent) == 1:
            marker = json["messages"][-1]["content"].split('"')[1]
            return _resp({"id": "gen-1", "model": "vendor/model-a-0601", "choices": [{"finish_reason": "tool_calls", "message": {"content": None, "tool_calls": [
                {"id": "c1", "type": "function", "function": {"name": "echo_marker", "arguments": f'{{"marker": "{marker}"}}'}}]}}],
                "usage": {"prompt_tokens": 40, "completion_tokens": 9, "cost": 0.0001}})
        return _resp({"id": "gen-2", "model": "vendor/model-a-0601", "choices": [{"finish_reason": "stop", "message": {"content": "done"}}]})
    monkeypatch.setattr(httpx, "post", post)
    report = model_probe.probe()
    assert report["ok"] is True and report["turn1"]["arguments_valid"] is True and report["turn1"]["served_model"] == "vendor/model-a-0601"
    assert sent[1]["messages"][-1]["role"] == "tool" and sent[1]["messages"][-2]["tool_calls"][0]["id"] == "c1"
    assert KEY not in json.dumps(report) and "openrouter.ai" not in json.dumps(report)


def test_model_without_tool_call_fails(monkeypatch):
    _env(monkeypatch)
    monkeypatch.setattr(httpx, "post", lambda *a, **k: _resp({"choices": [{"finish_reason": "stop", "message": {"content": "I cannot call tools"}}]}))
    report = model_probe.probe()
    assert report["ok"] is False and report["turn1"]["arguments_valid"] is False


def test_provider_error_is_reported_without_body(monkeypatch):
    _env(monkeypatch)
    monkeypatch.setattr(httpx, "post", lambda *a, **k: httpx.Response(404, json={"error": {"code": 404, "message": f"No endpoints support tools {KEY}"}},
                                                                      request=httpx.Request("POST", "https://x")))
    report = model_probe.probe()
    assert report["ok"] is False and "HTTP 404" in report["error"] and KEY not in json.dumps(report)
