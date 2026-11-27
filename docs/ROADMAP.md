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

- **M0 starter scaffold**: local API, persistence, controlled sample, read/search/upload UI and tests (ChatGPT-authored; verify it in the target environment).
- **M1 FIRST KIRO SPEC**: model-driven diagnosis with tools and citations; saved investigation traces; independently computed evaluation for labeled/unlabeled cases; tests; UI result views.
- **M2**: robust incident detection, correlation and time-series evidence visualization.
- **M3**: Kiro MCP improvement flow, versioned agent configuration, compare/rerun, regression guards, development hooks.
- **M4**: real labeled benchmark integration, CloudWatch/OpenSearch/OTel adapters and live incident processing.
- **M5**: remaining dashboards, access control, security hardening, Crew if beneficial, public hosting and demo.

No feature is complete until it works using live application data, including failure states and automated tests. When using a replay, say replay. When ground truth is absent, do not claim root-cause correctness.
