---
inclusion: fileMatch
fileMatchPattern: "backend/{app/detection,app/graph,detection_config}/**"
---
# Detection and evidence-graph rules

- Detection and the graph read only persisted records. No model calls, no labels, no invented evidence or baselines.
- Every anomaly and every graph edge cites real evidence ids or a stored run, detection run or evaluation (`provenance`).
- Use the fixed vocabulary: observed, correlated, inferred, verified. Never add a causal relation; temporal order is not causation. Do not use "root cause" or "caused by" in detection output.
- `verified` only when the run's latest evaluation is labeled and root-cause accuracy passed.
- Keep work bounded: bucket caps, history windows, evidence-node caps. Add a performance regression test for any new loop over time buckets or points.
- Threshold changes go in a new `detection.vN.json`.
