import json
import sqlite3
from pathlib import Path
import pytest
from app import store
from app.cases import seed_controlled_cases
from app.evaluation.labels import ManifestError, load_label, parse_manifest
from app.ingestion import normalize_timestamp, parse_evidence
from app.store import connect, db_path, initialize

REPO = Path(__file__).resolve().parents[2]
CASES = REPO / "datasets" / "controlled"


def test_initialize_is_idempotent():
    initialize()
    initialize()
    with connect() as conn:
        versions = [r["version"] for r in conn.execute("SELECT version FROM schema_migrations ORDER BY version")]
    assert versions == [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]


def test_upgrade_preserves_pre_migration_data():
    """A database created by the v0.1 starter keeps its incident and evidence after migrating."""
    path = db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path)
    conn.executescript(store.MIGRATION_001)
    conn.execute("INSERT INTO incidents VALUES ('inc_old','Old','user-upload','detected','high','2026-01-01T00:00:00+00:00',1)")
    conn.execute("INSERT INTO evidence (id,incident_id,timestamp,service,level,message,source_file,source_line) VALUES ('ev_old','inc_old','2026-01-01T00:00:00Z','api','ERROR','boom','mine.log',1)")
    conn.commit()
    conn.close()
    initialize()
    with connect() as c:
        row = c.execute("SELECT * FROM evidence WHERE id='ev_old'").fetchone()
        assert row["message"] == "boom" and row["source_file"] == "mine.log"
        assert row["kind"] == "log" and row["source_alias"] == "file-1"
        assert c.execute("SELECT COUNT(*) FROM incidents WHERE id='inc_old'").fetchone()[0] == 1


def test_seed_does_not_touch_existing_incidents():
    initialize()
    with connect() as c:
        c.execute("INSERT INTO incidents (id,title,source_kind,status,severity,created_at,event_count) VALUES ('sample_checkout','User copy','user-upload','imported','unknown','2026-01-01T00:00:00+00:00',0)")
    seeded = seed_controlled_cases()
    assert "sample_checkout" not in seeded
    with connect() as c:
        assert c.execute("SELECT title FROM incidents WHERE id='sample_checkout'").fetchone()["title"] == "User copy"


def test_append_only_triggers():
    initialize()
    with connect() as c:
        c.execute("INSERT INTO incidents (id,title,source_kind,status,severity,created_at,event_count) VALUES ('i','t','x','detected','high','2026',0)")
        c.execute("INSERT INTO investigation_runs (id,incident_id,status,created_at,agent_config_version,agent_config_hash,provider,model_id,limits_json,prompt_hash) VALUES ('r','i','queued','2026','v1','h','p','m','{}','h')")
        c.execute("INSERT INTO investigation_steps (run_id,ordinal,kind,started_at) VALUES ('r',1,'error','2026')")
    with pytest.raises(sqlite3.DatabaseError):
        with connect() as c:
            c.execute("UPDATE investigation_steps SET error='x' WHERE run_id='r'")


def test_timestamp_normalization():
    assert normalize_timestamp("2026-11-12T10:00:00+02:00") == ("2026-11-12T08:00:00Z", False)
    assert normalize_timestamp("2026-11-12T10:00:00Z") == ("2026-11-12T10:00:00Z", False)
    assert normalize_timestamp("2026-11-12T10:00:00") == ("2026-11-12T10:00:00Z", True)
    assert normalize_timestamp(None) == (None, False)


def test_parse_keeps_extra_fields_as_redacted_attributes():
    row = parse_evidence(b'{"message":"m","timestamp":"2026-11-12T10:00:00","host":"h1","password":"password=abc"}\n', "x.jsonl")[0]
    attrs = json.loads(row["attributes"])
    assert attrs["host"] == "h1" and attrs["tz_assumed"] == "UTC"
    assert "abc" not in row["attributes"]


def test_all_controlled_manifests_validate():
    manifests = sorted(CASES.glob("*_manifest.json"))
    assert len(manifests) == 9
    labels = [parse_manifest(m) for m in manifests]
    assert {l.expected_outcome for l in labels} == {"root_cause", "insufficient_evidence", "healthy"}
    assert sorted(l.split for l in labels) == ["dev"] * 4 + ["heldout"] * 5  # the dev manifests carry no split field and default to dev
    assert {l.incident_id for l in labels if l.split == "heldout"} == {"hold_a", "hold_b", "hold_c", "hold_d", "hold_e"}


def test_case_001_label_classification():
    label = parse_manifest(CASES / "case_001_manifest.json")
    assert {line for _, line in label.supporting} == {2, 3}
    assert {line for _, line in label.contradicting} == {6}
    assert 1 in {line for _, line in label.context}  # deployment is context, not supporting


def _copy_manifest(tmp_path, mutate):
    raw = json.loads((CASES / "case_001_manifest.json").read_text())
    mutate(raw)
    (tmp_path / "case_001.jsonl").write_bytes((CASES / "case_001.jsonl").read_bytes())
    path = tmp_path / "m_manifest.json"
    path.write_text(json.dumps(raw))
    return path


def test_manifest_rejects_nonexistent_line(tmp_path):
    path = _copy_manifest(tmp_path, lambda r: r["ground_truth"]["evidence"]["supporting"].append({"alias": "file-1", "line": 99}))
    with pytest.raises(ManifestError, match="does not exist"):
        parse_manifest(path)


def test_manifest_rejects_wrong_schema_and_missing_field(tmp_path):
    with pytest.raises(ManifestError, match="schema_version"):
        parse_manifest(_copy_manifest(tmp_path, lambda r: r.update(schema_version=1)))
    with pytest.raises(ManifestError, match="missing field"):
        parse_manifest(_copy_manifest(tmp_path, lambda r: r.pop("expected_outcome")))


def test_controlled_cases_seed_with_neutral_names(client):
    items = client.get("/api/incidents").json()["items"]
    ids = {i["id"] for i in items}
    assert {"sample_checkout", "ctrl_misleading"} <= ids  # the fixed catalog is what the API lists; the other controlled cases stay for the benchmarks
    banned = ("insufficient", "healthy", "misleading", "false alarm", "pool", "certificate", "root cause")
    for item in items:
        assert not any(b in item["title"].lower() for b in banned), item["title"]
        assert item["source_kind"] == "controlled-synthetic"
        for ev in client.get(f"/api/incidents/{item['id']}/evidence").json()["items"]:
            assert ev["source_alias"].startswith("file-")
            assert ev["source_file"].startswith("case_00")


def test_unlabeled_incident_has_no_label(client, upload_unlabeled):
    assert load_label(upload_unlabeled()) is None
