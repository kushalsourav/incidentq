"""Judge mode: the code on every write, open reads, shared daily limits, seeding from the snapshot, scheduler off. Scripted provider, no network."""
import json
import os
import re
import sqlite3
from pathlib import Path
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from app import api_orchestrator, cases, judge
from app.evaluation import service as evaluation_service
from app.ingestion import insert_incident, parse_evidence
from app.main import allowed_origins, app
from app.monitoring import scheduler
from app.store import initialize
from tests.conftest import UNLABELED_FIXTURE
from tests.fakes import ScriptedProvider, final
CODE = "correct horse battery staple"
H = {"X-Judge-Code": CODE}
def judge_on(monkeypatch, code=CODE):
    monkeypatch.setenv("INCIDENTIQ_JUDGE_MODE", "on")
    if code:
        monkeypatch.setenv("INCIDENTIQ_JUDGE_CODE", code)
def write_routes():
    """Every method other than GET in the API description, with path parameters filled in. A route added later shows up here by itself."""
    out = []
    for path, methods in app.openapi()["paths"].items():
        for method in methods:
            if method.upper() not in ("GET", "HEAD", "OPTIONS"):
                out.append((method.upper(), re.sub(r"\{[^}]+\}", "x", path)))
    return sorted(out)
def read_routes():
    return sorted(path for path, methods in app.openapi()["paths"].items() if "get" in methods and "{" not in path and path not in ("/api/orchestrator/runs/{run_id}/events",))
def test_the_route_list_covers_the_writes_that_matter():
    routes = set(write_routes())
    for expected in [("POST", "/api/incidents/x/investigations"), ("POST", "/api/live/replays"), ("POST", "/api/orchestrator/runs"), ("POST", "/api/orchestrator/runs/x/approve"),
                     ("POST", "/api/proposals/x/improve-with-agent"), ("POST", "/api/incidents/public-outage"), ("POST", "/api/incidents/upload"), ("POST", "/api/benchmarks"),
                     ("POST", "/api/agent-versions/x/activate"), ("POST", "/api/sources/x/sync")]:
        assert expected in routes, expected
    assert len(routes) > 30
# ---- the code -----------------------------------------------------------------------------------------------------------
def test_every_write_route_needs_the_code(client, monkeypatch):
    judge_on(monkeypatch)
    for method, path in write_routes():
        missing = client.request(method, path)
        assert missing.status_code == 401 and missing.json()["judge"] == "missing", (method, path)
        wrong = client.request(method, path, headers={"X-Judge-Code": "nope"})
        assert wrong.status_code == 401 and wrong.json()["judge"] == "wrong", (method, path)
        assert CODE not in missing.text + wrong.text
def test_the_code_is_refused_before_the_body_is_read_or_validated(client, monkeypatch):
    judge_on(monkeypatch)
    r = client.post("/api/incidents/upload", data={"title": ""}, files={"file": ("a.jsonl", b"x", "text/plain")})
    assert r.status_code == 401  # not 422
def test_with_the_right_code_the_request_reaches_the_route(client, monkeypatch):
    judge_on(monkeypatch)
    assert client.post("/api/judge/check", headers=H).json() == {"ok": True, "judge_mode": True}
    assert client.post("/api/incidents/nope/notes", headers=H, json={"body": "x"}).status_code in (404, 422)  # the route answered, not the gate
    assert client.post("/api/incidents/upload", headers=H, data={"title": "Mine"}, files={"file": ("mine.jsonl", UNLABELED_FIXTURE, "application/x-ndjson")}).status_code == 201
def test_reading_stays_open(client, monkeypatch):
    judge_on(monkeypatch)
    for path in read_routes():
        assert client.get(path).status_code != 401, path
    assert client.get("/health").status_code == 200 and client.get("/api/incidents").status_code == 200 and client.get("/ping").status_code == 200
    assert client.options("/api/incidents/upload", headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "POST"}).status_code == 200
def test_the_code_is_compared_with_compare_digest(client, monkeypatch):
    judge_on(monkeypatch)
    seen = []
    real = judge.hmac.compare_digest
    monkeypatch.setattr(judge.hmac, "compare_digest", lambda a, b: (seen.append((a, b)), real(a, b))[1])
    client.post("/api/judge/check", headers={"X-Judge-Code": "wrong"})
    client.post("/api/judge/check", headers=H)
    assert seen == [(b"wrong", CODE.encode()), (CODE.encode(), CODE.encode())]
def test_similar_codes_are_refused(client, monkeypatch):
    judge_on(monkeypatch)
    for bad in (CODE + " ", CODE[:-1], CODE.upper(), "", " "):
        assert client.post("/api/judge/check", headers={"X-Judge-Code": bad}).status_code == 401, repr(bad)
