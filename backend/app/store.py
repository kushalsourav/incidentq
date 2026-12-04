"""SQLite storage with ordered, idempotent migrations (local-first development).
This is NOT a multi-tenant production storage layer.
"""
from __future__ import annotations
import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

DB_DEFAULT = Path(__file__).resolve().parents[1] / "data" / "incidentiq.sqlite"


def db_path() -> Path:
    return Path(os.environ.get("INCIDENTIQ_DB_PATH", str(DB_DEFAULT)))


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    path = db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA busy_timeout = 10000")
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


MIGRATION_001 = """
CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, source_kind TEXT NOT NULL, status TEXT NOT NULL,
  severity TEXT NOT NULL, created_at TEXT NOT NULL, event_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS evidence (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  timestamp TEXT, service TEXT NOT NULL, level TEXT NOT NULL, message TEXT NOT NULL,
  source_file TEXT NOT NULL, source_line INTEGER NOT NULL,
  UNIQUE(incident_id, source_file, source_line)
);
CREATE INDEX IF NOT EXISTS idx_evidence_incident ON evidence(incident_id);
"""

MIGRATION_002 = """
ALTER TABLE evidence ADD COLUMN kind TEXT NOT NULL DEFAULT 'log';
ALTER TABLE evidence ADD COLUMN attributes TEXT NOT NULL DEFAULT '{}';
ALTER TABLE evidence ADD COLUMN ts_utc TEXT;
ALTER TABLE evidence ADD COLUMN source_alias TEXT;
ALTER TABLE evidence ADD COLUMN content_hash TEXT;
UPDATE evidence SET source_alias = 'file-1' WHERE source_alias IS NULL;
CREATE INDEX IF NOT EXISTS idx_evidence_ts ON evidence(incident_id, ts_utc);

CREATE TABLE investigation_runs (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('queued','running','succeeded','failed','timed_out','limit_reached','cancelled')),
  failure_reason TEXT,
  created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT,
  agent_config_version TEXT NOT NULL, agent_config_hash TEXT NOT NULL,
  provider TEXT NOT NULL, model_id TEXT NOT NULL, temperature REAL,
  limits_json TEXT NOT NULL, prompt_hash TEXT NOT NULL,
  tokens_in INTEGER, tokens_out INTEGER,
  answer_json TEXT,
  citation_errors_json TEXT NOT NULL DEFAULT '[]',
  content_hash TEXT
);
CREATE UNIQUE INDEX one_active_run ON investigation_runs(incident_id) WHERE status IN ('queued','running');

CREATE TABLE investigation_steps (
  run_id TEXT NOT NULL REFERENCES investigation_runs(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('model_turn','tool_call','tool_result','error')),
  tool_name TEXT, arguments_json TEXT, arguments_hash TEXT,
  result_json TEXT, result_truncated INTEGER NOT NULL DEFAULT 0,
  returned_evidence_ids TEXT NOT NULL DEFAULT '[]',
  started_at TEXT NOT NULL, finished_at TEXT, error TEXT,
  PRIMARY KEY (run_id, ordinal)
);

CREATE TABLE investigation_citations (
  run_id TEXT NOT NULL REFERENCES investigation_runs(id) ON DELETE CASCADE,
  ref TEXT NOT NULL,
  evidence_id TEXT NOT NULL,
  valid INTEGER NOT NULL,
  PRIMARY KEY (run_id, ref, evidence_id)
);
CREATE INDEX idx_citations_evidence ON investigation_citations(evidence_id);

CREATE TABLE evaluations (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES investigation_runs(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  evaluator_version TEXT NOT NULL,
  scoring_config_version TEXT NOT NULL, scoring_config_hash TEXT NOT NULL,
  run_content_hash TEXT NOT NULL,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('verified','unverified','partially_verified')),
  label_hash TEXT,
  overall_score REAL,
  score_cap_applied INTEGER NOT NULL DEFAULT 0,
  metrics_json TEXT NOT NULL,
  failures_json TEXT NOT NULL
);
CREATE INDEX idx_eval_run ON evaluations(run_id, created_at DESC);

CREATE TRIGGER steps_no_update BEFORE UPDATE ON investigation_steps
  BEGIN SELECT RAISE(ABORT, 'investigation_steps are append-only'); END;
CREATE TRIGGER evaluations_no_update BEFORE UPDATE ON evaluations
  BEGIN SELECT RAISE(ABORT, 'evaluations are append-only'); END;
"""

