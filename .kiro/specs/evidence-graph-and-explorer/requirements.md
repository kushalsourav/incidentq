# IncidentIQ M3: evidence graph, service dependencies, timeline, hypothesis explorer

Implements product-vision module 4 (evidence graph and root-cause explorer) on top of M1 (runs, citations, evaluations) and M2 (detection, correlation). Roadmap numbering: the user's plan calls this phase "M3"; `docs/ROADMAP.md` is updated accordingly. The 12-module scope is unchanged.

## Principles
- The graph is **computed on request** from persisted data only: evidence rows, detection runs, investigation runs and their citations, and evaluations. Nothing is invented and nothing is stored that is not derivable.
- Every edge has a `relation`, an `epistemic` class and a `provenance` that names the stored records it came from.
- Epistemic classes (fixed vocabulary):
  - `observed`: stated directly by a stored record (an evidence row belongs to a service; a trace span names its parent; an anomaly cites an evidence row; a run cites an evidence row).
  - `correlated`: produced by the deterministic M2 correlation (time proximity or shared identifier). Explicitly not causal.
  - `inferred`: produced by the AI investigator (a hypothesis and its supporting citations, a diagnosis). It is a model claim, not a fact.
  - `verified`: only when a labeled evaluation of that run passed root-cause accuracy. It applies to the diagnosis node and its cited support, and the label used is controlled synthetic unless stated otherwise. Unlabeled cases are never `verified`.
- Temporal order never becomes a causal edge. There is no edge type "causes".

## R1. Graph API
1. `GET /api/incidents/{id}/graph?run_id=&detection_run_id=&include_merged=&service=&min_level=&since=&until=` returns `{nodes, edges, sources, filters, counts, legend, notes}`.
2. Defaults: latest detection run, latest investigation run that has an answer, merged sources included.
3. Node kinds: `service`, `evidence` (log or metric), `anomaly`, `correlation`, `hypothesis`, `diagnosis`, `change` (change-category anomaly). Each node has `id`, `kind`, `label`, optional `service`, `at`, `severity`, and a `ref` naming the persisted record (`evidence:<id>`, `anomaly:<detection_run>/<id>`, `run:<run>/hypothesis:<i>` etc.).
4. Edge relations: `emitted_by` (evidence to service, observed), `cites` (anomaly to evidence, observed), `groups` (correlation to anomaly, correlated), `co_occurs` (service to service when a correlation group spans them, correlated, ordered by first appearance and labeled "first appeared before"), `calls` (service to service from trace parent/child spans in evidence attributes, observed), `supports` (hypothesis or diagnosis to evidence, inferred, or verified), `contradicts` (rejected hypothesis to evidence, inferred), `proposes` (diagnosis to hypothesis, inferred).
5. Evidence nodes included: every evidence row cited by an included anomaly or run, plus the most severe rows per service up to a cap (default 60 evidence nodes total), and always every row that a node references. Counts report how many evidence rows exist vs are shown.
6. Filters: `service` (exact), `min_level` (`INFO|WARN|ERROR`), `since`/`until` (ISO). Filters apply to evidence and anomalies; structural nodes linked only to filtered-out items are dropped; the response states the filters applied.
7. Invalid run ids (not belonging to the incident) return `404`; malformed timestamps `422`; unknown incident `404`.
8. Only citations recorded as valid in M1 become `supports` edges. Invalid citations are listed under `notes` and never drawn.
9. Deterministic: same persisted inputs and filters give the same graph.
10. No label content is returned by the graph endpoint; only the verification status of an evaluation and whether root-cause accuracy passed.

## R2. Service dependencies
1. Observed dependencies come only from evidence attributes `span_id`, `parent_span_id`, `trace_id` (OpenTelemetry-style fields in uploaded JSON). A `calls` edge is drawn from the parent span's service to the child span's service and lists the evidence ids. When no such attributes exist the API says so (`notes`), and no dependency is invented from log text.
2. Co-occurrence between services (from correlation) is drawn separately and visually distinct from observed dependencies.

## R3. Timeline
1. `GET /api/incidents/{id}/timeline` returns a chronological list of: evidence rows (warn and above, plus all change events and all cited rows), anomalies, correlation group spans, investigation runs (start and end) and evaluations, each with its persisted reference and epistemic class. Untimed items are listed separately.
2. Pagination by `limit` (max 500) and the total count.

## R4. UI
1. An Evidence Graph screen at `/graph/{incident}` with an interactive SVG graph: deterministic layout (services in columns by first appearance; evidence, anomalies and claims placed in layers), pan and zoom, keyboard-focusable nodes, highlight of a node's neighborhood on hover or focus.
2. Clicking a node opens a side panel with the persisted record: evidence opens the original row (message, source alias and line, timestamp, attributes); anomalies show rule details and cited evidence; hypotheses and diagnoses show the investigation text, stance, and a link to the run and its evaluation.
3. Edge styles encode epistemic class (solid observed, dashed correlated, dotted inferred, green verified) and a visible legend explains each. A banner states that correlation and temporal order do not establish causation and that AI-inferred links are claims.
4. Filters for service, level, time window, run selection; and a toggle to show or hide inferred (AI) links.
5. A hypothesis explorer lists each hypothesis with its stance, supporting and contradicting evidence, and whether the evaluation found the citations valid; selecting one highlights its subgraph.
6. A timeline view with the same references and click-through.
7. Empty, loading and error states. Graphs above the node cap state that they are truncated.

## R5. Tests
Builder unit tests for each edge rule and epistemic class, filters, caps, determinism, no causal edges from temporal order, only valid citations drawn, verified only with labeled passing evaluation, unlabeled never verified, trace dependency extraction, absence notes; API tests; Vitest for graph rendering, legend, node panel, filters and hypothesis highlighting; Playwright E2E using real persisted runs (protocol stub provider) and detection.

## Deferred
Graph comparison before/after an incident, cross-incident graphs, persisted manual annotations on edges, OTLP file import (only JSON span fields in uploaded evidence are read in M3).
