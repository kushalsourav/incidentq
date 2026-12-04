# Design: M2 detection, correlation, management, time series

## Data
Migration 003 (append-only in `store.MIGRATIONS`):
```sql
ALTER TABLE incidents ADD COLUMN affected_services TEXT NOT NULL DEFAULT '[]';   -- JSON list
ALTER TABLE incidents ADD COLUMN merged_into TEXT REFERENCES incidents(id);

CREATE TABLE incident_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  at TEXT NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL, data_json TEXT NOT NULL
);
CREATE INDEX idx_incident_events ON incident_events(incident_id, id DESC);
-- triggers: no UPDATE, no DELETE except through the incident cascade

CREATE TABLE detection_runs (
  id TEXT PRIMARY KEY,                      -- det_<hex>
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  detector_version TEXT NOT NULL, config_version TEXT NOT NULL, config_hash TEXT NOT NULL,
  included_incident_ids TEXT NOT NULL,      -- JSON list (target plus merged sources)
  evidence_count INTEGER NOT NULL, anomaly_count INTEGER NOT NULL,
  result_json TEXT NOT NULL                 -- deterministic: anomalies, correlations, skipped, untimed
);
-- trigger: no UPDATE
```
Existing evidence table is reused. Metric rows are `kind='metric'` with `attributes` `{"metric","value","unit"}`; their `message` is `metric=value[unit]` so M1 tools and search keep working.

## Modules (`backend/app/`)
- `ingestion.py`: metric parsing in `normalize_line`.
- `detection/engine.py`: pure functions `detect(evidence_rows, config) -> result` (rules, baseline statistics, correlation). No I/O, no clock, no model, no label access. `detection/config.py` loads and hashes `backend/detection_config/detection.v1.json`. `detection/timeseries.py`: pure bucketing. `detection/service.py`: loads evidence (target plus merged sources), persists runs.
- `incidents_mgmt.py`: state machine, validation, history, merge. All writes in one transaction with the event row.
- `api_incidents.py`: routers for detection, time series, management.

## Engine details
- Timestamps: `ts_utc` only. Untimed evidence is counted and excluded from windows.
- Bucketing: `floor(epoch / bucket) * bucket`.
- `error_burst`: for scope in (incident, each service): sort severe events; two-pointer window of `window_seconds`; when count reaches `min_errors` emit one anomaly per maximal run of overlapping windows (window = first to last event in the cluster). Score = number of severe events in the cluster.
- `error_rate_baseline`: per-bucket severe counts across the full span (zeros included). For bucket `i >= baseline_min_buckets`, baseline = median of preceding buckets, spread = `max(MAD*1.4826, min_spread)`; flag when `count >= min_count` and `(count - median)/spread >= z`. Fewer buckets than `baseline_min_buckets + 1` gives `skipped: insufficient_history`.
- `repeated_error`: template = message with digits, hex ids and quoted values replaced; group by `(service, template)`; flag at `min_repeats`.
- `pattern`: regex families from config applied to messages; grouped by `(family, service)`; severity from level and family. `deployment` family has category `change`.
- `metric_threshold`: per `(service, metric)`; consecutive points at or above the configured threshold form one anomaly. `metric_baseline`: robust z-score with `baseline_min_points`; skipped with reason when too few points.
- Anomaly id: `an_` + first 16 hex of sha256 of `rule|service|window_start|first evidence id`. Evidence ids are real ids from the input and capped at 20, ordered by time.
- Correlation: sort anomalies by `(window_start, id)`; single linkage with gap `correlation_window_seconds`; plus union-find over shared `trace_id`/`request_id` values found in evidence attributes. Group retained when it has at least two anomalies and two services.
- Severity of an anomaly never changes the incident's stored severity automatically. The UI may suggest it; a user sets it.

## API
| Method and path | Purpose |
|---|---|
| `POST /api/incidents/{id}/detections` | run detection (`201`) |
| `GET /api/incidents/{id}/detections` | list runs (summary), newest first |
| `GET /api/detections/{run_id}` | full result |
| `GET /api/incidents/{id}/timeseries?bucket_seconds=&include_merged=` | series |
| `POST /api/incidents/{id}/status` `{status, reason?}` | transition |
| `POST /api/incidents/{id}/severity` `{severity}` | set severity |
| `POST /api/incidents/{id}/services` `{services:[...]}` | set affected services |
| `POST /api/incidents/{id}/notes` `{text}` | add note |
| `GET /api/incidents/{id}/history` | events |
| `POST /api/incidents/{id}/merge` `{source_incident_id}` | link duplicate |

`GET /api/incidents` and `GET /api/incidents/{id}` additionally return `affected_services` and `merged_into`. Existing fields are unchanged.

## Frontend
Final build: `/detection/[incidentId]` redirects to the incident page. Detection configs are v1 to v3. v3 adds a streaming `metric_shift` rule, and `can_page` lets only entry-service latency, errors or availability page. Original plan: `/detection/[incidentId]` page, `DetectionScreen` (client) composed of `IncidentManagement`, `DetectionPanel`, `CorrelationPanel`, `TimeSeriesChart` (hand-written SVG, no chart dependency), `HistoryList`. Nav item "Detection". The Incident Explorer links to it.

## Known limits (stated in the UI)
Rules are heuristics with configured thresholds, not trained models. Actor is a placeholder until authentication. Detection reads only the incident's own stored evidence (plus merged sources); it cannot see anything the evidence omits. Different services' clocks are assumed to agree; timestamps without offsets are assumed UTC and flagged in attributes.
