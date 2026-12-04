# Tasks: M2 detection, correlation, management, time series

Checked items are implemented and verified (see `docs/KIRO_BUILD_LOG.md`).

- [x] 1. Migration 003, metric ingestion, time-series bucketing (R1)
- [x] 2. Detection engine: rules, baselines, correlation, config (R2, R3)
  - [x] 2.1 Bounded work: baseline history window, bucket cap with `span_too_long` skip reason (added after a hang was found, see build log)
- [x] 3. Detection service and persistence; auto-run after upload and seeding (R2.1, R2.8)
- [x] 4. Incident management: state machine, severity, services, notes, history, merge (R4)
- [x] 5. API routers and error mapping (design API table)
- [x] 6. Backend tests: parser, each rule, baselines, correlation, determinism, integrity, boundaries, management, merge, API, performance bounds (R6)
- [x] 7. Next.js Detection screen, management controls, chart, nav (R5). Replaced: `/detection/:id` redirects to the incident page (alert chapter and charts). Detection configs are now v1 to v3; v3 adds streaming `metric_shift` and `can_page`.
- [x] 8. Vitest tests for the new components; Playwright browser tests (R6)
- [x] 9. Docs: README, build log
