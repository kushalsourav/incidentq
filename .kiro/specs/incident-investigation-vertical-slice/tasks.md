# Implementation tasks (rev 2, awaiting approval)

Nothing below is implemented. Each task ends with its tests passing before the next begins. Requirement references are to `requirements.md`.

- [x] 0. Review spec against the scaffold; run baseline tests (6 passed); record findings in `design.md` section 1. (Done in the spec review session.)

- [ ] 1. **Migrations and dataset hygiene** (R2, R5.3, R6, F1–F6)
  - [ ] 1.1 Add `schema_migrations` runner to `store.py`; migration 001 = existing tables, 002 = design section 4. WAL and busy timeout.
  - [ ] 1.2 Ingestion writes `kind`, `attributes`, `ts_utc`, `source_alias`, `content_hash`.
  - [ ] 1.3 Rename sample evidence to a neutral file name; manifest schema v2 with validator; correct line 6 to `contradicting`. Maintainer confirms label choices for line 1.
  - [ ] 1.4 Author three more controlled cases (insufficient evidence, misleading symptom, healthy/false alarm) and one unlabeled fixture, each marked `controlled-synthetic`.
  - Tests: migration idempotence and upgrade of an existing v1 database; `ts_utc` normalization; manifest validation errors; seeded cases load.

- [ ] 2. **EvidenceRepository and tools** (R1.3, R1.4, R5, R9.1)
  - [ ] 2.1 `evidence_repo.py` read-only repository with search filters.
  - [ ] 2.2 `investigator/tools.py` registry with pydantic argument schemas, caps, re-redaction.
  - Tests: incident scoping, caps, extra-argument rejection, alias instead of file name for benchmark cases.

- [ ] 3. **Run persistence** (R2)
  - [ ] 3.1 `runs_store.py`: create run, append step, finish, citations; append-only triggers; one-active-run index; startup recovery.
  - Tests: persistence across reopen, immutability, cascade delete, 409 condition.

- [ ] 4. **Provider adapter, config and runner** (R1, R8)
  - [ ] 4.1 `agent_config/investigator.v1.json`, prompts, config hashing.
  - [ ] 4.2 `ModelProvider` protocol and one real provider (`openai_compatible`), env configuration, availability and reason. *Blocked on provider decision, see blockers.*
  - [ ] 4.3 `schema.py` answer and citation validation; `runner.py` loop with limits, timeouts, cancellation, repair attempt.
  - [ ] 4.4 `tests/fakes.py` scripted provider (tests only).
  - Tests: happy path, invalid answer, uncited diagnosis, each limit, timeout, provider error, cancel, injection fixture, key absent from storage.

- [ ] 5. **Evaluator** (R3, R4, R5)
  - [ ] 5.1 `labels.py` and manifest loading (evaluator-side only).
  - [ ] 5.2 `metrics.py` pure metrics; root-cause matcher with negation handling.
  - [ ] 5.3 `scoring.py`, `scoring.v1.json`, cap and null-overall behavior.
  - [ ] 5.4 `service.py` persistence and re-evaluation history.
  - [ ] 5.5 `docs/EVALUATION.md`.
  - Tests: every metric in all four statuses, matcher cases, determinism, unlabeled path, malformed input, canary and import-boundary tests.

- [ ] 6. **API** (design section 7)
  - [ ] 6.1 Routers, health fields, evidence-by-id endpoint, validation and error mapping.
  - [ ] 6.2 Update the existing `/health` test that asserts `ai_investigator_available is False`.
  - Tests: integration flow with scripted provider, 404/409/503, labeled and unlabeled evaluation, restart persistence.

- [ ] 7. **Frontend** (R7)
  - [ ] 7.1 Install dependencies, confirm baseline `npm run build`; split into modules; hash router.
  - [ ] 7.2 Investigation Studio (start, poll, cancel, report, trace, citation links).
  - [ ] 7.3 Evaluation Lab (scorecard, status badge, history, failure details).
  - [ ] 7.4 Reliability stat derived from stored evaluations or `—`.
  - [ ] 7.5 Vitest + Testing Library tests listed in design section 8.
  - Gate: `npm run build` and `npm test` pass.

- [ ] 8. **Full verification**
  - [ ] 8.1 Run the full backend and frontend suites; record exact output.
  - [ ] 8.2 Manual real-model run on each controlled case (needs key); evaluate each; keep the saved rows.
  - [ ] 8.3 Reproduce: restart backend, reopen runs and evaluations, re-evaluate one run and compare metric JSON.

- [ ] 9. **Documentation and log**
  - [ ] 9.1 README: new endpoints, env vars, commands, limitations. Remove "not implemented" claims only for what is verified.
  - [ ] 9.2 `KIRO_BUILD_LOG.md` entries for each task with real commands and results.
  - [ ] 9.3 Summarize M2 onward.

Dependencies: 1 → 2 → 3 → 4 → 6; 5 depends on 1 and 3 and can proceed in parallel with 4; 7 depends on 6; 8 depends on all.
