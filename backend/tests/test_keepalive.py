"""Keep-alive: /ping, the on/off rules, the interval, and a loop that survives failing pings. No real network and no real sleeping."""
import asyncio
import logging
import sqlite3
import httpx
import pytest
from fastapi.testclient import TestClient
from app import keepalive
from app.main import app
PUBLIC = "https://incidentiq.onrender.com"
# ---- /ping --------------------------------------------------------------------------------------------------------------
def test_ping_opens_no_database_connection(monkeypatch):
    """Called without the app lifespan (no migrations run), with every way to open a database made to fail."""
    def refuse(*a, **k):
        raise AssertionError("/ping must not touch the database")
    from app import store as store_module
    monkeypatch.setattr(store_module, "connect", refuse)
    monkeypatch.setattr(sqlite3, "connect", refuse)
    client = TestClient(app)  # no `with`: the lifespan, which initializes the database, does not run
    response = client.get("/ping")
    assert response.status_code == 200 and response.json() == {"ok": True}
@pytest.mark.parametrize("env", [{"INCIDENTIQ_READ_ONLY": "on"}, {"INCIDENTIQ_PUBLIC_DEMO": "on"}, {"INCIDENTIQ_JUDGE_MODE": "on", "INCIDENTIQ_JUDGE_CODE": "c"}])
def test_ping_is_allowed_in_every_mode_without_credentials(monkeypatch, env):
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    assert TestClient(app).get("/ping").json() == {"ok": True}
def test_ping_is_not_in_the_public_api_description():
    assert "/ping" not in app.openapi()["paths"]
def test_access_log_filter_drops_ping_and_keeps_other_requests():
    record = lambda path: logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '%s - "%s %s HTTP/%s" %d', ("1.2.3.4:5", "GET", path, "1.1", 200), None)  # noqa: E731
    f = keepalive._SkipPing()
    assert f.filter(record("/ping")) is False and f.filter(record("/ping?x=1")) is False
    assert f.filter(record("/health")) is True and f.filter(record("/api/ping-pong")) is True
def test_install_log_filter_is_idempotent():
    logger = logging.getLogger("uvicorn.access")
    before = len([f for f in logger.filters if isinstance(f, keepalive._SkipPing)])
    keepalive.install_log_filter()
    keepalive.install_log_filter()
    assert len([f for f in logger.filters if isinstance(f, keepalive._SkipPing)]) == max(1, before)
# ---- on / off -----------------------------------------------------------------------------------------------------------
def test_off_without_a_public_https_base(monkeypatch):
    assert keepalive.enabled() is False
    assert "local machine" in keepalive.status()["reason"]
@pytest.mark.parametrize("url", ["http://localhost:8000", "https://localhost", "https://127.0.0.1", "https://10.0.0.5", "https://192.168.1.2:8443", "https://[::1]",
                                 "https://backend", "https://backend.internal", "https://svc.local", "http://incidentiq.onrender.com", "ftp://x.com", "", "not a url",
                                 "https://user:pw@incidentiq.onrender.com"])
def test_never_uses_localhost_private_or_non_https_addresses(monkeypatch, url):
    monkeypatch.setenv("INCIDENTIQ_KEEPALIVE_URL", url)
    assert keepalive.base_url() is None or url == ""
    if url:
        assert keepalive.enabled() is False
