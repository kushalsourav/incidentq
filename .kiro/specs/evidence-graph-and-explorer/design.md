# Design: M3 evidence graph and explorer

## Backend
- `app/graph/builder.py`: pure `build_graph(inputs, filters, caps) -> dict`. Inputs are plain dicts assembled by `app/graph/service.py`: `incident`, `evidence` (rows with parsed attributes), `detection` (result of one run or None), `run` (investigation run with answer and citations or None), `evaluation` (latest evaluation summary for that run or None: `verification_status`, root-cause metric status). No I/O, no clock, no labels.
- `app/graph/service.py`: resolves defaults and validation, loads inputs, calls the builder, and builds the timeline.
- `app/api_graph.py`: `GET /api/incidents/{id}/graph`, `GET /api/incidents/{id}/timeline`.
- No migration: the graph is derived on request.

### Node ids
`svc:<name>`, `ev:<evidence_id>`, `an:<anomaly_id>`, `cg:<group_id>`, `hyp:<run_id>:<index>`, `dx:<run_id>`. The `ref` field names the persisted record.

### Edge ids
`<relation>:<from>-><to>`. Every edge carries `relation`, `epistemic`, `label`, `provenance` (`{"source": "evidence"|"detection_run"|"investigation_run"|"evaluation", "id": ..., "evidence_ids": [...]}`).

### Verified rule
`verified` replaces `inferred` on the diagnosis node and its `supports` edges only if the latest evaluation of that run has `verification_status == "verified"` and the `root_cause_accuracy` metric status is `pass`. The evaluation id goes in provenance. If accuracy failed, the diagnosis node gets `assessment: "contradicted_by_label"` and edges stay `inferred`. Unlabeled stays `inferred` with `assessment: "unverified"`.

### Dependencies from spans
Index evidence by `span_id`. For an evidence row with `parent_span_id` whose parent row exists in the included evidence and has a different service, add `calls` from parent service to child service. Aggregate per service pair with all evidence ids (cap 20) and the trace ids involved.

### Selection and caps
Required evidence = cited by included anomalies or the run (valid citations) plus rows with span attributes involved in a `calls` edge. Then add the most severe rows per service, round-robin by service, sorted by level rank then time then line, until `max_evidence_nodes` (60). Filters are applied before selection. Anomalies are kept when at least one cited evidence row passes the filters (or when they have no time and the time filter is absent). Correlation groups are kept when two or more of their anomalies are kept.

## Frontend
- Final build: `/graph/[incidentId]` is now a redirect to the incident page (`next.config.ts`). The graph and timeline endpoints remain. The incident page shows `ComponentGraph` and the investigation replay instead of `GraphScreen`. RCAEval incidents get their component graph from stored structure rows (`backend/app/component_graph.py`).
- Original plan: `/graph/[incidentId]` page, `GraphScreen` (client) loading graph and timeline.
- `graph/layout.ts`: pure deterministic layout: columns are services ordered by first appearance time (then name); rows by layer: service header (layer 0), evidence (layer 1, sorted by time), anomalies (layer 2), correlations and changes (layer 3), hypotheses and diagnosis (layer 4, centered). Returns positions; unit tested.
- `GraphCanvas` (SVG, viewBox pan and zoom via buttons, wheel and drag; nodes as focusable `<g role="button">`), `NodePanel`, `GraphLegend`, `HypothesisExplorer`, `TimelineView`, filter bar.
- Epistemic styles: observed solid, correlated dashed, inferred dotted, verified solid. Colours come from Material 3 roles, not raw hex.

## Limits stated in the UI
Layout is schematic, not a topology map. Dependencies appear only when span fields exist in the evidence. AI-inferred edges are model claims. "Verified" means it matched a controlled synthetic label.
