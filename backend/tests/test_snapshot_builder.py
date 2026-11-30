"""Tests for scripts/demo/build_snapshot.py (Task 13.3 content: determinism, byte-identity, exclusions, secret scan, refusals).

WRITTEN 2026-11-30 under an owner instruction "write code only": this file has NOT been run. Source databases are built with the
app's own migrations (`app.store.initialize`) in the per-test temporary database from conftest; the real database is never read.
Fake secrets are assembled at run time so this file contains no secret-shaped literal.
"""
import hashlib
import importlib.util
import json
import os
import sqlite3
import sys
from pathlib import Path

import pytest

from app.store import connect, initialize

REPO = Path(__file__).resolve().parents[2]
SCRIPT = REPO / "scripts" / "demo" / "build_snapshot.py"
STAMP = "2026-11-30T00:00:00Z"
OR_KEY = "sk-or-" + "v1-" + "a1b2c3d4" * 6
AWS_KEY = "AKIA" + "IOSFODNN7EXAMPLE"


@pytest.fixture(scope="module")
def mod():
    spec = importlib.util.spec_from_file_location("build_snapshot", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    sys.modules["build_snapshot"] = module
    spec.loader.exec_module(module)
    return module


def add_incident(conn, iid, kind, provenance="{}", merged_into=None):
    conn.execute("INSERT INTO incidents (id,title,source_kind,status,severity,created_at,event_count,provenance_json,merged_into) VALUES (?,?,?,?,?,?,?,?,?)",
                 (iid, f"title {iid}", kind, "detected", "high", "2026-11-20T10:00:00+00:00", 2, provenance, merged_into))
    for n in (1, 2):
        conn.execute("INSERT INTO evidence (id,incident_id,timestamp,service,level,message,source_file,source_line,source_alias,content_hash) VALUES (?,?,?,?,?,?,?,?,?,?)",
                     (f"{iid}_e{n}", iid, "2026-11-20T10:0%d:00Z" % n, "orders", "ERROR", f"upstream 503 number {n} for {iid}", "a.jsonl", n, "file-1", f"h{n}"))
    conn.execute("INSERT INTO incident_events (incident_id,at,kind,actor,data_json) VALUES (?,?,?,?,?)", (iid, "2026-11-20T10:05:00+00:00", "created", "system", '{"event_count": 2}'))
    conn.execute("INSERT INTO detection_runs (id,incident_id,created_at,detector_version,config_version,config_hash,included_incident_ids,evidence_count,anomaly_count,result_json) "
                 "VALUES (?,?,?,?,?,?,?,?,?,?)", (f"det_{iid}", iid, "2026-11-20T10:06:00+00:00", "1", "1", "cfg", json.dumps([iid]), 2, 1, "{}"))
    conn.execute("INSERT INTO investigation_runs (id,incident_id,status,created_at,agent_config_version,agent_config_hash,provider,model_id,limits_json,prompt_hash,"
                 "content_hash,answer_json,served_models_json,upstream_providers_json,cost_total,tokens_in,tokens_out) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                 (f"run_{iid}", iid, "succeeded", "2026-11-21T10:00:00+00:00", "v1", "cfghash", "openai-compatible", "vendor/model:free", "{}", "ph",
                  f"content-{iid}", '{"status":"diagnosed"}', '["vendor/model-20260101:free"]', '["Prov"]', 0.0, 1234, 567))
    for ordinal, kind in ((1, "model_turn"), (2, "tool_call")):
        conn.execute("INSERT INTO investigation_steps (run_id,ordinal,kind,tool_name,arguments_json,started_at) VALUES (?,?,?,?,?,?)",
                     (f"run_{iid}", ordinal, kind, "search_evidence" if ordinal == 2 else None, '{"q":"503"}' if ordinal == 2 else None, "2026-11-21T10:00:01+00:00"))
    conn.execute("INSERT INTO investigation_citations (run_id,ref,evidence_id,valid) VALUES (?,?,?,?)", (f"run_{iid}", "root_cause", f"{iid}_e1", 1))
    conn.execute("INSERT INTO evaluations (id,run_id,created_at,evaluator_version,scoring_config_version,scoring_config_hash,run_content_hash,verification_status,label_hash,"
                 "overall_score,score_cap_applied,metrics_json,failures_json,provider,model_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                 (f"ev_{iid}", f"run_{iid}", "2026-11-21T10:05:00+00:00", "1.0.0", "scoring.v1", "scoringhash", f"content-{iid}", "verified", "labelhash",
                  0.8333333333333334, 0, '{"m": 1}', "[]", "openai-compatible", "vendor/model:free"))
    conn.execute("INSERT INTO improvement_proposals (id,created_at,updated_at,source_run_id,source_evaluation_id,source_agent_version,incident_id,failure_codes,body_json,"
                 "generator_version,status) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                 (f"prop_{iid}", "2026-11-22T00:00:00+00:00", "2026-11-22T00:00:00+00:00", f"run_{iid}", f"ev_{iid}", "v1", iid, "[]", "{}", "1.0.0", "pending"))
    conn.execute("INSERT INTO proposal_events (proposal_id,at,kind,actor,data_json) VALUES (?,?,?,?,?)", (f"prop_{iid}", "2026-11-22T00:00:00+00:00", "created", "system", "{}"))


def add_benchmark(conn, bid, split, incident_ids):
    conn.execute("INSERT INTO benchmark_runs (id,created_at,agent_version,agent_config_hash,status,provider,model_id,suite,split,model_verification_id,model_endpoints_json) "
                 "VALUES (?,?,?,?,?,?,?,?,?,?,?)", (bid, "2026-11-23T00:00:00+00:00", "v1", "cfghash", "completed", "openai-compatible", "vendor/model:free", "controlled", split, "mv1", "[]"))
    for iid in incident_ids:
        conn.execute("INSERT INTO benchmark_cases (benchmark_id,incident_id,status,run_id,evaluation_id) VALUES (?,?,?,?,?)", (bid, iid, "completed", f"run_{iid}", f"ev_{iid}"))


@pytest.fixture
def world(tmp_path):
    """A migrated source database with mixed provenance. Returns its path (the conftest temporary database)."""
    initialize()
    heldout = json.dumps({"authentic": True, "split": "heldout", "dataset": "petshop"})
    dev = json.dumps({"authentic": True, "split": "dev", "dataset": "petshop"})
    with connect() as c:
        c.execute("INSERT INTO model_verifications (id,model_id,host,verified_at,ok,checks_json,problems_json,details_json) VALUES ('mv1','vendor/model:free','openrouter.ai','2026-11-23T00:00:00+00:00',1,'{}','[]','{}')")
        add_incident(c, "inc_ok", "controlled-synthetic")
        add_incident(c, "ds_dev", "public-dataset", dev)
        add_incident(c, "ds_held", "public-dataset", heldout)
        add_incident(c, "ds_fake", "public-dataset", json.dumps({"authentic": False}))
        add_incident(c, "hold_a", "controlled-synthetic")
        add_incident(c, "up_1", "user-upload")
        add_incident(c, "live_1", "live-cloudwatch", json.dumps({"location": "/aws/x"}))
        add_benchmark(c, "bm_dev", "dev", ["inc_ok", "ds_dev"])
        add_benchmark(c, "bm_held", "heldout", ["hold_a", "ds_held"])
        add_benchmark(c, "bm_mixed", "dev", ["inc_ok", "up_1"])
        c.execute("INSERT INTO sources (id,kind,name,config_json,enabled,poll_interval_s,created_at,current_incident_id) VALUES ('src1','cloudwatch_logs','prod',?,1,60,'2026-11-01T00:00:00+00:00','live_1')",
                  (json.dumps({"aws_access_key_id": AWS_KEY, "api_key": OR_KEY}),))
        c.execute("INSERT INTO source_syncs (id,source_id,started_at,status) VALUES ('sync1','src1','2026-11-01T00:00:00+00:00','ok')")
        c.execute("INSERT INTO notifications (id,created_at,kind,severity,title,body_json,incident_id) VALUES ('n1','2026-11-01T00:00:00+00:00','sync','info','t','{}','live_1')")
        c.execute("INSERT INTO app_settings (key,value,updated_at) VALUES ('active_agent_version','v1','2026-11-01T00:00:00+00:00')")
        c.execute("INSERT INTO app_settings (key,value,updated_at) VALUES ('scratch_note','keep me out','2026-11-01T00:00:00+00:00')")
    return Path(os.environ["INCIDENTIQ_DB_PATH"])


def build(mod, source, out, *extra):
    return mod.main(["--source", str(source), "--out", str(out), "--timestamp", STAMP, *extra])


def manifest_of(out):
    return json.loads(out.with_name(out.stem + ".manifest.json").read_text(encoding="utf-8"))


def ids(path, table, col="id"):
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        return {r[0] for r in conn.execute(f"SELECT {col} FROM {table}")}
    finally:
        conn.close()


def dump(path):
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        names = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]
        return {n: sorted(repr(tuple(r)) for r in conn.execute(f'SELECT * FROM "{n}"')) for n in names}
    finally:
        conn.close()


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def test_default_exclusions(mod, world, tmp_path):
    out = tmp_path / "out" / "demo.sqlite"
    assert build(mod, world, out) == 0
    assert ids(out, "incidents") == {"inc_ok", "ds_dev"}  # uploads, live, non-authentic dataset and held-out are gone
    for table in ("sources", "source_syncs", "notifications"):
        assert ids(out, table, "rowid") == set()
    assert ids(out, "app_settings", "key") == {"active_agent_version"}
    assert ids(out, "investigation_runs") == {"run_inc_ok", "run_ds_dev"}
    assert ids(out, "evaluations") == {"ev_inc_ok", "ev_ds_dev"}
    assert ids(out, "benchmark_runs") == {"bm_dev"}  # heldout split and the benchmark with an upload case are excluded as a whole
    assert ids(out, "improvement_proposals") == {"prop_inc_ok", "prop_ds_dev"}
    assert ids(out, "model_verifications") == {"mv1"}
    for table in ("evidence", "detection_runs", "incident_events", "improvement_proposals", "benchmark_cases"):
        assert ids(out, table, "incident_id") <= {"inc_ok", "ds_dev"}
    conn = sqlite3.connect(f"file:{out}?mode=ro", uri=True)
    try:
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 0
    finally:
        conn.close()


