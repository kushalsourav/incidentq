# IncidentIQ — accepted feature scope and delivery sequence

Frankenstein category. Scope remains all twelve modules, delivered as connected and tested functionality:

1. Data ingestion (JSON/JSONL/text, metrics, alerts, CloudWatch, OpenSearch, OTel)
2. Incident detection and management
3. Evidence-grounded AI incident investigator
4. Evidence graph / timeline
5. Independent evaluation engine (ground truth vs evidence-only modes)
6. Kiro improvement and regression loop
7. Real-dataset benchmark lab
8. Read-only live monitoring / incident notifications
9. Integrated dashboard (eight product screens)
10. Kiro Specs, steering, hooks, MCP, custom agents, optional Crew
11. Authentication, authorization, redaction, auditability and safe operations
12. Integration tests, deployments, reproducibility and public demo

## Milestones

Renumbered on 2026-11-27 to match the approved phase plan. Status is what has been verified in `docs/KIRO_BUILD_LOG.md`.

| Milestone | Scope | Status |
|---|---|---|
| M0 | Starter scaffold (ChatGPT-authored) | done |
| M1 | Grounded investigator, saved traces, independent evaluation, UI. Frontend migrated to Next.js | implemented; **real-model run pending** |
| M2 | Detection, anomaly rules, correlation, incident management, metric time series (modules 1 partly, 2) | implemented |
| M3 | Evidence graph, trace-span dependencies, timeline, hypothesis explorer (module 4) | implemented |
| M4 | Kiro integration: MCP server, hooks, scoped steering, custom agents, versioned investigator, proposals, benchmark reruns, comparison, promotion guard, rollback (modules 6, 10) | implemented; **real-model before-and-after measurement pending**; MCP registration needs the user to copy one file |
| M5 | Real labeled benchmarks (PetShop, Loghub), CloudWatch/OpenSearch/OTel adapters, live read-only monitoring and notifications (modules 1, 7, 8) | implemented; **live AWS and OpenSearch verification pending** (no credentials); full dataset fetch and import to be run by the user |
| M6 | Authentication and roles, hardening, remaining dashboards, Crew if useful, public hosting and demo (modules 9, 11, 12) | started: security review, public read-only demo mode, Docker files, demo plan. **Authentication and hosting not started; hosting needs owner approval** |

No feature is complete until it works using live application data, including failure states and automated tests. When using a replay, say replay. When ground truth is absent, do not claim root-cause correctness.
