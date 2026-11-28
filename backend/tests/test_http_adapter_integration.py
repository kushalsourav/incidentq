"""Exercises the REAL env-configured OpenAI-compatible adapter over HTTP against a local protocol stub.

The stub is NOT a model and its output is not an investigation result: it only returns canned protocol messages
so that env configuration, the httpx adapter, the runner and persistence can be verified together. A run against a
real model is a separate, manual verification (see docs/KIRO_BUILD_LOG.md).
"""
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import pytest
from tests.conftest import dump_tables

KEY = "sk-stub-KEY-never-store-me"


class Stub:
    def __init__(self, replies):
        self.replies, self.seen = list(replies), []
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                stub.seen.append({"path": self.path, "auth": self.headers.get("Authorization"), "body": body})
                code, payload = stub.replies.pop(0)
                data = json.dumps(payload).encode()
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *a):
                pass
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/v1"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()


def completion(content=None, tool=None):
    message = {"role": "assistant", "content": content}
    if tool:
        message["tool_calls"] = [{"id": "call_1", "type": "function", "function": {"name": tool[0], "arguments": json.dumps(tool[1])}}]
    return 200, {"choices": [{"message": message}], "usage": {"prompt_tokens": 11, "completion_tokens": 7}}


@pytest.fixture
def configured(monkeypatch):
    stubs = []

    def make(replies):
        stub = Stub(replies)
        stubs.append(stub)
        monkeypatch.setenv("INCIDENTIQ_MODEL_PROVIDER", "openai_compatible")
        monkeypatch.setenv("INCIDENTIQ_MODEL_ID", "stub-model-1")
        monkeypatch.setenv("INCIDENTIQ_MODEL_API_KEY", KEY)
        monkeypatch.setenv("INCIDENTIQ_MODEL_BASE_URL", stub.url)
        return stub
    yield make
    for s in stubs:
        s.close()


def test_env_configured_run_over_http(client, evidence_ids, configured):
    ids = evidence_ids("sample_checkout")
    final = json.dumps({"status": "diagnosed", "root_cause": "payment-api connection pool exhaustion", "root_cause_evidence_ids": [ids[2], ids[3]], "confidence": 0.6})
    stub = configured([completion(tool=("search_evidence", {"query": "pool"})), completion(content=final)])
    assert client.get("/health").json()["ai_investigator_available"] is True
    r = client.post("/api/incidents/sample_checkout/investigations")
    assert r.status_code == 202
    run = client.get(f"/api/investigations/{r.json()['id']}").json()
    assert run["status"] == "succeeded", run
    assert run["provider"] == "openai_compatible" and run["model_id"] == "stub-model-1" and (run["tokens_in"], run["tokens_out"]) == (22, 14)
    assert len(stub.seen) == 2 and stub.seen[0]["path"] == "/v1/chat/completions" and stub.seen[0]["auth"] == f"Bearer {KEY}"
    names = {t["function"]["name"] for t in stub.seen[0]["body"]["tools"]}
    assert names == {"search_evidence", "get_evidence", "list_services", "service_summary"}
    assert stub.seen[0]["body"]["temperature"] == 0.0
    tool_msg = [m for m in stub.seen[1]["body"]["messages"] if m["role"] == "tool"][0]["content"]
    assert ids[3] in tool_msg
    assert KEY not in dump_tables() and KEY not in json.dumps(run) and KEY not in client.get("/health").text


def test_http_500_becomes_truthful_failed_run(client, configured):
    configured([(500, {"error": {"message": f"boom {KEY}"}})])
    run_id = client.post("/api/incidents/sample_checkout/investigations").json()["id"]
    run = client.get(f"/api/investigations/{run_id}").json()
    steps = client.get(f"/api/investigations/{run_id}/steps").json()["items"]
    assert run["status"] == "failed" and run["failure_reason"] == "provider_error" and run["answer"] is None
    assert "HTTP 500" in steps[-1]["error"] and KEY not in json.dumps(steps) and KEY not in dump_tables()