def test_no_code_configured_refuses_every_write_but_reads_stay_open(client, monkeypatch):
    judge_on(monkeypatch, code=None)
    r = client.post("/api/judge/check", headers=H)
    assert r.status_code == 503 and r.json()["judge"] == "not_configured"
    assert client.post("/api/incidents/x/notes", headers=H, json={}).status_code == 503
    assert client.get("/api/incidents").status_code == 200
def test_typos_in_the_mode_value_fail_closed(client, monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_JUDGE_MODE", "enabeld")
    monkeypatch.setenv("INCIDENTIQ_JUDGE_CODE", CODE)
    assert client.post("/api/judge/check").status_code == 401
def test_without_judge_mode_nothing_changes(client):
    assert client.post("/api/judge/check").json() == {"ok": True, "judge_mode": False}
    assert client.post("/api/incidents/x/notes", json={"body": "x"}).status_code in (404, 422)
    assert client.get("/health").json()["judge"] == {"enabled": False}
def test_health_in_judge_mode_explains_the_limits_and_never_shows_the_code(client, monkeypatch):
    judge_on(monkeypatch)
    body = client.get("/health").json()["judge"]
    assert body["enabled"] is True and body["code_configured"] is True and body["usage"]["loop"]["limit"] == 8 and body["usage"]["investigation"]["limit"] == 40
    assert "shared by all judges" in body["note"] and "restarts" in body["note"] and CODE not in json.dumps(client.get("/health").json())
# ---- daily limits -------------------------------------------------------------------------------------------------------
def test_default_limits_and_overrides(monkeypatch):
    assert (judge.limit("loop"), judge.limit("investigation")) == (8, 40)
    monkeypatch.setenv("INCIDENTIQ_JUDGE_LOOPS_PER_DAY", "3")
    monkeypatch.setenv("INCIDENTIQ_JUDGE_INVESTIGATIONS_PER_DAY", "junk")
    assert (judge.limit("loop"), judge.limit("investigation")) == (3, 40)
def test_reserve_counts_until_the_limit_then_says_so_plainly(monkeypatch):
    judge_on(monkeypatch)
    monkeypatch.setenv("INCIDENTIQ_JUDGE_LOOPS_PER_DAY", "2")
    assert judge.reserve("loop") and judge.reserve("loop")
    with pytest.raises(HTTPException) as exc:
        judge.reserve("loop")
    assert exc.value.status_code == 429 and "limit of 2 improvement loops" in exc.value.detail and "all judges" in exc.value.detail and "00:00 UTC" in exc.value.detail
    assert judge.reserve("investigation")  # the other limit is separate
    judge.refund("loop")
    assert judge.reserve("loop") and judge.usage()["loop"] == {"used": 2, "limit": 2}
def test_the_count_starts_again_on_a_new_day(monkeypatch):
    judge_on(monkeypatch)
    monkeypatch.setenv("INCIDENTIQ_JUDGE_LOOPS_PER_DAY", "1")
    judge.reserve("loop")
    judge._used["day"] = "2000-01-01"
    assert judge.reserve("loop") is True
def test_nothing_is_counted_outside_judge_mode():
    assert judge.reserve("loop") is False and judge.usage()["loop"]["used"] == 0
def test_investigation_limit_is_enforced_on_the_route(client, use_provider, monkeypatch):
    judge_on(monkeypatch)
    monkeypatch.setenv("INCIDENTIQ_JUDGE_INVESTIGATIONS_PER_DAY", "1")
    use_provider(ScriptedProvider([final(status="insufficient_evidence", summary="x", next_checks=["y"], confidence=0.1)] * 2))
    ids = [i["id"] for i in client.get("/api/incidents").json()["items"]][:2]
    first = client.post(f"/api/incidents/{ids[0]}/investigations", headers=H)
    assert first.status_code == 202
    second = client.post(f"/api/incidents/{ids[1]}/investigations", headers=H)
    assert second.status_code == 429 and "limit of 1 investigations for all judges" in second.json()["detail"]
    assert client.get(f"/api/incidents/{ids[0]}/investigations").status_code == 200  # reading is unaffected
def test_a_refused_investigation_does_not_use_up_the_limit(client, use_provider, monkeypatch):
    judge_on(monkeypatch)
    use_provider(ScriptedProvider([]))
    assert client.post("/api/incidents/does-not-exist/investigations", headers=H).status_code == 404
    assert judge.usage()["investigation"]["used"] == 0
@pytest.mark.parametrize("method,path,body", [("post", "/api/benchmarks", {"agent_version": "v1"}), ("post", "/api/orchestrator/runs", {"mode": "improve_only"}),
                                              ("post", "/api/live/replays", {})])
def test_loop_limit_is_enforced_on_loop_routes(client, use_provider, monkeypatch, method, path, body):
    judge_on(monkeypatch)
    monkeypatch.setenv("INCIDENTIQ_JUDGE_LOOPS_PER_DAY", "0")
    use_provider(ScriptedProvider([]))
    r = getattr(client, method)(path, headers=H, json=body)
    assert r.status_code == 429 and "improvement loops" in r.json()["detail"]
def test_improve_with_agent_counts_as_a_loop(client, monkeypatch):
    judge_on(monkeypatch)
    monkeypatch.setenv("INCIDENTIQ_JUDGE_LOOPS_PER_DAY", "0")
    monkeypatch.setattr(api_orchestrator.proposals, "get", lambda pid: {"id": pid})
    assert client.post("/api/proposals/p1/improve-with-agent", headers=H).status_code == 429
@pytest.mark.parametrize("body,kind", [({"mode": "live", "incident_id": "x"}, "loop"), ({"mode": "live", "incident_id": "x", "full_loop": False}, "investigation"),
                                       ({"mode": "improve_only"}, "loop"), ({"mode": "live", "replay": {}, "full_loop": False}, "investigation")])
def test_runs_are_classified_as_loops_or_investigations(client, monkeypatch, body, kind):
    judge_on(monkeypatch)
    seen = []
    def spy(k):
        seen.append(k)
        raise HTTPException(429, "stop")
    monkeypatch.setattr(judge, "reserve", spy)
    assert client.post("/api/orchestrator/runs", headers=H, json=body).status_code == 429
    assert seen == [kind]
def test_a_run_that_fails_to_start_gives_its_count_back(client, monkeypatch):
    judge_on(monkeypatch)
    assert client.post("/api/orchestrator/runs", headers=H, json={"mode": "live"}).status_code == 422  # a live run needs an incident
    assert judge.usage()["loop"]["used"] == 0
# ---- the database starts from the demo snapshot -------------------------------------------------------------------------
def make_db(path: Path, title: str):
    path.parent.mkdir(parents=True, exist_ok=True)
    previous = os.environ.get("INCIDENTIQ_DB_PATH")
    os.environ["INCIDENTIQ_DB_PATH"] = str(path)
    try:
        initialize()
        insert_incident(title, "user-upload", parse_evidence(UNLABELED_FIXTURE, "a.jsonl"))
    finally:
        os.environ["INCIDENTIQ_DB_PATH"] = previous or ""
    with sqlite3.connect(path) as conn:
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        conn.execute("PRAGMA journal_mode=DELETE")
    conn.close()
def test_every_start_replaces_the_database_with_the_snapshot(tmp_path, monkeypatch):
    snapshot, target = tmp_path / "snap" / "demo.sqlite", tmp_path / "run" / "live.sqlite"
    make_db(snapshot, "From the snapshot")
    make_db(target, "Left from the last session")
    Path(str(target) + "-wal").write_bytes(b"junk")
    judge_on(monkeypatch)
    monkeypatch.setenv("INCIDENTIQ_JUDGE_REQUIRE_PETSHOP", "off")  # these snapshots are tiny: the start-up check for replayable PetShop cases has its own rule
    monkeypatch.setenv("INCIDENTIQ_DB_PATH", str(target))
    monkeypatch.setenv("INCIDENTIQ_DEMO_SNAPSHOT_FILE", str(snapshot))
    for _ in range(2):  # two starts in a row
        with TestClient(app) as c:
            titles = [i["title"] for i in c.get("/api/incidents").json()["items"]]
            assert "From the snapshot" in titles and "Left from the last session" not in titles
            c.post("/api/incidents/upload", headers=H, data={"title": "A judge's upload"}, files={"file": ("mine.jsonl", UNLABELED_FIXTURE, "application/x-ndjson")})
    with sqlite3.connect(snapshot) as conn:  # the snapshot itself is only ever read
        assert [r[0] for r in conn.execute("SELECT title FROM incidents")] == ["From the snapshot"]
    conn.close()
def test_a_judges_upload_does_not_survive_a_restart(tmp_path, monkeypatch):
    snapshot, target = tmp_path / "snap.sqlite", tmp_path / "run" / "live.sqlite"
    make_db(snapshot, "Saved case")
    judge_on(monkeypatch)
    monkeypatch.setenv("INCIDENTIQ_JUDGE_REQUIRE_PETSHOP", "off")
    monkeypatch.setenv("INCIDENTIQ_DB_PATH", str(target))
    monkeypatch.setenv("INCIDENTIQ_DEMO_SNAPSHOT_FILE", str(snapshot))
    with TestClient(app) as c:
        assert c.post("/api/incidents/upload", headers=H, data={"title": "Temporary"}, files={"file": ("m.jsonl", UNLABELED_FIXTURE, "application/x-ndjson")}).status_code == 201
        assert "Temporary" in [i["title"] for i in c.get("/api/incidents").json()["items"]]
    with TestClient(app) as c:
        assert "Temporary" not in [i["title"] for i in c.get("/api/incidents").json()["items"]]
def test_no_snapshot_means_no_start(tmp_path, monkeypatch):
    judge_on(monkeypatch)
    monkeypatch.setenv("INCIDENTIQ_DB_PATH", str(tmp_path / "live.sqlite"))
    monkeypatch.setenv("INCIDENTIQ_DEMO_SNAPSHOT_FILE", str(tmp_path / "missing.sqlite"))
    with pytest.raises(judge.SnapshotError):
        with TestClient(app):
            pass
    assert not (tmp_path / "live.sqlite").exists()  # no empty database is created instead
    (tmp_path / "text.sqlite").write_text("not a database")
    monkeypatch.setenv("INCIDENTIQ_DEMO_SNAPSHOT_FILE", str(tmp_path / "text.sqlite"))
    with pytest.raises(judge.SnapshotError):
        judge.seed_database()
    (tmp_path / "empty.sqlite").write_bytes(b"")
    monkeypatch.setenv("INCIDENTIQ_DEMO_SNAPSHOT_FILE", str(tmp_path / "empty.sqlite"))
    with pytest.raises(judge.SnapshotError):
        judge.seed_database()
def test_never_reads_or_replaces_anything_in_backend_data(tmp_path, monkeypatch):
    judge_on(monkeypatch)
    data_dir = judge.PROTECTED_DATA_DIR
    good = tmp_path / "snap.sqlite"
    make_db(good, "x")
    precious = data_dir / "judge_test_must_not_be_touched.sqlite"
    existed = precious.exists()
    monkeypatch.setenv("INCIDENTIQ_DEMO_SNAPSHOT_FILE", str(good))
    monkeypatch.setenv("INCIDENTIQ_DB_PATH", str(precious))
    with pytest.raises(judge.SnapshotError, match="backend/data"):
        judge.seed_database()
    assert precious.exists() == existed
    monkeypatch.setenv("INCIDENTIQ_DB_PATH", str(tmp_path / "run.sqlite"))
    monkeypatch.setenv("INCIDENTIQ_DEMO_SNAPSHOT_FILE", str(data_dir / "incidentiq.sqlite"))
    with pytest.raises(judge.SnapshotError, match="backend/data"):
        judge.seed_database()
    link = tmp_path / "link"
    link.symlink_to(data_dir, target_is_directory=True)
    monkeypatch.setenv("INCIDENTIQ_DEMO_SNAPSHOT_FILE", str(link / "incidentiq.sqlite"))
    with pytest.raises(judge.SnapshotError):
        judge.seed_database()  # the check is on resolved paths, so a symlink does not get around it
def test_seeding_does_nothing_outside_judge_mode(tmp_path, monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_DB_PATH", str(tmp_path / "keep.sqlite"))
    (tmp_path / "keep.sqlite").write_bytes(b"SQLite format 3\0mine")
    assert judge.seed_database() is None and (tmp_path / "keep.sqlite").read_bytes().endswith(b"mine")
# ---- the rest of judge mode ---------------------------------------------------------------------------------------------
def test_scheduler_is_off_in_judge_mode(monkeypatch):
    monkeypatch.setenv("INCIDENTIQ_SCHEDULER", "on")
    assert scheduler.enabled() is True
    judge_on(monkeypatch)
    assert scheduler.enabled() is False
def test_held_out_cases_are_not_seeded_and_their_labels_are_hidden(monkeypatch):
    assert cases.skip_heldout_seeding() is False and evaluation_service._hide_heldout() is False
    judge_on(monkeypatch)
    assert cases.skip_heldout_seeding() is True and evaluation_service._hide_heldout() is True
def test_allowed_origins_extend_the_local_ones(monkeypatch):
    assert allowed_origins() == ["http://localhost:3000", "http://127.0.0.1:3000"]
    monkeypatch.setenv("INCIDENTIQ_ALLOWED_ORIGINS", "https://incidentiq.vercel.app/, https://preview.example.org ,*,http://localhost:3000")
    assert allowed_origins() == ["http://localhost:3000", "http://127.0.0.1:3000", "https://incidentiq.vercel.app", "https://preview.example.org"]
