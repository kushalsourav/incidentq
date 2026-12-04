# Design: M5 real observability data and integrations

## Data (migration 006)
```sql
ALTER TABLE incidents ADD COLUMN provenance_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE evidence ADD COLUMN external_id TEXT;
CREATE UNIQUE INDEX evidence_external ON evidence(incident_id, external_id) WHERE external_id IS NOT NULL;
CREATE TABLE sources (id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('cloudwatch_logs','opensearch')), name TEXT NOT NULL,
  config_json TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, poll_interval_s INTEGER NOT NULL, auto_investigate INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, cursor_ms INTEGER, current_incident_id TEXT REFERENCES incidents(id));
CREATE TABLE source_syncs (id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE, started_at TEXT NOT NULL,
  finished_at TEXT, status TEXT NOT NULL CHECK (status IN ('running','ok','partial','error')), fetched INTEGER NOT NULL DEFAULT 0,
  inserted INTEGER NOT NULL DEFAULT 0, duplicates INTEGER NOT NULL DEFAULT 0, window_start_ms INTEGER, window_end_ms INTEGER,
  incident_id TEXT, detection_run_id TEXT, error_code TEXT, error TEXT);
CREATE TABLE notifications (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, kind TEXT NOT NULL, severity TEXT NOT NULL, title TEXT NOT NULL,
  body_json TEXT NOT NULL, incident_id TEXT, source_id TEXT, run_id TEXT, read_at TEXT);
```
`source_syncs` rows change only from `running` to a final state. Notification content is immutable; a trigger allows only `read_at` to change.

## Modules (`backend/app/`)
- `benchmark_dir.py`: `benchmark_dirs()` (controlled, `datasets/external/*/manifests`, or `INCIDENTIQ_BENCHMARK_DIR` separated by `os.pathsep`), `manifest_paths()`.
- `catalog.py`: the fixed catalog of 10 incidents across 4 datasets (PetShop 3, RCAEval 2, LogHub 1, examples 4), exposed by `GET /api/catalog`, with 6 samples and two test sets (Practice 4, Unseen 5). A normal start seeds only these. `datasets/rcaeval.py` with `scripts/datasets/fetch_rcaeval.py` and `rcaeval_cases.json` import RCAEval cases; `scripts/datasets/architectures.json` (built by `extract_architectures.py`) gives their fixed structure. RCAEval and LogHub manifests live in `datasets/external/*/manifests` (git-ignored), so deployments set `INCIDENTIQ_BENCHMARK_DIR`.
- `datasets/petshop.py`, `datasets/loghub.py`: pure parsers plus an `import_*` that inserts incidents and writes manifests. Evaluator-side: they may write labels; the investigator never imports them (boundary test).
- `importers/csv_import.py`, `importers/otlp.py`: called by `ingestion.parse_evidence`.
- `connectors/base.py` (`SourceError` with code, `FetchResult`), `connectors/cloudwatch.py` (boto3 client injected), `connectors/opensearch.py` (httpx with an injectable transport).
- `monitoring/service.py`: source CRUD, sync, freshness, rollover, notifications, auto-investigation; `monitoring/scheduler.py`.
- `api_monitoring.py`: datasets, sources, syncs, notifications.

## Matching policy extension
Manifest `ground_truth.root_cause.match_policy`: `keywords` (default, M1) or `component_only`. For `component_only` the component or an alias must appear outside a negation (same negation rules as mechanisms). Evaluator version becomes `1.1.0`. The same change makes `evidence_support` `not_applicable` when a label defines no supporting evidence, instead of failing. Existing controlled labels all define supporting evidence, so their results do not change, but the version bump keeps comparisons honest (the M4 guard blocks mixed evaluator versions).

## Security notes
- The OpenSearch host allowlist prevents the unauthenticated local API from being used to reach arbitrary hosts. CloudWatch region and log group names are validated against AWS patterns.
- The source config never contains a secret. `password_env` names an environment variable, and the API returns only whether that variable is set.