MIGRATION_003 = """
ALTER TABLE incidents ADD COLUMN affected_services TEXT NOT NULL DEFAULT '[]';
ALTER TABLE incidents ADD COLUMN merged_into TEXT REFERENCES incidents(id);

CREATE TABLE incident_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  at TEXT NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL, data_json TEXT NOT NULL
);
CREATE INDEX idx_incident_events ON incident_events(incident_id, id DESC);
CREATE TRIGGER incident_events_no_update BEFORE UPDATE ON incident_events
  BEGIN SELECT RAISE(ABORT, 'incident_events are append-only'); END;

CREATE TABLE detection_runs (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  detector_version TEXT NOT NULL, config_version TEXT NOT NULL, config_hash TEXT NOT NULL,
  included_incident_ids TEXT NOT NULL,
  evidence_count INTEGER NOT NULL, anomaly_count INTEGER NOT NULL,
  result_json TEXT NOT NULL
);
CREATE INDEX idx_detection_runs ON detection_runs(incident_id, created_at DESC);
CREATE TRIGGER detection_runs_no_update BEFORE UPDATE ON detection_runs
  BEGIN SELECT RAISE(ABORT, 'detection_runs are append-only'); END;
"""

MIGRATION_004 = """
CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE agent_version_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, version TEXT NOT NULL,
  kind TEXT NOT NULL, actor TEXT NOT NULL, data_json TEXT NOT NULL);
CREATE TRIGGER agent_version_events_no_update BEFORE UPDATE ON agent_version_events
  BEGIN SELECT RAISE(ABORT, 'agent_version_events are append-only'); END;
CREATE TRIGGER agent_version_events_no_delete BEFORE DELETE ON agent_version_events
  BEGIN SELECT RAISE(ABORT, 'agent_version_events are append-only'); END;
CREATE TABLE improvement_proposals (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  source_run_id TEXT NOT NULL REFERENCES investigation_runs(id) ON DELETE CASCADE, source_evaluation_id TEXT NOT NULL,
  source_agent_version TEXT NOT NULL, incident_id TEXT NOT NULL, failure_codes TEXT NOT NULL, body_json TEXT NOT NULL,
  generator_version TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending','applied','rejected','rolled_back')), applied_version TEXT);
CREATE TABLE proposal_events (id INTEGER PRIMARY KEY AUTOINCREMENT, proposal_id TEXT NOT NULL REFERENCES improvement_proposals(id) ON DELETE CASCADE,
  at TEXT NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL, data_json TEXT NOT NULL);
CREATE TRIGGER proposal_events_no_update BEFORE UPDATE ON proposal_events
  BEGIN SELECT RAISE(ABORT, 'proposal_events are append-only'); END;
CREATE TABLE benchmark_runs (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, finished_at TEXT, agent_version TEXT NOT NULL, agent_config_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','completed','failed')), error TEXT, provider TEXT NOT NULL, model_id TEXT NOT NULL);
CREATE TABLE benchmark_cases (benchmark_id TEXT NOT NULL REFERENCES benchmark_runs(id) ON DELETE CASCADE, incident_id TEXT NOT NULL,
  status TEXT NOT NULL, run_id TEXT, evaluation_id TEXT, error TEXT, PRIMARY KEY (benchmark_id, incident_id));
"""

MIGRATION_005 = """
CREATE UNIQUE INDEX one_running_benchmark ON benchmark_runs(status) WHERE status = 'running';
"""