def test_include_heldout_keeps_heldout(mod, world, tmp_path):
    out = tmp_path / "out" / "demo.sqlite"
    assert build(mod, world, out, "--include-heldout") == 0
    assert ids(out, "incidents") == {"inc_ok", "ds_dev", "ds_held", "hold_a"}
    assert ids(out, "benchmark_runs") == {"bm_dev", "bm_held"}


def test_included_rows_are_byte_identical_to_source(mod, world, tmp_path):
    out = tmp_path / "out" / "demo.sqlite"
    assert build(mod, world, out) == 0
    src = sqlite3.connect(f"file:{world}?mode=ro&immutable=1", uri=True)
    snap = sqlite3.connect(f"file:{out}?mode=ro", uri=True)
    try:
        keys = {"incidents": "id", "evidence": "id", "investigation_runs": "id", "investigation_steps": "run_id, ordinal",
                "investigation_citations": "run_id, ref, evidence_id", "evaluations": "id", "detection_runs": "id", "incident_events": "id",
                "improvement_proposals": "id", "proposal_events": "id", "benchmark_runs": "id", "benchmark_cases": "benchmark_id, incident_id",
                "model_verifications": "id", "schema_migrations": "version", "app_settings": "key"}
        for table, order in keys.items():
            snap_rows = snap.execute(f"SELECT * FROM {table} ORDER BY {order}").fetchall()
            assert snap_rows, table
            src_rows = {tuple(r) for r in src.execute(f"SELECT * FROM {table} ORDER BY {order}")}
            assert all(tuple(r) in src_rows for r in snap_rows), table  # exact tuples: values, types and float bits
        row = snap.execute("SELECT overall_score, scoring_config_hash, run_content_hash, label_hash FROM evaluations WHERE id='ev_inc_ok'").fetchone()
        assert row == (0.8333333333333334, "scoringhash", "content-inc_ok", "labelhash")
        assert snap.execute("SELECT content_hash, served_models_json, model_id FROM investigation_runs WHERE id='run_inc_ok'").fetchone() == (
            "content-inc_ok", '["vendor/model-20260101:free"]', "vendor/model:free")
    finally:
        src.close()
        snap.close()