def test_explicit_localhost_is_not_replaced_by_the_render_address(monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_KEEPALIVE_URL", "http://localhost:8000")
    monkeypatch.setenv("RENDER_EXTERNAL_URL", PUBLIC)
    assert keepalive.base_url() is None
def test_render_address_turns_it_on_by_default(monkeypatch):
    monkeypatch.setenv("RENDER_EXTERNAL_URL", PUBLIC + "/")
    assert keepalive.enabled() is True and keepalive.base_url() == PUBLIC
    assert keepalive.status()["enabled"] is True and keepalive.status()["interval_seconds"] == 600
def test_explicit_url_wins_over_render(monkeypatch):
    monkeypatch.setenv("RENDER_EXTERNAL_URL", PUBLIC)
    monkeypatch.setenv("INCIDENTIQ_KEEPALIVE_URL", "https://api.example.org")
    assert keepalive.base_url() == "https://api.example.org"
@pytest.mark.parametrize("value", ["off", "OFF", "0", "false", "no"])
def test_switched_off_even_with_a_public_address(monkeypatch, value):
    monkeypatch.setenv("RENDER_EXTERNAL_URL", PUBLIC)
    monkeypatch.setenv("INCIDENTIQ_KEEPALIVE", value)
    assert keepalive.enabled() is False and keepalive.status()["reason"] == "Turned off"
# ---- interval -----------------------------------------------------------------------------------------------------------
@pytest.mark.parametrize("value,expected", [(None, 600), ("600", 600), ("300", 300), ("450", 450), ("30", 300), ("0", 300), ("-5", 300), ("86400", 600), ("abc", 600), ("301.9", 301)])
def test_interval_is_clamped_to_five_to_ten_minutes(monkeypatch, value, expected):
    if value is not None:
        monkeypatch.setenv("INCIDENTIQ_KEEPALIVE_INTERVAL_SECONDS", value)
    assert keepalive.interval_seconds() == expected
# ---- the loop -----------------------------------------------------------------------------------------------------------
class FakeClient:
    def __init__(self, outcomes):
        self.outcomes, self.calls = list(outcomes), []
    async def __aenter__(self):
        return self
    async def __aexit__(self, *a):
        return False
    async def get(self, url):
        self.calls.append(url)
        outcome = self.outcomes.pop(0)
        if isinstance(outcome, Exception):
            raise outcome
        return httpx.Response(outcome)
def run_loop(monkeypatch, client, loops, jitter=lambda a, b: 0.0):
    monkeypatch.setenv("RENDER_EXTERNAL_URL", PUBLIC)
    slept = []
    async def sleep(seconds):
        slept.append(seconds)
    asyncio.run(keepalive.run_forever(client_factory=lambda: client, sleep=sleep, jitter=jitter, max_loops=loops))
    return slept
def test_a_failing_ping_does_not_raise_and_the_loop_continues(monkeypatch, caplog):
    client = FakeClient([httpx.ConnectError("down"), httpx.ReadTimeout("slow"), 503, 200])
    with caplog.at_level(logging.WARNING, logger="incidentiq.keepalive"):
        slept = run_loop(monkeypatch, client, loops=4)
    assert client.calls == [PUBLIC + "/ping"] * 4  # kept going after every failure
    assert len(slept) == 4 and all(s == 600 for s in slept)  # one interval between pings, no tight retry
    assert len([r for r in caplog.records if r.levelno == logging.WARNING]) == 3  # one warning per failed ping
    assert keepalive.status()["last_result"] == "ok" and keepalive.status()["last_ping_at"]
def test_failure_result_is_reported_in_the_status(monkeypatch):
    run_loop(monkeypatch, FakeClient([httpx.ConnectError("down")]), loops=1)
    assert keepalive.status()["last_result"] == "failed: ConnectError"
def test_waits_one_interval_before_the_first_ping(monkeypatch):
    order = []
    class C(FakeClient):
        async def get(self, url):
            order.append("ping")
            return httpx.Response(200)
    monkeypatch.setenv("RENDER_EXTERNAL_URL", PUBLIC)
    async def sleep(seconds):
        order.append("sleep")
    asyncio.run(keepalive.run_forever(client_factory=lambda: C([]), sleep=sleep, jitter=lambda a, b: 0.0, max_loops=2))
    assert order == ["sleep", "ping", "sleep", "ping"]  # never pings during start-up
def test_jitter_is_at_most_twenty_seconds_either_way(monkeypatch):
    seen = []
    def jitter(low, high):
        seen.append((low, high))
        return high
    slept = run_loop(monkeypatch, FakeClient([200]), loops=1, jitter=jitter)
    assert seen == [(-20.0, 20.0)] and slept == [620]
def test_loop_does_nothing_without_a_public_base_or_when_off(monkeypatch):
    client = FakeClient([200])
    slept = []
    async def sleep(seconds):
        slept.append(seconds)
    asyncio.run(keepalive.run_forever(client_factory=lambda: client, sleep=sleep, max_loops=3))
    assert client.calls == [] and slept == []
def test_default_client_sends_the_keepalive_user_agent_with_a_ten_second_timeout(monkeypatch):
    made = {}
    class Recording(FakeClient):
        def __init__(self, **kwargs):
            made.update(kwargs)
            super().__init__([200])
    monkeypatch.setattr(keepalive.httpx, "AsyncClient", Recording)
    monkeypatch.setenv("RENDER_EXTERNAL_URL", PUBLIC)
    async def sleep(seconds):
        pass
    asyncio.run(keepalive.run_forever(sleep=sleep, jitter=lambda a, b: 0.0, max_loops=1))
    assert made["timeout"] == 10.0 and made["headers"] == {"User-Agent": "IncidentIQ-keepalive"} and made["follow_redirects"] is False
def test_loop_stops_cleanly_on_cancellation(monkeypatch):
    monkeypatch.setenv("RENDER_EXTERNAL_URL", PUBLIC)
    async def main():
        async def never(seconds):
            await asyncio.Event().wait()
        task = asyncio.create_task(keepalive.run_forever(client_factory=lambda: FakeClient([]), sleep=never))
        await asyncio.sleep(0)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
    asyncio.run(main())
# ---- start-up and shutdown ----------------------------------------------------------------------------------------------
def test_started_after_startup_work_and_cancelled_on_shutdown(monkeypatch):
    events = []
    async def fake_loop(**kwargs):
        events.append("started")
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            events.append("cancelled")
            raise
    monkeypatch.setenv("RENDER_EXTERNAL_URL", PUBLIC)
    monkeypatch.setattr(keepalive, "run_forever", fake_loop)
    with TestClient(app) as client:
        assert client.get("/health").status_code == 200  # the server answers while the loop is waiting
    assert events == ["started", "cancelled"]
def test_not_started_locally(monkeypatch):
    called = []
    async def fake_loop(**kwargs):
        called.append(1)
    monkeypatch.setattr(keepalive, "run_forever", fake_loop)
    with TestClient(app):
        pass
    assert called == []
def test_status_is_part_of_the_system_status(client, monkeypatch):
    body = client.get("/health").json()["keepalive"]
    assert set(body) == {"enabled", "interval_seconds", "last_ping_at", "last_result", "reason"} and body["enabled"] is False
