"""Connectors against documented API shapes (no live service), and the monitoring sync cycle.

CloudWatch: a real boto3 client with botocore's Stubber, which validates parameters and responses against the AWS
service model. OpenSearch: httpx.MockTransport serving documented _search responses. These are fixtures; live
verification against real accounts is pending.
"""
import json
import boto3
import httpx
import pytest
from botocore.stub import Stubber
from app.connectors.base import FetchResult, SourceError
from app.connectors.cloudwatch import CloudWatchLogsConnector
from app.connectors.opensearch import OpenSearchConnector
from app.ingestion import make_record
from app.monitoring import service as mon
from app.monitoring.sync import sync_source
from tests.fakes import FakeSource, ScriptedProvider, final, tool

CW_CFG = {"region": "eu-west-1", "log_group_name": "/aws/ecs/payments", "filter_pattern": "?ERROR ?WARN"}


def cw_client():
    return boto3.client("logs", region_name="eu-west-1", aws_access_key_id="testing", aws_secret_access_key="testing")


def ev(eid, ts, msg, stream="s1"):
    return {"eventId": eid, "timestamp": ts, "message": msg, "logStreamName": stream, "ingestionTime": ts + 5}


# ---------- CloudWatch ----------
def test_cloudwatch_paginates_across_empty_pages_dedups_and_parses_json():
    client = cw_client()
    with Stubber(client) as st:
        base = {"logGroupName": "/aws/ecs/payments", "startTime": 1000, "endTime": 9000, "limit": 100, "filterPattern": "?ERROR ?WARN"}
        st.add_response("filter_log_events", {"events": [ev("1", 1000, "ERROR pool exhausted"), ev("2", 1500, '{"level":"warn","service":"payments","message":"slow query"}')], "nextToken": "t1"}, base)
        st.add_response("filter_log_events", {"events": [], "nextToken": "t2"}, {**base, "nextToken": "t1"})  # empty page, not the end
        st.add_response("filter_log_events", {"events": [ev("2", 1500, "dup"), ev("3", 2000, "INFO ok")]}, {**base, "nextToken": "t2"})
        r = CloudWatchLogsConnector(CW_CFG, client).fetch(1000, 9000, 100)
        st.assert_no_pending_responses()
    assert r.fetched == 3 and r.cursor_ms == 2000 and not r.truncated
    assert [x["level"] for x in r.records] == ["ERROR", "WARN", "INFO"] and r.records[1]["service"] == "payments" and r.records[1]["message"] == "slow query"
    assert r.records[0]["external_id"] == "cw:1" and r.records[0]["ts_utc"] == "1970-01-01T00:00:01Z" and json.loads(r.records[0]["attributes"])["log_stream"] == "s1"


def test_cloudwatch_event_cap_marks_truncated():
    client = cw_client()
    with Stubber(client) as st:
        st.add_response("filter_log_events", {"events": [ev(str(i), 1000 + i, f"ERROR {i}") for i in range(3)], "nextToken": "more"},
                        {"logGroupName": "/aws/ecs/payments", "startTime": 0, "endTime": 5000, "limit": 2, "filterPattern": "?ERROR ?WARN"})
        r = CloudWatchLogsConnector(CW_CFG, client).fetch(0, 5000, 2)
    assert r.fetched == 2 and r.truncated and r.cursor_ms == 1001


@pytest.mark.parametrize("code,expected", [("AccessDeniedException", "access_denied"), ("ResourceNotFoundException", "not_found"),
                                           ("ThrottlingException", "throttled"), ("InvalidParameterException", "invalid_config"), ("SomethingNew", "unknown")])
def test_cloudwatch_errors_are_classified(code, expected):
    client = cw_client()
    with Stubber(client) as st:
        st.add_client_error("filter_log_events", service_error_code=code, service_message="m", http_status_code=400)
        with pytest.raises(SourceError) as exc:
            CloudWatchLogsConnector(CW_CFG, client).fetch(0, 1000, 10)
    assert exc.value.code == expected and "testing" not in str(exc.value)