def test_manifest_contents_and_checksums(mod, world, tmp_path):
    out = tmp_path / "out" / "demo.sqlite"
    src_sha = sha(world)
    assert build(mod, world, out) == 0
    m = manifest_of(out)
    assert m["source"]["sha256"] == src_sha and m["snapshot"]["sha256"] == sha(out) and m["generated_at_utc"] == STAMP
    assert m["included_ids"]["incidents"] == ["ds_dev", "inc_ok"]
    assert m["included_ids"]["runs"] == ["run_ds_dev", "run_inc_ok"] and m["included_ids"]["benchmarks"] == ["bm_dev"]
    assert m["excluded"]["incidents"]["up_1"] == "source_kind:user-upload" and m["excluded"]["incidents"]["hold_a"] == "heldout"
    assert m["excluded"]["benchmarks"] == {"bm_held": "split_heldout", "bm_mixed": "case_on_excluded_incident"}
    assert m["tables"]["incidents"] == {"source_rows": 7, "snapshot_rows": 2, "excluded_rows": 5}
    assert m["tables"]["sources"]["snapshot_rows"] == 0 and m["verification"]["integrity_check"] == "ok"
    assert OR_KEY not in json.dumps(m) and AWS_KEY not in json.dumps(m)


def test_two_builds_have_identical_row_content(mod, world, tmp_path):
    a, b = tmp_path / "a" / "demo.sqlite", tmp_path / "b" / "demo.sqlite"
    assert build(mod, world, a) == 0 and build(mod, world, b) == 0
    assert dump(a) == dump(b)
    ma, mb = manifest_of(a), manifest_of(b)
    assert ma["snapshot"]["content_sha256"] == mb["snapshot"]["content_sha256"] and ma == mb


