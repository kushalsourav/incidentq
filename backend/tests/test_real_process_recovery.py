"""Restart, crash recovery, cancellation and re-evaluation against a REAL uvicorn process.

The model endpoint is a local protocol stub (see test_http_adapter_integration.py): it is not a model, and the
runs here are not investigation results. The test exercises persistence and recovery behavior of the real process.
"""
import json
import os
import signal
import socket
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import httpx
import pytest

BACKEND = Path(__file__).resolve().parents[1]


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class HoldingStub:
    """Replies from a queue. A reply of 'HOLD' blocks until released (or 60 s), simulating a stuck model call."""

    def __init__(self):
        self.queue: list = []
        self.release = threading.Event()
        self.holding = threading.Event()
        stub = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                self.rfile.read(int(self.headers["Content-Length"]))
                item = stub.queue.pop(0)
                if item == "HOLD":
                    stub.holding.set()
                    stub.release.wait(60)
                    item = {"role": "assistant", "content": "{}"}
                payload = json.dumps({"choices": [{"message": item() if callable(item) else item}], "usage": {"prompt_tokens": 1, "completion_tokens": 1}}).encode()
                try:
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                except OSError:
                    pass

            def log_message(self, *a):
                pass
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/v1"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.release.set()
        self.server.shutdown()
        self.server.server_close()


def tool_reply():
    return {"role": "assistant", "content": None, "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "search_evidence", "arguments": json.dumps({"query": "pool"})}}]}


class Server:
    def __init__(self, db: Path, stub_url: str, env_file: Path):
        self.port, self.db, self.stub_url, self.env_file, self.proc = free_port(), db, stub_url, env_file, None

    @property
    def base(self):
        return f"http://127.0.0.1:{self.port}"

    def start(self):
        env = {**os.environ, "INCIDENTIQ_DB_PATH": str(self.db), "INCIDENTIQ_MODEL_PROVIDER": "openai_compatible", "INCIDENTIQ_MODEL_ID": "protocol-stub",
               "INCIDENTIQ_MODEL_API_KEY": "stub-key-not-real", "INCIDENTIQ_MODEL_BASE_URL": self.stub_url, "INCIDENTIQ_ENV_FILE": str(self.env_file)}
        self.proc = subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(self.port)],
                                     cwd=BACKEND, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                if httpx.get(f"{self.base}/health", timeout=1).status_code == 200:
                    return
            except httpx.HTTPError:
                time.sleep(0.2)
        raise AssertionError("server did not start")

    def kill(self):
        if self.proc and self.proc.poll() is None:
            self.proc.send_signal(signal.SIGKILL)
            self.proc.wait(10)

    def stop(self):
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:
                self.proc.wait(10)
            except subprocess.TimeoutExpired:
                self.proc.kill()


def wait_for(fn, timeout=20, msg="condition"):
    end = time.time() + timeout
    while time.time() < end:
        value = fn()
        if value:
            return value
        time.sleep(0.15)
    raise AssertionError(f"timed out waiting for {msg}")


def test_restart_crash_recovery_cancel_and_reevaluation(tmp_path):
    stub = HoldingStub()
    server = Server(tmp_path / "real.sqlite", stub.url, tmp_path / "none.env")
    try:
        server.start()
        api = lambda path: f"{server.base}{path}"  # noqa: E731
        ids = {r["source_line"]: r["id"] for r in httpx.get(api("/api/incidents/sample_checkout/evidence")).json()["items"]}
        final = lambda: {"role": "assistant", "content": json.dumps({"status": "diagnosed", "root_cause": "payment-api connection pool exhaustion", "root_cause_evidence_ids": [ids[2], ids[3]], "confidence": 0.5})}  # noqa: E731

        # Run A: completes. Evaluate it.
        stub.queue += [tool_reply, final]
        a = httpx.post(api("/api/incidents/sample_checkout/investigations")).json()["id"]
        run_a = wait_for(lambda: (r := httpx.get(api(f"/api/investigations/{a}")).json())["status"] == "succeeded" and r, msg="run A")
        ev1 = httpx.post(api(f"/api/investigations/{a}/evaluations")).json()
        ev1_full = httpx.get(api(f"/api/evaluations/{ev1['id']}")).json()  # the full (ground-truth) view, compared after restart

        # Run B: the model call hangs, then the server process is killed (SIGKILL) mid-run.
        stub.queue += [tool_reply, "HOLD"]
        b = httpx.post(api("/api/incidents/sample_checkout/investigations")).json()["id"]
        wait_for(lambda: stub.holding.is_set(), msg="stub to be holding run B")
        steps_before = httpx.get(api(f"/api/investigations/{b}/steps")).json()["items"]
        assert any(s["kind"] == "tool_call" for s in steps_before)
        assert httpx.get(api(f"/api/investigations/{b}")).json()["status"] == "running"
        assert httpx.post(api("/api/incidents/sample_checkout/investigations")).status_code == 409  # one active run
        server.kill()
        stub.release.set()
        stub.release = threading.Event()
        stub.holding = threading.Event()

        # Restart on the same database.
        server.port = free_port()
        server.start()
        run_b = httpx.get(api(f"/api/investigations/{b}")).json()
        assert run_b["status"] == "failed" and run_b["failure_reason"] == "interrupted_by_restart" and run_b["answer"] is None
        steps_after = httpx.get(api(f"/api/investigations/{b}/steps")).json()["items"]
        assert [s["ordinal"] for s in steps_after][:len(steps_before)] == [s["ordinal"] for s in steps_before]  # partial trace preserved

        # Saved run A and its evaluation survived the crash and restart unchanged.
        assert httpx.get(api(f"/api/investigations/{a}")).json()["content_hash"] == run_a["content_hash"]
        assert httpx.get(api(f"/api/evaluations/{ev1['id']}")).json()["metrics"] == ev1_full["metrics"]

        # Re-evaluating after the restart reproduces identical metrics and adds a history row.
        ev2 = httpx.post(api(f"/api/investigations/{a}/evaluations")).json()
        assert ev2["id"] != ev1["id"] and ev2["metrics"] == ev1["metrics"] and ev2["failures"] == ev1["failures"] and ev2["overall_score"] == ev1["overall_score"]
        assert len(httpx.get(api(f"/api/investigations/{a}/evaluations")).json()["items"]) == 2

        # The interrupted run is terminal, so it can be evaluated (no answer, so no score) and a new run is allowed.
        evb = httpx.post(api(f"/api/investigations/{b}/evaluations")).json()
        assert evb["overall_score"] is None
        stub.queue += [tool_reply, "HOLD"]
        d = httpx.post(api("/api/incidents/sample_checkout/investigations"))
        assert d.status_code == 202
        d_id = d.json()["id"]
        wait_for(lambda: stub.holding.is_set(), msg="stub holding run D")

        # Cancel a running run: it is flagged, then ends 'cancelled' at the next step boundary.
        assert httpx.post(api(f"/api/investigations/{d_id}/cancel")).json() == {"state": "cancelling"}
        stub.release.set()
        run_d = wait_for(lambda: (r := httpx.get(api(f"/api/investigations/{d_id}")).json())["status"] == "cancelled" and r, msg="run D cancelled")
        assert run_d["failure_reason"] == "cancelled_by_user"
        assert httpx.post(api(f"/api/investigations/{d_id}/cancel")).status_code == 409
    finally:
        server.stop()
        stub.close()