def test_cloudwatch_no_credentials(monkeypatch):
    from botocore.exceptions import NoCredentialsError

    class Broken:
        def filter_log_events(self, **kw):
            raise NoCredentialsError()
    with pytest.raises(SourceError) as exc:
        CloudWatchLogsConnector(CW_CFG, Broken()).fetch(0, 1, 1)
    assert exc.value.code == "no_credentials"


@pytest.mark.parametrize("cfg", [{"region": "mars-1", "log_group_name": "/x"}, {"region": "eu-west-1", "log_group_name": "bad name!"},
                                 {"region": "eu-west-1", "log_group_name": "/x", "log_stream_name_prefix": "a*b"}])
def test_cloudwatch_config_validation(cfg):
    with pytest.raises(SourceError) as exc:
        CloudWatchLogsConnector(cfg)
    assert exc.value.code == "invalid_config"


def test_cloudwatch_connector_only_calls_read_api():
    import inspect
    from app.connectors import cloudwatch
    src = inspect.getsource(cloudwatch)
    calls = {m for m in ("put_log_events", "create_log", "delete_", "put_retention", "tag_") if m in src}
    assert calls == set() and "filter_log_events" in src


# ---------- OpenSearch ----------
@pytest.fixture
def os_allowed(monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_OPENSEARCH_ALLOWED_HOSTS", "search.internal,localhost")
    monkeypatch.setenv("INCIDENTIQ_OPENSEARCH_PASSWORD", "s3cret-pw")


OS_CFG = {"url": "https://search.internal:9200", "index": "logs-*", "time_field": "@timestamp", "tiebreaker_field": "event.id", "service_field": "service.name",
          "level_field": "log.level", "username": "reader", "password_env": "INCIDENTIQ_OPENSEARCH_PASSWORD"}


def hit(i, ts, msg, level="ERROR", svc="checkout"):
    return {"_index": "logs-2026.11", "_id": f"d{i}", "_source": {"@timestamp": ts, "message": msg, "log": {"level": level}, "service": {"name": svc}, "event": {"id": i}},
            "sort": [ts, i]}


def os_transport(pages, seen):
    def handler(request: httpx.Request):
        seen.append({"method": request.method, "path": request.url.path, "body": json.loads(request.content), "auth": request.headers.get("authorization")})
        return httpx.Response(200, json={"hits": {"hits": pages.pop(0) if pages else []}})
    return httpx.MockTransport(handler)


def test_opensearch_search_after_pagination_and_fields(os_allowed, monkeypatch):
    import app.connectors.opensearch as osmod
    monkeypatch.setattr(osmod, "PAGE", 2)
    seen = []
    pages = [[hit(1, 1000, "pool exhausted"), hit(2, 1000, "timeout", "WARN")], [hit(3, 2000, "ok", "INFO", "payment")]]
    r = OpenSearchConnector(OS_CFG, os_transport(pages, seen)).fetch(500, 3000, 100)
    assert r.fetched == 3 and r.cursor_ms == 2000 and [x["service"] for x in r.records] == ["checkout", "checkout", "payment"] and [x["level"] for x in r.records] == ["ERROR", "WARN", "INFO"]
    assert all(s["method"] == "POST" and s["path"] == "/logs-*/_search" for s in seen) and len(seen) == 2
    q = seen[0]["body"]
    assert q["query"]["bool"]["filter"][0] == {"range": {"@timestamp": {"gte": 500, "lte": 3000, "format": "epoch_millis"}}}
    assert q["sort"] == [{"@timestamp": {"order": "asc"}}, {"event.id": {"order": "asc"}}] and seen[1]["body"]["search_after"] == [1000, 2]
    assert seen[0]["auth"].startswith("Basic ") and r.records[0]["external_id"] == "logs-2026.11/d1"
    assert "s3cret-pw" not in json.dumps(r.records)


@pytest.mark.parametrize("status,code", [(401, "access_denied"), (403, "access_denied"), (404, "not_found"), (429, "throttled"), (500, "bad_response")])
def test_opensearch_http_errors(os_allowed, status, code):
    t = httpx.MockTransport(lambda req: httpx.Response(status, json={"error": "x"}))
    with pytest.raises(SourceError) as exc:
        OpenSearchConnector(OS_CFG, t).fetch(0, 1, 10)
    assert exc.value.code == code


def test_opensearch_malformed_and_unreachable(os_allowed):
    with pytest.raises(SourceError) as exc:
        OpenSearchConnector(OS_CFG, httpx.MockTransport(lambda r: httpx.Response(200, json={"nope": 1}))).fetch(0, 1, 10)
    assert exc.value.code == "bad_response"

    def boom(request):
        raise httpx.ConnectError("refused")
    with pytest.raises(SourceError) as exc:
        OpenSearchConnector(OS_CFG, httpx.MockTransport(boom)).fetch(0, 1, 10)
    assert exc.value.code == "unreachable"


def test_opensearch_missing_password_is_reported(os_allowed, monkeypatch):
    monkeypatch.delenv("INCIDENTIQ_OPENSEARCH_PASSWORD")
    with pytest.raises(SourceError) as exc:
        OpenSearchConnector(OS_CFG, httpx.MockTransport(lambda r: httpx.Response(200, json={"hits": {"hits": []}}))).fetch(0, 1, 10)
    assert exc.value.code == "no_credentials"


@pytest.mark.parametrize("cfg,msg", [
    ({**OS_CFG, "url": "https://evil.example.com"}, "not in INCIDENTIQ_OPENSEARCH_ALLOWED_HOSTS"),
    ({**OS_CFG, "url": "http://search.internal:9200"}, "Plain HTTP"),
    ({**OS_CFG, "url": "https://u:p@search.internal"}, "credentials in the URL"),
    ({**OS_CFG, "url": "https://search.internal/_cluster"}, "without a path"),
    ({**OS_CFG, "index": "Logs/../x"}, "index must be"),
    ({**OS_CFG, "password_env": "HOME"}, "INCIDENTIQ_"),
])
def test_opensearch_config_validation_blocks_ssrf_and_secrets(os_allowed, cfg, msg):
    with pytest.raises(SourceError, match=msg):
        OpenSearchConnector(cfg)


def test_opensearch_without_allowlist_is_refused(monkeypatch):
    monkeypatch.delenv("INCIDENTIQ_OPENSEARCH_ALLOWED_HOSTS", raising=False)
    with pytest.raises(SourceError, match="not in"):
        OpenSearchConnector({**OS_CFG, "url": "http://localhost:9200"})


# ---------- monitoring: sources, sync, freshness, notifications ----------
class FakeConnector:
    def __init__(self, batches):
        self.batches = batches
        self.calls = []

    def fetch(self, start_ms, end_ms, max_events):
        self.calls.append((start_ms, end_ms, max_events))
        item = self.batches.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


def batch(events, truncated=False):
    recs = [make_record(message=m, service=s, level=l, timestamp=t, source_file="cloudwatch:/aws/ecs/payments", external_id=f"cw:{i}") for (i, t, s, l, m) in events]
    return FetchResult(records=recs, fetched=len(recs), cursor_ms=1_763_632_000_000 if recs else None, truncated=truncated)


ERRS = [(i, f"2026-11-20T10:0{i}:00Z", "payments" if i % 2 else "checkout", "ERROR", f"Request timed out after {i}ms") for i in range(1, 6)]


def make_source(client, **over):
    r = client.post("/api/sources", json={"kind": "cloudwatch_logs", "name": "payments prod", "config": CW_CFG, "poll_interval_s": 300, **over})
    assert r.status_code == 201, r.text
    return r.json()


def test_source_validation_api(client):
    assert client.post("/api/sources", json={"kind": "s3", "name": "x", "config": {}}).status_code == 422
    assert client.post("/api/sources", json={"kind": "cloudwatch_logs", "name": "x", "config": {"region": "nope", "log_group_name": "/x"}}).status_code == 422
    assert client.post("/api/sources", json={"kind": "cloudwatch_logs", "name": "x", "config": CW_CFG, "poll_interval_s": 10}).status_code == 422
    assert client.post("/api/sources", json={"kind": "cloudwatch_logs", "name": "x", "config": {**CW_CFG, "max_events_per_sync": 5000, "max_incident_events": 1000}}).status_code == 422
    assert client.post("/api/sources", json={"kind": "opensearch", "name": "x", "config": {**OS_CFG, "url": "https://evil.example.com"}}).status_code == 422
    assert client.get("/api/sources/src_missing").status_code == 404 and client.post("/api/sources/src_missing/sync").status_code == 404


def test_sync_cycle_stores_dedups_detects_notifies_and_reports_freshness(client):
    src = make_source(client)
    assert src["freshness"] == "never_synced" and src["last_success_at"] is None  # never "healthy" without a sync
    conn = FakeConnector([batch(ERRS), batch(ERRS[3:] + [(6, "2026-11-20T10:06:00Z", "payments", "INFO", "recovered")]), SourceError("throttled", "CloudWatch Logs error ThrottlingException"),
                          SourceError("throttled", "again"), batch([])])
    factory = lambda kind, cfg: conn  # noqa: E731
    s1 = sync_source(src["id"], connector_factory=factory, now_ms=1_763_633_000_000)
    assert s1["status"] == "ok" and s1["fetched"] == 5 and s1["inserted"] == 5 and s1["duplicates"] == 0 and s1["new_anomalies"] > 0 and s1["detection_run_id"]
    iid = s1["incident_id"]
    inc = client.get(f"/api/incidents/{iid}").json()
    assert inc["source_kind"] == "live-cloudwatch" and inc["event_count"] == 5 and inc["provenance"]["location"] == "/aws/ecs/payments"
    assert conn.calls[0] == (1_763_633_000_000 - 3600 * 1000, 1_763_633_000_000, 2000)  # first sync: bounded look-back
    s2 = sync_source(src["id"], connector_factory=factory, now_ms=1_763_634_000_000)
    assert s2["inserted"] == 1 and s2["duplicates"] == 2 and s2["incident_id"] == iid and s2["new_anomalies"] == 0  # dedup by event id; nothing new to notify
    assert conn.calls[1][0] == 1_763_632_000_000  # continues from the stored cursor
    assert client.get(f"/api/incidents/{iid}").json()["event_count"] == 6
    s3 = sync_source(src["id"], connector_factory=factory)
    s4 = sync_source(src["id"], connector_factory=factory)
    assert s3["status"] == s4["status"] == "error" and s3["error_code"] == "throttled"
    status = client.get(f"/api/sources/{src['id']}").json()
    assert status["freshness"] == "failing" and status["last_success_at"]
    notes = client.get("/api/notifications").json()
    kinds = [n["kind"] for n in notes["items"]]
    assert kinds.count("sync_failed") == 1 and kinds.count("anomaly_detected") == 1 and notes["unread"] == 2  # one per failure streak
    anomaly = next(n for n in notes["items"] if n["kind"] == "anomaly_detected")
    assert anomaly["incident_id"] == iid and "not confirmed incidents" in anomaly["body"]["note"]
    s5 = sync_source(src["id"], connector_factory=factory)
    assert s5["status"] == "ok" and s5["fetched"] == 0
    assert client.get(f"/api/sources/{src['id']}").json()["freshness"] == "fresh"
    history = client.get(f"/api/sources/{src['id']}/syncs").json()["items"]
    assert [h["status"] for h in history] == ["ok", "error", "error", "ok", "ok"]
    from app.store import connect
    with pytest.raises(Exception):
        with connect() as c:
            c.execute("UPDATE source_syncs SET status='ok' WHERE status='error'")  # finished syncs are immutable
    assert client.post(f"/api/notifications/{anomaly['id']}/read").json() == {"marked": 1}
    assert client.post("/api/notifications/read-all").json() == {"marked": 1}
    assert client.get("/api/notifications?unread=true").json()["items"] == []
    with pytest.raises(Exception):
        with connect() as c:
            c.execute("UPDATE notifications SET title='changed'")
    assert client.post("/api/notifications/ntf_missing/read").status_code == 404


def test_partial_sync_and_rollover(client):
    src = make_source(client, config={**CW_CFG, "max_events_per_sync": 3, "max_incident_events": 1000})
    conn = FakeConnector([batch(ERRS[:3], truncated=True)])
    s = sync_source(src["id"], connector_factory=lambda k, c: conn)
    assert s["status"] == "partial" and "max_events_per_sync=3" in s["error"]
    from app.monitoring.sync import store_records
    source = mon.get_source(src["id"])
    many = [make_record(message=f"m{i}", service="x", source_file="f", external_id=f"x{i}") for i in range(998)]
    iid2, inserted, _ = store_records(source, many)  # 3 + 998 > 1000: rolls over to a new incident
    assert iid2 == f"live_{src['id']}_2" and inserted == 998 and mon.get_source(src["id"])["current_incident_id"] == iid2
    assert "(#2)" in client.get(f"/api/incidents/{iid2}").json()["title"]
    again, inserted2, dups = store_records(mon.get_source(src["id"]), many[:5])
    assert again == iid2 and inserted2 == 0 and dups == 5  # dedup spans the source's incidents


def test_freshness_stale_and_due(client):
    from datetime import datetime, timedelta, timezone
    src = make_source(client)
    sync_source(src["id"], connector_factory=lambda k, c: FakeConnector([batch([])]))
    later = datetime.now(timezone.utc) + timedelta(seconds=3 * 300 + 5)
    assert mon.status(mon.get_source(src["id"]), later)["freshness"] == "stale"
    assert [s["id"] for s in mon.due_sources(later)] == [src["id"]] and mon.due_sources() == []
    mon.set_enabled(src["id"], False)
    assert mon.due_sources(later) == []


def test_bounded_auto_investigation(client, monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_AUTO_INVESTIGATE_DAILY_MAX", "1")
    src = make_source(client, auto_investigate=True)
    provider = ScriptedProvider([tool("list_services", {}), final(status="insufficient_evidence", summary="needs more data")])
    s = sync_source(src["id"], connector_factory=lambda k, c: FakeConnector([batch(ERRS)]), provider_source=FakeSource(provider), run_inline=True)
    assert s["auto_investigation_run_id"]
    run = client.get(f"/api/investigations/{s['auto_investigation_run_id']}").json()
    assert run["status"] == "succeeded" and run["incident_id"] == s["incident_id"] and run["model_id"] == "scripted-model"
    kinds = [n["kind"] for n in client.get("/api/notifications").json()["items"]]
    assert "investigation_started" in kinds and "investigation_completed" in kinds
    more = [(i, f"2026-11-20T11:0{i}:00Z", "db", "ERROR", f"Connection refused {i}") for i in range(7, 10)]
    s2 = sync_source(src["id"], connector_factory=lambda k, c: FakeConnector([batch(more)]), provider_source=FakeSource(ScriptedProvider([])), run_inline=True)
    assert s2["new_anomalies"] > 0 and s2["auto_investigation_run_id"] is None  # daily cap reached
    no_model = make_source(client, name="other", auto_investigate=True)
    s3 = sync_source(no_model["id"], connector_factory=lambda k, c: FakeConnector([batch(ERRS)]), provider_source=FakeSource(None), run_inline=True)
    assert s3["auto_investigation_run_id"] is None  # no model configured: nothing is started or fabricated


def test_sync_endpoint_uses_real_connector_and_records_its_error(client):
    """Without AWS credentials in the test environment the real connector must fail truthfully."""
    import os
    for k in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_SESSION_TOKEN", "AWS_PROFILE"):
        os.environ.pop(k, None)
    os.environ["AWS_CONFIG_FILE"] = "/nonexistent"
    os.environ["AWS_SHARED_CREDENTIALS_FILE"] = "/nonexistent"
    os.environ["AWS_EC2_METADATA_DISABLED"] = "true"
    src = make_source(client)
    r = client.post(f"/api/sources/{src['id']}/sync").json()
    assert r["status"] == "error" and r["error_code"] in ("no_credentials", "unreachable") and r["inserted"] == 0