MIGRATION_006 = """
ALTER TABLE incidents ADD COLUMN provenance_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE evidence ADD COLUMN external_id TEXT;
CREATE UNIQUE INDEX evidence_external ON evidence(incident_id, external_id) WHERE external_id IS NOT NULL;
CREATE TABLE sources (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('cloudwatch_logs','opensearch')), name TEXT NOT NULL,
  config_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, poll_interval_s INTEGER NOT NULL, auto_investigate INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, cursor_ms INTEGER, current_incident_id TEXT REFERENCES incidents(id) ON DELETE SET NULL);
CREATE TABLE source_syncs (id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE, started_at TEXT NOT NULL,
  finished_at TEXT, status TEXT NOT NULL CHECK (status IN ('running','ok','partial','error')), fetched INTEGER NOT NULL DEFAULT 0,
  inserted INTEGER NOT NULL DEFAULT 0, duplicates INTEGER NOT NULL DEFAULT 0, window_start_ms INTEGER, window_end_ms INTEGER,
  incident_id TEXT, detection_run_id TEXT, error_code TEXT, error TEXT);
CREATE INDEX idx_source_syncs ON source_syncs(source_id, started_at DESC);
CREATE UNIQUE INDEX one_running_sync ON source_syncs(source_id) WHERE status = 'running';
CREATE TRIGGER source_syncs_final BEFORE UPDATE ON source_syncs WHEN OLD.status != 'running'
  BEGIN SELECT RAISE(ABORT, 'finished syncs are immutable'); END;
CREATE TABLE notifications (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, kind TEXT NOT NULL, severity TEXT NOT NULL, title TEXT NOT NULL,
  body_json TEXT NOT NULL, incident_id TEXT, source_id TEXT, run_id TEXT, read_at TEXT);
CREATE INDEX idx_notifications ON notifications(created_at DESC);
ALTER TABLE benchmark_runs ADD COLUMN suite TEXT NOT NULL DEFAULT 'controlled';
ALTER TABLE benchmark_runs ADD COLUMN split TEXT;
CREATE TRIGGER notifications_content_immutable BEFORE UPDATE ON notifications
  WHEN NEW.kind IS NOT OLD.kind OR NEW.severity IS NOT OLD.severity OR NEW.title IS NOT OLD.title OR NEW.body_json IS NOT OLD.body_json
    OR NEW.created_at IS NOT OLD.created_at OR NEW.incident_id IS NOT OLD.incident_id OR NEW.source_id IS NOT OLD.source_id OR NEW.run_id IS NOT OLD.run_id
  BEGIN SELECT RAISE(ABORT, 'notification content is immutable; only read_at may change'); END;
"""

MIGRATION_007 = """
CREATE TABLE model_verifications (id TEXT PRIMARY KEY, model_id TEXT NOT NULL, host TEXT NOT NULL, verified_at TEXT NOT NULL,
  ok INTEGER NOT NULL, checks_json TEXT NOT NULL, problems_json TEXT NOT NULL, details_json TEXT NOT NULL);
CREATE INDEX idx_model_verifications ON model_verifications(model_id, host, verified_at DESC);
CREATE TRIGGER model_verifications_no_update BEFORE UPDATE ON model_verifications
  BEGIN SELECT RAISE(ABORT, 'model_verifications are append-only'); END;
ALTER TABLE investigation_runs ADD COLUMN served_models_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE investigation_runs ADD COLUMN upstream_providers_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE investigation_runs ADD COLUMN cost_total REAL;
ALTER TABLE evaluations ADD COLUMN provider TEXT;
ALTER TABLE evaluations ADD COLUMN model_id TEXT;
"""

MIGRATION_008 = """
ALTER TABLE benchmark_runs ADD COLUMN model_verification_id TEXT;
ALTER TABLE benchmark_runs ADD COLUMN model_endpoints_json TEXT NOT NULL DEFAULT '[]';
"""

