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
| M1 | Grounded investigator, saved traces, independent evaluation, UI. Frontend migrated to Next.js | implemented; **real-model v1 investigations of the four controlled cases run and independently evaluated on 2026-11-28** (4 runs, 8 evaluations including re-evaluations); small sample, development suite only |
| M2 | Detection, anomaly rules, correlation, incident management, metric time series (modules 1 partly, 2) | implemented |
| M3 | Evidence graph, trace-span dependencies, timeline, hypothesis explorer (module 4) | implemented |
| M4 | Kiro integration: MCP server, hooks, scoped steering, custom agents, versioned investigator, proposals, benchmark reruns, comparison, promotion guard, rollback (modules 6, 10) | implemented; **real-model v1 vs v2 controlled benchmark run on 2026-11-29** (`bench_064f7d8aeaf34d69` vs `bench_274fe7b9b92d4674`, same model `nvidia/nemotron-3.5-super-vl:free`): 1 improved, 2 regressed, 1 unchanged; guard blocked v2 (`regressions:2`); owner rejected promotion; v1 remains active. **v3 development is authorized but has not been started: no v3 files exist and nothing is benchmarked.** MCP registration needs the user to copy one file |
| M5 | Real labeled benchmarks (PetShop, Loghub), CloudWatch/OpenSearch/OTel adapters, live read-only monitoring and notifications (modules 1, 7, 8) | implemented; **live AWS and OpenSearch verification pending** (no credentials); full dataset fetch and import to be run by the user |
| M6 | Authentication and roles, hardening, remaining dashboards, Crew if useful, public hosting and demo (modules 9, 11, 12) | started: security review, public read-only demo mode (backend and proxy read-only checks completed: 23 non-GET routes return 403), read-time sanitization of MCP and public evaluation output, Docker files, demo plan. **Authentication not started. No public deployment exists; hosting needs owner approval. The credentialed Docker secret mount fix is deferred by the owner and not verified.** |

No feature is complete until it works using live application data, including failure states and automated tests. When using a replay, say replay. When ground truth is absent, do not claim root-cause correctness.

## Real-model status (2026-11-29), kept separate from planned work

Sources: `docs/KIRO_BUILD_LOG.md`. All of this ran locally. **No public deployment exists.**

**Real-model results (small sample, development suite).** Model `nvidia/nemotron-3.5-super-vl:free` (OpenRouter free-only policy, cost 0).
- 2026-11-28: four real-model v1 investigations of the Controlled_Dev_Suite (`run_91facba9ace846cc`, `run_20c4dcca202346b1`, `run_075f00f749944826`, `run_b87a7666b55f48df`), each independently evaluated (8 evaluations including re-evaluations).
- 2026-11-29: paired real-model controlled benchmark, v1 `bench_064f7d8aeaf34d69` vs v2 `bench_274fe7b9b92d4674`: 1 improved, 2 regressed, 1 unchanged. The promotion guard blocked v2 (`regressions:2`). The owner rejected promotion. v1 remains active.
- Limits: n = 4 cases, one run per version. v2 was written after failures on these cases. Today's v1 benchmark produced no answer on two cases that v1 answered on 2026-11-28 (model variability or output truncation; not measured).
- v2 was written from the stub-derived proposal `prop_4af6fa5772bd4e1b` (a protocol-stub run in the deleted `/tmp/iq_m4demo` database). The separate real-model-derived proposal `prop_0c7f89ebddb3423b` (from `eval_7cec4e00a85a4092`) is pending and not applied.

**Stub runs and test doubles.** Browser end-to-end tests use a local protocol-stub model (`protocol-stub`); backend tests use scripted providers. These verify mechanics only.

**Verified without a model.** Read-time sanitization of MCP and public evaluation output and the public read-only checks are complete (backend 480 passed, Vitest 140 passed, end-to-end 35 passed). Accepted and disclosed residuals: `ctrl_*` incident ids hint at expected outcomes; score and cap visibility for held-out cases; the evaluation endpoint for development cases returns ground truth by design.

**Not run yet.** v3 (development authorized, not started; no files created, nothing benchmarked); held-out controlled and PetShop-held-out benchmarks; any PetShop benchmark; repeated v1/v2 pairs; live CloudWatch and OpenSearch verification (no credentials); public deployment; authentication and roles.
