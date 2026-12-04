# Implementation tasks (rev 2, approved; implemented in this session)

Checked items were implemented and their tests run (see `docs/KIRO_BUILD_LOG.md` for commands and results). Unchecked items are not done. Requirement references are to `requirements.md`.

- [x] 0. Review spec against the scaffold; run baseline tests (6 passed); record findings in `design.md` section 1. (Done in the spec review session.)

- [x] 1. **Migrations and dataset hygiene** (R2, R5.3, R6, F1–F6)
  - [x] 1.1 Add `schema_migrations` runner to `store.py`; migration 001 = existing tables, 002 = design section 4. WAL and busy timeout.
  - [x] 1.2 Ingestion writes `kind`, `attributes`, `ts_utc`, `source_alias`, `content_hash`.
  - [x] 1.3 Rename sample evidence to a neutral file name; manifest schema v2 with validator; correct line 6 to `contradicting`. Maintainer confirms label choices for line 1.
  - [x] 1.4 Author three more controlled cases (insufficient evidence, misleading symptom, healthy/false alarm) and one unlabeled fixture, each marked `controlled-synthetic`.
  - Tests: migration idempotence and upgrade of an existing v1 database; `ts_utc` normalization; manifest validation errors; seeded cases load.

- [x] 2. **EvidenceRepository and tools** (R1.3, R1.4, R5, R9.1)
  - [x] 2.1 `evidence_repo.py` read-only repository with search filters.
  - [x] 2.2 `investigator/tools.py` registry with pydantic argument schemas, caps, re-redaction.
  - Tests: incident scoping, caps, extra-argument rejection, alias instead of file name for benchmark cases.

- [x] 3. **Run persistence** (R2)
  - [x] 3.1 `runs_store.py`: create run, append step, finish, citations; append-only triggers; one-active-run index; startup recovery.
  - Tests: persistence across reopen, immutability, cascade delete, 409 condition.

- [x] 4. **Provider adapter, config and runner** (R1, R8)
  - [x] 4.1 `agent_config/investigator.v1.json`, prompts, config hashing.
  - [x] 4.2 `ModelProvider` protocol and `openai_compatible` adapter, env configuration, availability and reason. Verified against a local HTTP protocol stub first; real-model runs came later (see `docs/KIRO_BUILD_LOG.md`).
  - [x] 4.3 `schema.py` answer and citation validation; `runner.py` loop with limits, timeouts, cancellation, repair attempt.
  - [x] 4.4 `tests/fakes.py` scripted provider (tests only).
  - Tests: happy path, invalid answer, uncited diagnosis, each limit, timeout, provider error, cancel, injection fixture, key absent from storage.

- [x] 5. **Evaluator** (R3, R4, R5)
  - [x] 5.1 `labels.py` and manifest loading (evaluator-side only).
  - [x] 5.2 `metrics.py` pure metrics; root-cause matcher with negation handling.
  - [x] 5.3 `scoring.py`, `scoring.v1.json`, cap and null-overall behavior.
  - [x] 5.4 `service.py` persistence and re-evaluation history.
  - [x] 5.5 `docs/EVALUATION.md`.
  - Tests: every metric in all four statuses, matcher cases, determinism, unlabeled path, malformed input, canary and import-boundary tests.

- [x] 6. **API** (design section 7)
  - [x] 6.1 Routers, health fields, evidence-by-id endpoint, validation and error mapping.
  - [x] 6.2 Update the existing `/health` test that asserts `ai_investigator_available is False`.
  - Tests: integration flow with scripted provider, 404/409/503, labeled and unlabeled evaluation, restart persistence.

- [x] 7. **Frontend** (R7). Studio and Lab were replaced in the final build by the Investigate page and the incident case file.
  - [x] 7.1 Install dependencies, confirm baseline `npm run build`; split into modules; hash router.
  - [x] 7.2 Investigation Studio (start, poll, cancel, report, trace, citation links).
  - [x] 7.3 Evaluation Lab (scorecard, status badge, history, failure details).
  - [x] 7.4 Reliability stat derived from stored evaluations or `—`.
  - [x] 7.5 Vitest + Testing Library tests listed in design section 8.
  - Gate: `npm run build` and `npm test` pass.

- [ ] 8. **Full verification** (8.1 and 8.2 done; 8.3 open)
  - [x] 8.1 Run the full backend and frontend suites; record exact output.
  - [x] 8.2 Real-model runs on each controlled case, evaluated, rows kept (Phase 1, 2026-11-28 and 2026-11-29; see the build log).
  - [ ] 8.3 Open: no record of a restart and re-evaluation check on the real-model rows. Original wording: reproduce on a real-model run (restart backend, reopen, re-evaluate, compare). Restart persistence and re-evaluation determinism are already covered by automated tests with the scripted provider (`test_everything_survives_restart`, `test_evaluation_history_is_append_only_and_repeatable`); the real-run repeat was not recorded.

- [x] 9. **Documentation and log**
  - [x] 9.1 README: new endpoints, env vars, commands, limitations. Remove "not implemented" claims only for what is verified.
  - [x] 9.2 `KIRO_BUILD_LOG.md` entries for each task with real commands and results.
  - [x] 9.3 Summarize M2 onward (in the final session summary and README roadmap pointer).

Dependencies: 1 → 2 → 3 → 4 → 6; 5 depends on 1 and 3 and can proceed in parallel with 4; 7 depends on 6; 8 depends on all.

## Follow-up: frontend platform migration (approved after M1)
- [x] 10. Migrate `frontend/` from React + Vite to Next.js App Router + TypeScript + Tailwind CSS (design section 12, R10).
  - [x] 10.1 Git checkpoint tag `checkpoint-pre-nextjs-migration`.
  - [x] 10.2 Routes, layouts, Client Components, loading/error/not-found boundaries.
  - [x] 10.3 Server-side proxy to FastAPI with runtime `INCIDENTIQ_API_URL`; security headers.
  - [x] 10.4 Port and extend Vitest tests; add migration and proxy regression tests.
  - [x] 10.5 Playwright browser suite against real FastAPI and a protocol stub.
  - [x] 10.6 Remove Vite app config; update steering, README, build log.