MIGRATION_009 = """
CREATE TABLE orchestrator_runs (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL,
  incident_id TEXT, active_version TEXT, candidate_version TEXT, proposal_id TEXT, replay_id TEXT, thread_id TEXT NOT NULL,
  options_json TEXT NOT NULL DEFAULT '{}', state_json TEXT NOT NULL DEFAULT '{}', error TEXT);
CREATE INDEX idx_orchestrator_runs ON orchestrator_runs(created_at DESC);
CREATE TABLE orchestrator_events (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, node TEXT, data_json TEXT NOT NULL);
CREATE INDEX idx_orchestrator_events ON orchestrator_events(run_id, id);
CREATE TABLE live_replays (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, dataset TEXT NOT NULL, source_incident_id TEXT NOT NULL, incident_id TEXT NOT NULL,
  speed REAL NOT NULL, status TEXT NOT NULL, points_total INTEGER NOT NULL DEFAULT 0, points_ingested INTEGER NOT NULL DEFAULT 0,
  orchestrator_run_id TEXT, stop_requested INTEGER NOT NULL DEFAULT 0, error TEXT);
"""
MIGRATION_010 = """
CREATE TABLE official_reports (incident_id TEXT PRIMARY KEY REFERENCES incidents(id) ON DELETE CASCADE, created_at TEXT NOT NULL, text TEXT NOT NULL, url TEXT,
  component TEXT, mechanism_json TEXT NOT NULL DEFAULT '[]');
"""
MIGRATION_011 = """
ALTER TABLE investigation_runs ADD COLUMN answered_by_json TEXT NOT NULL DEFAULT '[]';
"""
MIGRATION_012 = """
CREATE TABLE shifts (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, status TEXT NOT NULL, incidents INTEGER NOT NULL, speed REAL NOT NULL,
  champion_start TEXT, champion_end TEXT, current_run_id TEXT, options_json TEXT NOT NULL DEFAULT '{}', state_json TEXT NOT NULL DEFAULT '{}', summary TEXT, error TEXT);
CREATE INDEX idx_shifts ON shifts(created_at DESC);
CREATE TABLE shift_events (id INTEGER PRIMARY KEY AUTOINCREMENT, shift_id TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, data_json TEXT NOT NULL);
CREATE INDEX idx_shift_events ON shift_events(shift_id, id);
"""
MIGRATION_013 = """
CREATE TABLE confirmed_causes (incident_id TEXT PRIMARY KEY REFERENCES incidents(id) ON DELETE CASCADE, created_at TEXT NOT NULL, kind TEXT NOT NULL, component TEXT, text TEXT);
"""
MIGRATION_014 = """
CREATE TABLE search_records (
  id TEXT PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE, created_at TEXT NOT NULL,
  scope TEXT NOT NULL, description TEXT NOT NULL, as_of TEXT, message TEXT NOT NULL
);
CREATE INDEX idx_search_records_incident ON search_records(incident_id);
"""
MIGRATIONS: list[tuple[int, str]] = [(1, MIGRATION_001), (2, MIGRATION_002), (3, MIGRATION_003), (4, MIGRATION_004), (5, MIGRATION_005), (6, MIGRATION_006),
                                     (7, MIGRATION_007), (8, MIGRATION_008), (9, MIGRATION_009), (10, MIGRATION_010), (11, MIGRATION_011), (12, MIGRATION_012), (13, MIGRATION_013), (14, MIGRATION_014)]


def initialize() -> None:
    """Apply pending migrations in order. Safe to call repeatedly and on a pre-migration database."""
    with connect() as conn:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.execute("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)")
        applied = {row["version"] for row in conn.execute("SELECT version FROM schema_migrations")}
        for version, script in MIGRATIONS:
            if version in applied:
                continue
            # executescript commits implicitly; each migration is its own unit.
            conn.executescript(script)
            conn.execute("INSERT INTO schema_migrations (version, applied_at) VALUES (?,?)", (version, datetime.now(timezone.utc).isoformat()))
            conn.commit()


def _incident(row) -> dict:
    d = dict(row)
    d["affected_services"] = json.loads(d.get("affected_services") or "[]")
    d["provenance"] = json.loads(d.pop("provenance_json", None) or "{}")
    return d


def list_incidents() -> list[dict]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM incidents ORDER BY created_at DESC").fetchall()
        return [_incident(row) for row in rows]


