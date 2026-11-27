# IncidentIQ M5: real observability data and integrations

Covers product-vision modules 1 (data ingestion, live integrations), 7 (real-dataset benchmark lab) and 8 (read-only monitoring and notifications). Builds on M1 to M4. The 12-module scope in `docs/ROADMAP.md` is unchanged.

## Principles
- **Provenance is part of the data.** Every incident records where its evidence came from: `controlled-synthetic`, `user-upload`, `public-dataset` (with dataset, upstream URL, pinned commit, path, license, citation) or a live source (`live-cloudwatch`, `live-opensearch`). The UI shows this on every incident. Authentic public data and controlled synthetic scenarios are never mixed in one incident.
- **Labels stay evaluator-only.** Original dataset labels are stored only in evaluator manifests. Label columns embedded in source files (for example BGL's `Label` column) are dropped from evidence. Anything that reveals the injected fault (PetShop `metadata.reproducibility`) is also evaluator-only.
- **No invented data.** When a source omits something (a year, a timezone, a unit) the importer records that it is missing instead of filling it in.
- **Read-only integrations.** Connectors call only read APIs (`logs:FilterLogEvents`; OpenSearch `_search`). Credentials come from the standard provider chain or environment variables and are never stored, logged or returned.
- **Bounded work.** Every fetch, import, detection and automatic investigation has explicit limits.
- **External verification is separate.** Where no live service or credential is available, adapters are tested against fixtures that reproduce the documented API shapes, and live verification is marked pending.

## R1. PetShop RCA dataset (Hardt et al., CLeaR 2024; data CC-BY-4.0)
1. A fetch script downloads the dataset at a pinned upstream commit, records the SHA-256 of every file, and stores it under `datasets/external/petshop/` (git-ignored).
2. Each issue directory (`<scenario>/<split>/issue_N/metrics.csv` plus `target.json`) becomes one incident:
   - Evidence: one metric row per non-empty cell of the wide `metrics.csv`. The service is the CSV `microservice` column, the metric is `<metric>.<statistic>` (for example `latency.p90`), and the time is the row's unix timestamp. Units are not documented upstream, so none are invented.
   - Evidence: one `alert` row from `target.json.target` (node, metric, aggregation, timestamp), labeled as the observed symptom the dataset designates.
   - The title names the scenario, the issue and the observed symptom only.
3. An evaluator-only manifest per issue holds `root_cause.node` (and `root_cause.metric` if present) as ground truth, together with provenance and the upstream split (`train` maps to `dev`, `test` to `heldout`). The reproducibility command is never written to evidence, titles or prompts.
4. Root-cause matching for PetShop uses a documented `component_only` policy: the diagnosis must name the root-cause node, or its service prefix before the first `_`, outside a negation. Mechanism keywords are not required because the dataset does not label a mechanism.
5. A small, unmodified subset of issues is committed as test fixtures with attribution (`NOTICE`). The full dataset is fetched on demand.

## R2. Loghub logs (Zhu et al., ISSRE 2023)
1. A fetch script downloads the official `<System>_2k.log_structured.csv` samples for Apache, BGL, HDFS, Linux and OpenSSH at a pinned commit. Loghub's terms cover research use without a clear redistribution grant, so the data is **not committed**. Parser tests use format fixtures written for the tests and labeled as such.
2. Each system sample becomes one incident with `public-dataset` provenance and the citations from the upstream README.
3. Timestamps:
   - BGL: from its unix `Timestamp` column (UTC).
   - Apache and HDFS: from the date and time columns. No timezone is given, so UTC is assumed and flagged.
   - Linux and OpenSSH: the source has no year, so no timestamp is set. The original text is kept in attributes and the evidence is untimed.
4. There is no incident-level root cause, so no manifest is written: evaluations are `unverified`. BGL's per-line alert labels are removed from evidence, and the provenance records that the upstream file contains labels that were excluded.

## R3. File import improvements
1. CSV upload with a header row: `timestamp`, `service`, `level`, `message` (aliases allowed), or `metric`, `value`, `unit` for metrics. Extra columns become attributes. Errors name the line.
2. OTLP/JSON traces (`resourceSpans`) per the OpenTelemetry specification: one `trace` evidence row per span. Service comes from the resource `service.name`, and the row keeps `trace_id`, `span_id` and `parent_span_id` (hex) so the M3 graph draws observed dependencies. Status code 2 (error) gives level ERROR. Duration comes from the start and end nanos. Unknown fields are ignored.
3. OTLP/JSON metrics (`resourceMetrics`): gauge and sum data points become metric evidence (`asDouble` or `asInt`). Histograms record count and sum.
4. Existing limits remain (2 MiB, 10,000 records). Rejected files never create an incident.

## R4. Read-only connectors
1. **CloudWatch Logs:** `FilterLogEvents` with `logGroupName`, optional `filterPattern` and `logStreamNamePrefix`, a `startTime`/`endTime` window in ms, a `limit`, and `nextToken` pagination. It continues across empty pages and stops at the event cap or when there is no token. Dedup is by `eventId`. Credentials come from the default AWS chain. The IAM policy needed is documented (`logs:FilterLogEvents`).
2. **OpenSearch:** `POST /<index>/_search` with a `range` query on the configured time field, `sort` on time plus a configured unique tiebreaker field, `search_after` pagination, and an optional `query_string`. Basic auth reads its password from a named environment variable. The host must be in `INCIDENTIQ_OPENSEARCH_ALLOWED_HOSTS` (SSRF protection). Plain HTTP is allowed only for localhost.
3. Messages that are JSON objects provide level and service fields when present. Everything is redacted with the existing redaction before storage.
4. Errors (no credentials, access denied, not found, throttling, timeout, malformed response) are classified, stored on the sync record, and shown. They never crash the server.

## R5. Sources, retrieval and freshness
1. Sources are stored with non-secret configuration, an enabled flag, a poll interval (at least 60 s) and limits (maximum events per sync, maximum look-back window).
2. A sync fetches from the last successful cursor (or the look-back window) to now. It stores the new events in the source's monitoring incident, deduplicated by external id. When that incident reaches the evidence cap, a new one is started. Each sync is recorded append-only (start, end, status `ok|partial|error`, fetched, inserted, duplicates, cursor range, error).
3. Freshness is `never_synced`, `fresh`, `stale` (more than three poll intervals since the last success), or `failing` (last sync errored). The UI never shows a source as healthy without a successful sync.
4. A scheduler (off unless `INCIDENTIQ_SCHEDULER=on`) runs due syncs one at a time. "Sync now" is available on demand.

## R6. Bounded detection, investigation and notifications
1. After each sync that inserted events, detection runs on the monitoring incident. New non-change anomalies (anomaly ids not seen in the previous run) create a notification.
2. With `auto_investigate` enabled on the source, a configured model and fewer than `INCIDENTIQ_AUTO_INVESTIGATE_DAILY_MAX` (default 5) automatic investigations in the current UTC day, an investigation starts with the active version. Its completion creates a notification.
3. Notifications are persistent: kind (`anomaly_detected`, `investigation_completed`, `sync_failed`), severity, title, links to the incident, run and source, and the created and read times. Only the read state can change.
4. Sync failures create a `sync_failed` notification, at most once per consecutive failure streak.

## R7. Benchmarks over suites
`POST /api/benchmarks` accepts `suite` (`controlled` by default, or `petshop`) and `split` (`dev`, `heldout` or all), so changes developed on dev cases can be checked on held-out cases. A promotion comparison requires identical case sets (M4 guard).

## R8. UI
1. A Data Sources screen: public datasets with provenance, license, citation, fetch state and import; connectors with freshness, sync history, errors, sync now and enable/disable; an add-source form with validation errors.
2. Notification bell with an unread count, and a notifications page.
3. Provenance badge and details on every incident. The evaluation scorecard names the label source (controlled synthetic or the public dataset).
4. Suite and split selection for benchmarks.

## R9. Tests
- Parsers (PetShop wide CSV, target, Loghub per system, CSV, OTLP traces and metrics), including malformed input.
- Label isolation: no label, reproducibility text or BGL label in evidence, titles, tool output or prompts.
- PetShop matching policy, including negation.
- Connectors against fixtures: pagination, empty pages, dedup, caps, every error class, the host allowlist.
- Sync, freshness, dedup across syncs, rollover, notifications, the auto-investigation cap.
- Benchmark suites; API and UI tests; Playwright for dataset import, source sync with notifications, and OTLP upload with graph dependencies.

## Deferred
Live verification against real AWS and OpenSearch accounts (needs user credentials); CloudWatch Metrics and X-Ray; OTLP protobuf and gRPC ingestion endpoints; Loghub full-size datasets and HDFS block labels; PetShop `graph.csv` topology import; authentication (M6).