def test_two_builds_have_identical_file_and_manifest_bytes(mod, world, tmp_path):
    """Stronger than the requirement (identical row content); holds on the same SQLite library version. Kept separate so a failure here is isolated."""
    a, b = tmp_path / "a" / "demo.sqlite", tmp_path / "b" / "demo.sqlite"
    assert build(mod, world, a) == 0 and build(mod, world, b) == 0
    assert sha(a) == sha(b)
    assert a.with_name("demo.manifest.json").read_bytes() == b.with_name("demo.manifest.json").read_bytes()


def test_source_is_left_unchanged(mod, world, tmp_path):
    before_sha = sha(world)
    before_files = sorted(p.name for p in world.parent.glob(world.name + "*"))
    before_mtime = world.stat().st_mtime_ns
    assert build(mod, world, tmp_path / "out" / "demo.sqlite") == 0
    assert sha(world) == before_sha and world.stat().st_mtime_ns == before_mtime
    assert sorted(p.name for p in world.parent.glob(world.name + "*")) == before_files  # no -wal/-shm/-journal appeared


@pytest.mark.parametrize("table,sql,category", [
    ("evidence", "UPDATE evidence SET message = ? WHERE id = 'inc_ok_e1'", "openrouter_key"),
    ("evidence", "UPDATE evidence SET message = ? WHERE id = 'inc_ok_e1'", "aws_access_key_id"),
    ("evidence", "UPDATE evidence SET message = ? WHERE id = 'inc_ok_e1'", "private_key_header"),
    ("evidence", "UPDATE evidence SET attributes = ? WHERE id = 'inc_ok_e1'", "secret_json_key"),
    ("evidence", "UPDATE evidence SET message = ? WHERE id = 'inc_ok_e1'", "bearer_token"),
    ("evidence", "UPDATE evidence SET message = ? WHERE id = 'inc_ok_e1'", "env_credential_value"),
])
def test_secret_in_included_row_fails_and_names_only_the_category(mod, world, tmp_path, capsys, table, sql, category):
    payloads = {"openrouter_key": f"call failed with {OR_KEY}", "aws_access_key_id": f"creds {AWS_KEY} rotated",
                "private_key_header": "-----BEGIN " + "RSA PRIVATE KEY-----", "secret_json_key": '{"api_key": "hunter2hunter2"}',
                "bearer_token": "Authorization header was Bearer " + "abcdef0123456789abcdef", "env_credential_value": "INCIDENTIQ_MODEL_API_KEY=" + "notarealvalue123"}
    with connect() as c:
        c.execute(sql, (payloads[category],))
    out = tmp_path / "out" / "demo.sqlite"
    assert build(mod, world, out) == 3
    captured = capsys.readouterr()
    text = captured.out + captured.err
    assert category in text and "evidence" in text
    for secret in (OR_KEY, AWS_KEY, "hunter2hunter2", "notarealvalue123", "abcdef0123456789abcdef"):
        assert secret not in text
    assert not out.exists() and not out.with_name("demo.manifest.json").exists()