def get_incident(incident_id: str) -> dict | None:
    with connect() as conn:
        row = conn.execute("SELECT * FROM incidents WHERE id = ?", (incident_id,)).fetchone()
        return _incident(row) if row else None


PUBLIC_EVIDENCE_COLUMNS = "id, incident_id, timestamp, ts_utc, service, level, message, kind, attributes, source_alias, source_file, source_line"


def _evidence_filter(incident_id: str, query: str | None) -> tuple[str, list]:
    where = "incident_id = ?"
    params: list = [incident_id]
    if query:
        escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        where += " AND (message LIKE ? ESCAPE '\\' OR service LIKE ? ESCAPE '\\')"
        params.extend([f"%{escaped}%", f"%{escaped}%"])
    return where, params


_NO_INSTANT = datetime.min.replace(tzinfo=timezone.utc)


def _utc_instant(ts_utc: str | None):
    """Exact instant of a stored ts_utc (ISO 8601, 'Z' suffix), or None. Compared as datetimes because fractional-second
    strings do not sort correctly as text ('10:00:00.5Z' < '10:00:00Z')."""
    if not ts_utc:
        return None
    try:
        parsed = datetime.fromisoformat(ts_utc.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def count_evidence(incident_id: str, query: str | None = None) -> int:
    where, params = _evidence_filter(incident_id, query)
    with connect() as conn:
        return conn.execute(f"SELECT COUNT(*) FROM evidence WHERE {where}", params).fetchone()[0]


def list_evidence(incident_id: str, query: str | None = None, limit: int = 200, *, offset: int = 0, order: str = "line") -> list[dict]:
    """Read-only. order='line' (default): source_line, source_file, id. order='time': timed rows by instant (ts_utc), then
    source_file, source_line, id; rows without a parseable ts_utc come last in the same tie-break order."""
    where, params = _evidence_filter(incident_id, query)
    limit, offset = max(0, min(limit, 500)), max(0, offset)
    with connect() as conn:
        if order == "time":
            keys = conn.execute(f"SELECT id, ts_utc, source_file, source_line FROM evidence WHERE {where}", params).fetchall()
            def sort_key(row):
                instant = _utc_instant(row["ts_utc"])
                return (instant is None, instant or _NO_INSTANT, row["source_file"], row["source_line"], row["id"])
            ids = [row["id"] for row in sorted(keys, key=sort_key)[offset:offset + limit]]
            if not ids:
                return []
            marks = ",".join("?" * len(ids))
            by_id = {row["id"]: dict(row) for row in conn.execute(f"SELECT {PUBLIC_EVIDENCE_COLUMNS} FROM evidence WHERE id IN ({marks})", ids)}
            return [by_id[i] for i in ids]
        rows = conn.execute(f"SELECT {PUBLIC_EVIDENCE_COLUMNS} FROM evidence WHERE {where} ORDER BY source_line, source_file, id LIMIT ? OFFSET ?", [*params, limit, offset]).fetchall()
        return [dict(row) for row in rows]


def get_evidence(evidence_id: str) -> dict | None:
    with connect() as conn:
        row = conn.execute(f"SELECT {PUBLIC_EVIDENCE_COLUMNS} FROM evidence WHERE id = ?", (evidence_id,)).fetchone()
        if row:
            return dict(row)
        rec = conn.execute("SELECT * FROM search_records WHERE id = ?", (evidence_id,)).fetchone()  # the record of a search that found nothing
        return search_record_view(rec) if rec else None
def search_record_view(rec) -> dict:
    """A search that returned nothing, shaped like an evidence row so it can be cited, opened and shown the same way. It is a record of what was looked for, not an event from the system."""
    return {"id": rec["id"], "incident_id": rec["incident_id"], "timestamp": rec["as_of"], "ts_utc": rec["as_of"], "service": rec["scope"], "level": "INFO", "message": rec["message"],
            "kind": "search", "attributes": json.dumps({"search": rec["description"], "results": 0}, sort_keys=True), "source_alias": "search", "source_file": "search", "source_line": 0}
