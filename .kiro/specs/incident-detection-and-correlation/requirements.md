# IncidentIQ M2: detection, anomaly recognition, correlation, incident management, time-series evidence

Covers product-vision modules 2 (incident detection and management) and the time-series part of module 4. Builds on the M1 spec (`incident-investigation-vertical-slice`). The 12-module scope in `docs/ROADMAP.md` is unchanged.

## Glossary
- **Observed event**: a stored evidence row. **Anomaly**: a deterministic rule hit over stored evidence. **Correlation**: temporal or identifier-based grouping of anomalies. **Hypothesis / verified root cause**: produced only by investigation and evaluation (M1), never by detection.
- **Detection run**: one immutable execution of the detector over an incident's evidence with a versioned configuration.

## R1. Metric evidence and time series
1. JSON/JSONL objects with `metric` (string) and numeric `value` are ingested as evidence of kind `metric` (optional `unit`, `service`, `timestamp`). The synthesized message is `metric=value[unit]`. Booleans, NaN/Infinity and non-numeric values are rejected with the line number. Ordinary log objects are unchanged.
2. `GET /api/incidents/{id}/timeseries?bucket_seconds=N` returns, from stored evidence only: per-bucket event counts (total, errors, warnings) overall and per service; metric series per `(service, metric)` with each point carrying its evidence id; the count of evidence without timestamps. Buckets are aligned to multiples of `N` seconds (UTC). `N` in 1..86400, at most 2000 buckets, otherwise `422`. Empty incidents return empty series, never invented points.
3. Evidence without a parseable timestamp is never placed on a time axis.

## R2. Detection
1. `POST /api/incidents/{id}/detections` runs the detector and persists a **detection run** (append-only): detector version, config hash, evidence count, the ids of included incidents, the anomalies, correlation groups, skipped rules with reasons, and counts of untimed evidence. `404` for an unknown incident, `409` for a merged incident.
2. Rules (configuration in `backend/detection_config/detection.v1.json`, versioned and hashed): `error_burst` (severe events inside a sliding window, incident-wide and per service), `error_rate_baseline` (bucket error count against a robust median/MAD baseline), `repeated_error` (same normalized message template), `pattern` families (timeout, resource exhaustion, dependency failure, crash/restart, authentication/TLS, latency, deployment/change), `metric_threshold` and `metric_baseline`.
3. Baseline rules run only when enough history exists (configured minimum buckets/points). Otherwise the run lists the rule under `skipped` with the reason `insufficient_history` and the observed count. Threshold rules still run. A baseline is never fabricated.
4. Every anomaly has: stable id, rule id, category, severity (`low|medium|high`), optional service, window (UTC, or null when untimed), numeric score, human-readable summary, rule details (counts, thresholds, baseline statistics), `basis` (`threshold` or `baseline`), and 1..20 evidence ids that exist in the included incidents. An anomaly without evidence is a defect.
5. Deployment/change patterns are reported with category `change` and severity `low`; they never raise an incident's severity by themselves and are never described as a cause.
6. Detection is deterministic: the same evidence and configuration give byte-identical results (apart from run id and timestamp). It reads no labels, calls no model, and never writes evidence.
7. A detection result states what it is: anomalies are rule hits, not confirmed incidents or causes.
8. Detection runs automatically after an upload and can be re-run on demand. Re-running adds a run and keeps earlier runs.

## R3. Correlation
1. Anomalies are grouped by single linkage on time: an anomaly joins a group when its window starts within `correlation_window_seconds` of the group's current end. Anomalies sharing a `trace_id` or `request_id` attribute value across evidence also link. A group is reported only when it has at least two anomalies and at least two services. Everything else is listed as uncorrelated.
2. A group reports its services in order of first appearance, its time span, its link basis (`time_proximity`, `shared_trace_id`, `shared_request_id`), a chronological timeline of anomalies with evidence ids, and the earliest anomaly labeled "earliest observed signal".
3. Every group carries the fixed statement that correlation is temporal and does not establish causation. Nothing in M2 output uses the words "root cause" or "caused by".
4. Anomalies without timestamps are never time-correlated; they can only link by shared identifier.

## R4. Incident management
1. Lifecycle statuses: `imported`, `detected`, `investigating`, `diagnosed`, `reviewed`, `resolved`, `merged`. Allowed transitions: imported to detected or investigating; detected to investigating; investigating to diagnosed; diagnosed to reviewed or investigating; reviewed to resolved or investigating; resolved to investigating (reopen). Other transitions return `409` naming the allowed ones. `diagnosed` is never set automatically and never implies `resolved`.
2. Severity (`unknown|low|medium|high|critical`), affected services (up to 20 names of at most 100 characters), and free-text notes (1..2000 characters, up to 200 per incident) can be set by the user. Changes are validated server-side.
3. Every change (creation, status, severity, services, note, detection run, merge, reopen) appends an event to the incident history with a timestamp and actor. The actor is the literal `local-user` because there is no authentication yet; this limitation is stated in the UI and docs. History is append-only and listed newest first.
4. Merging duplicate incidents: `POST /api/incidents/{target}/merge` with `source_incident_id` marks the source `merged` and links it to the target without moving or deleting any evidence, runs or evaluations. Detection and time series for the target can include merged sources. Self-merge, merging an already merged incident, merging into a merged incident and cycles are rejected. History is written on both incidents.
5. Starting an investigation on a merged incident returns `409`.
6. Deleting incidents is out of scope.

## R5. UI (Next.js)
1. A Detection screen at `/detection/{incident}` shows: incident header (status, severity, services), management controls (valid transitions only, severity, services, notes, merge), history, the latest detection run (anomalies with evidence chips and rule details, correlation groups with timeline and disclaimer, skipped rules), a time-series chart, and a run-detection button.
2. The chart is drawn from the time-series API only. Anomaly windows are marked and clickable to their evidence. Empty and untimed cases show an explanation instead of a chart.
3. Loading, empty, error and conflict states are shown. Controls for invalid transitions are not offered.
4. Existing M1 screens and API contracts keep working.

## R6. Tests
Parser (metrics), each detection rule (positive, negative, boundary), baseline sufficient and insufficient, correlation (time, identifier, single service, untimed), determinism, evidence-id integrity (every anomaly id exists), no label or evaluator imports, management transitions (valid and invalid), history append-only, merge rules, time-series bucketing and limits, API integration, and a browser E2E for detection, correlation, management and the chart.

## Deferred (not in M2; remain in the roadmap)
Manual creation of an empty incident and import of alert payloads; suggested-incident creation from correlation groups; assignment and external references; automatic investigation on detection; live sources (CloudWatch, OpenSearch, OpenTelemetry); service dependency graph from traces; authentication and roles for the actor field.