def test_unreachable_endpoint_is_failed_not_fabricated(client, monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_MODEL_PROVIDER", "openai_compatible")
    monkeypatch.setenv("INCIDENTIQ_MODEL_ID", "m")
    monkeypatch.setenv("INCIDENTIQ_MODEL_API_KEY", KEY)
    monkeypatch.setenv("INCIDENTIQ_MODEL_BASE_URL", "http://127.0.0.1:1/v1")
    run_id = client.post("/api/incidents/sample_checkout/investigations").json()["id"]
    run = client.get(f"/api/investigations/{run_id}").json()
    assert run["status"] == "failed" and run["answer"] is None


def test_served_model_metadata_is_recorded_in_steps(client, evidence_ids, configured):
    ids = evidence_ids("sample_checkout")
    final = json.dumps({"status": "insufficient_evidence", "summary": "not enough data", "next_checks": ["db metrics"]})
    code, first = completion(tool=("list_services", {}))
    first.update(id="gen-111", model="vendor/served-model")
    first["choices"][0]["finish_reason"] = "tool_calls"
    first["usage"]["cost"] = 0.0004
    configured([(code, first), completion(content=final)])
    run_id = client.post("/api/incidents/sample_checkout/investigations").json()["id"]
    assert client.get(f"/api/investigations/{run_id}").json()["status"] == "succeeded"
    turns = [json.loads(s["result_json"]) for s in client.get(f"/api/investigations/{run_id}/steps").json()["items"] if s["kind"] == "model_turn"]
    assert turns[0]["served_model"] == "vendor/served-model" and turns[0]["generation_id"] == "gen-111"
    assert turns[0]["finish_reason"] == "tool_calls" and turns[0]["cost"] == 0.0004
    assert "served_model" not in turns[1] and "cost" not in turns[1]  # not reported by the provider, so not recorded


def test_http_200_error_body_becomes_failed_run(client, configured):
    configured([(200, {"error": {"code": 502, "message": f"upstream down {KEY}"}})])
    run_id = client.post("/api/incidents/sample_checkout/investigations").json()["id"]
    run = client.get(f"/api/investigations/{run_id}").json()
    steps = client.get(f"/api/investigations/{run_id}/steps").json()["items"]
    assert run["status"] == "failed" and run["failure_reason"] == "provider_error" and run["answer"] is None
    assert "502" in steps[-1]["error"] and KEY not in json.dumps(steps) and KEY not in dump_tables()


def test_persistent_429_is_retried_a_bounded_number_of_times(client, configured, monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_MODEL_MAX_RETRIES", "2")
    monkeypatch.setenv("INCIDENTIQ_MODEL_RETRY_MAX_WAIT_S", "0")  # no real sleeping in tests
    stub = configured([(429, {"error": {"code": 429, "message": "Rate limit exceeded"}}), (200, {"error": {"code": 429, "message": "x"}}),
                       (429, {"error": {"code": 429}}), completion(content="unused")])
    run_id = client.post("/api/incidents/sample_checkout/investigations").json()["id"]
    run = client.get(f"/api/investigations/{run_id}").json()
    steps = client.get(f"/api/investigations/{run_id}/steps").json()["items"]
    assert run["status"] == "failed" and run["failure_reason"] == "rate_limited"
    assert len(stub.seen) == 3 and "429" in steps[-1]["error"] and "2 retries" in steps[-1]["error"]


def test_429_then_success_records_the_retry(client, evidence_ids, configured, monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_MODEL_RETRY_MAX_WAIT_S", "0")
    final = json.dumps({"status": "insufficient_evidence", "summary": "s"})
    configured([(429, {"error": {"code": 429}}), completion(content=final)])
    run_id = client.post("/api/incidents/sample_checkout/investigations").json()["id"]
    assert client.get(f"/api/investigations/{run_id}").json()["status"] == "succeeded"
    turn = [json.loads(s["result_json"]) for s in client.get(f"/api/investigations/{run_id}/steps").json()["items"] if s["kind"] == "model_turn"][0]
    assert turn["rate_limit_retries"] == 1