def test_secret_only_in_excluded_rows_does_not_fail_and_is_absent(mod, world, tmp_path):
    with connect() as c:  # sources.config_json already holds both fake keys; add them to an upload's evidence as well
        c.execute("UPDATE evidence SET message = ? WHERE id = 'up_1_e1'", (f"{OR_KEY} {AWS_KEY}",))
    out = tmp_path / "out" / "demo.sqlite"
    assert build(mod, world, out) == 0
    raw = out.read_bytes()
    assert OR_KEY.encode() not in raw and AWS_KEY.encode() not in raw


def test_redaction_placeholders_are_not_flagged(mod, world, tmp_path):
    with connect() as c:
        c.execute("UPDATE evidence SET attributes = ?, message = ? WHERE id = 'inc_ok_e1'", ('{"api_key": "[REDACTED]", "tokens_in": 12}', "Authorization: Bearer [REDACTED]"))
    assert build(mod, world, tmp_path / "out" / "demo.sqlite") == 0


def test_refuses_to_overwrite_or_write_over_the_source(mod, world, tmp_path):
    before = sha(world)
    assert build(mod, world, world) == 2
    link = tmp_path / "link.sqlite"
    link.symlink_to(world)
    assert build(mod, world, link) == 2
    assert build(mod, world, tmp_path / "out" / "demo.sqlite", "--manifest", str(world)) == 2
    assert sha(world) == before


def test_refuses_output_inside_protected_data_dir(mod, world, tmp_path, monkeypatch):
    protected = tmp_path / "protected_data"
    protected.mkdir()
    monkeypatch.setattr(mod, "PROTECTED_DIRS", [protected])
    assert build(mod, world, protected / "demo.sqlite") == 2
    assert build(mod, world, tmp_path / "ok" / "demo.sqlite", "--manifest", str(protected / "m.json")) == 2
    assert list(protected.iterdir()) == []


def test_refuses_source_with_unmerged_wal(mod, world, tmp_path):
    Path(str(world) + "-wal").write_bytes(b"x" * 32)
    assert build(mod, world, tmp_path / "out" / "demo.sqlite") == 2
    assert not (tmp_path / "out" / "demo.sqlite").exists()


def test_refuses_to_overwrite_a_non_sqlite_out_file(mod, world, tmp_path):
    out = tmp_path / "out" / "demo.sqlite"
    out.parent.mkdir()
    out.write_text("precious notes")
    assert build(mod, world, out) == 2
    assert out.read_text() == "precious notes"
