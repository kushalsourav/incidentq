# Design (rev 2)

## 1. Review findings on the existing scaffold
Verified by reading the code and running `python -m pytest -q` in `backend/.venv` (6 passed).

| # | Finding | Impact | Resolution |
|---|---|---|---|
| F1 | Evidence `source_file` for the sample is `checkout_connection_pool.jsonl`. Tool results would show it to the investigator. | Leaks the answer. | Add `source_alias`; tools expose the alias for benchmark cases. Rename the dataset file to a neutral name. |
| F2 | Manifest lists `supporting_event_line_numbers: [2,3,6]`. Line 6 is "Database node healthy", which contradicts a database-down diagnosis. | Evaluator would reward citing the wrong evidence as support. | Manifest schema v2 with `supporting`, `contradicting`, `context`. |
| F3 | Manifest links to the incident only by `case_id == incident id`, and by raw line numbers. | Fragile. | Manifest v2 references `(source_alias, line)`, validated at load. |
| F4 | `/health` hardcodes `ai_investigator_available: false`; a test asserts it. | Misleading once built. | Compute from provider configuration; update the test. |
| F5 | Schema is `CREATE TABLE IF NOT EXISTS` only; no versioning. | Cannot add columns safely. | `schema_migrations` table and ordered migrations. |
| F6 | No `kind`/`attributes` on evidence; timestamps stored as raw strings, offsets not normalized. | Time-range tools and future OTel/CloudWatch need them. | Migration adds `kind`, `attributes`, `ts_utc`, `source_alias`, `content_hash`. |
| F7 | No duplicate detection; uniqueness is by `(incident, file, line)` only. | Re-upload of same content is accepted twice as separate incidents. | Out of M1 scope except `content_hash` column. Noted for M2. |
| F8 | `search` is a LIKE over message and service, ordered by line, capped 500. | Adequate for M1 tools with added filters. | `EvidenceRepository.search` with service, level, time range, limit. |
| F9 | Frontend: one `main.tsx`, no router, no tests, `node_modules` and lockfile absent. Build not verified. | Cannot claim UI works. | Split into modules; add Vitest; run `npm install` and `npm run build` in task 7.1. |
| F10 | Only backend tests exist (6, all ingestion/API). No provider, tool, evaluator tests. | | Covered in tasks. |
| F11 | The sample has 6 lines and one obvious answer. | Weak benchmark. | R6: four controlled cases. State the limitation in the UI. |

## 2. Module layout (backend)
```
backend/app/
  store.py                 existing; add migrations runner
  ingestion.py             existing; add source_alias, ts_utc, kind
  evidence_repo.py         EvidenceRepository protocol + SqliteEvidenceRepository (read-only)
  investigator/
    config.py              loads backend/agent_config/investigator.v1.json, hashes it
    provider.py            ModelProvider protocol, ProviderError, env-based factory
    providers/             openai_compatible.py (first), anthropic.py / bedrock.py later
    tools.py               registry, JSON schemas, bounded read-only implementations
    prompts.py             system prompt text, evidence envelope
    runner.py              orchestration loop, limits, cancellation
    schema.py              pydantic answer model, citation validation
  runs_store.py            run/step/citation persistence (append-only)
  evaluation/
    labels.py              ONLY module that reads manifests (evaluator-side)
    metrics.py             pure functions, no I/O
    scoring.py             weights, caps, versioning
    service.py             loads run + evidence + label, writes evaluation
  api_investigations.py    routers: runs, evaluations
backend/agent_config/      runtime investigator config (not .kiro/steering)
backend/scoring_config/    evaluator weights and caps, versioned
datasets/controlled/       cases + manifests v2
docs/EVALUATION.md         metric definitions, matching policy, repro commands
```
Dependency rule, enforced by test: `investigator/*` may import `evidence_repo`, `runs_store`, `store`; it must not import `evaluation/*`. `evaluation/metrics.py` imports nothing from `investigator/`.

## 3. Data boundary
```
uploads / controlled cases -> evidence table (public) --EvidenceRepository--> tools -> investigator -> runs/steps/citations
                                                                                                        |
benchmark manifest (private) -> evaluation/labels.py ---------------------------------> evaluation/service -> evaluations
```
- Labels are never copied into SQLite tables the investigator can query. The evaluation row stores only a hash of the label, plus per-metric details that reference evidence ids.
- Because the evaluation report shows label content after a run, the API returns it by reading the manifest at request time, not from stored text.
- Linking an incident to a manifest: manifest field `incident_id`. Seeding in `main.lifespan` reads the manifest only for the case title, file and id, through a `load_case_public(manifest)` function that returns a dict with no label fields.

### Manifest v2
```json
{
  "schema_version": 2,
  "case_id": "sample_checkout",
  "kind": "controlled-synthetic",
  "display_label": "Controlled synthetic example, not AWS or production logs",
  "evidence_file": "case_001.jsonl",
  "expected_outcome": "root_cause",
  "ground_truth": {
    "root_cause": {
      "component": "payment-api",
      "aliases": ["payment api", "payment-service"],
      "mechanism_groups": [["connection pool", "connections exhausted", "pool exhaustion"]],
      "text": "payment-api connection-pool exhaustion"
    },
    "evidence": {
      "supporting": [{"line": 2}, {"line": 3}],
      "contradicting": [{"line": 6}],
      "context": [{"line": 1}, {"line": 4}, {"line": 5}]
    }
  }
}
```
Line numbers are resolved to evidence ids at evaluation time through `(incident, source_file, source_line)`. Whether line 1 (deploy v2.1.3) is context or supporting is a labeling decision for the maintainer; it is proposed as `context` because the evidence does not link the deploy to the pool exhaustion.

## 4. Database schema (migration 002; migration 001 is the existing tables)
```sql
ALTER TABLE evidence ADD COLUMN kind TEXT NOT NULL DEFAULT 'log';
ALTER TABLE evidence ADD COLUMN attributes TEXT NOT NULL DEFAULT '{}';   -- JSON
ALTER TABLE evidence ADD COLUMN ts_utc TEXT;                              -- normalized ISO UTC or NULL
ALTER TABLE evidence ADD COLUMN source_alias TEXT;                        -- neutral name shown to the investigator
ALTER TABLE evidence ADD COLUMN content_hash TEXT;

CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);

CREATE TABLE investigation_runs (
  id TEXT PRIMARY KEY,                       -- run_<hex>
  incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('queued','running','succeeded','failed','timed_out','limit_reached','cancelled')),
  failure_reason TEXT,
  created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT,
  agent_config_version TEXT NOT NULL, agent_config_hash TEXT NOT NULL,
  provider TEXT NOT NULL, model_id TEXT NOT NULL, temperature REAL,
  limits_json TEXT NOT NULL, prompt_hash TEXT NOT NULL,
  tokens_in INTEGER, tokens_out INTEGER,
  answer_json TEXT,                          -- validated answer, NULL if none
  citation_errors_json TEXT NOT NULL DEFAULT '[]',
  content_hash TEXT                          -- set at finish: sha256 of steps + answer
);
CREATE UNIQUE INDEX one_active_run ON investigation_runs(incident_id) WHERE status IN ('queued','running');

CREATE TABLE investigation_steps (
  run_id TEXT NOT NULL REFERENCES investigation_runs(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('model_turn','tool_call','tool_result','error')),
  tool_name TEXT, arguments_json TEXT, arguments_hash TEXT,
  result_json TEXT, result_truncated INTEGER NOT NULL DEFAULT 0,
  returned_evidence_ids TEXT NOT NULL DEFAULT '[]',
  started_at TEXT NOT NULL, finished_at TEXT, error TEXT,
  PRIMARY KEY (run_id, ordinal)
);

CREATE TABLE investigation_citations (
  run_id TEXT NOT NULL REFERENCES investigation_runs(id) ON DELETE CASCADE,
  ref TEXT NOT NULL,                         -- 'root_cause' | 'hypothesis:2' | 'claim:5'
  evidence_id TEXT NOT NULL,
  valid INTEGER NOT NULL,                    -- 1 if in incident and retrieved in this run
  PRIMARY KEY (run_id, ref, evidence_id)
);
CREATE INDEX idx_citations_evidence ON investigation_citations(evidence_id);

CREATE TABLE evaluations (
  id TEXT PRIMARY KEY,                       -- eval_<hex>
  run_id TEXT NOT NULL REFERENCES investigation_runs(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  evaluator_version TEXT NOT NULL,
  scoring_config_version TEXT NOT NULL, scoring_config_hash TEXT NOT NULL,
  run_content_hash TEXT NOT NULL,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('verified','unverified','partially_verified')),
  label_hash TEXT,                           -- NULL when unlabeled
  overall_score REAL,                        -- NULL when nothing scoreable
  score_cap_applied INTEGER NOT NULL DEFAULT 0,
  metrics_json TEXT NOT NULL,
  failures_json TEXT NOT NULL
);
CREATE INDEX idx_eval_run ON evaluations(run_id, created_at DESC);
```
Append-only is enforced in `runs_store.py` (no update API after finish) and by triggers that `RAISE(ABORT)` on UPDATE of steps and evaluations. Enable `PRAGMA journal_mode=WAL` and a busy timeout so polling reads do not block the background writer.

SQLite stays the store (steering). PostgreSQL is not justified by M1 functionality.

## 5. Investigator
- **Config** `backend/agent_config/investigator.v1.json`: version, system prompt file, limits, temperature, tool allowlist. Its sha256 is stored on every run.
- **Provider** selection by env: `INCIDENTIQ_MODEL_PROVIDER` (`openai_compatible` first), `INCIDENTIQ_MODEL_ID`, `INCIDENTIQ_MODEL_API_KEY`, `INCIDENTIQ_MODEL_BASE_URL`. Missing values mean `available = false` with a reason. Keys are never returned or stored. Final build: `investigator/failover.py` tries OpenRouter first, then Gemini key 1, then key 2. A call moves on after a 429, a 503 or a used-up local budget. Gemini needs `INCIDENTIQ_GOOGLE_FREE_TIER_ACK=yes`. The model picker offers Automatic, OpenRouter alone or Gemini alone. Every investigation gets at least 50 lookups (`INCIDENTIQ_MIN_LOOKUPS`), and the runner retries a 503 up to 3 times.
- **Loop** (`runner.py`): build messages, call provider with tool schemas, execute at most one validated tool call per step, append step rows as they happen, stop on final answer or limit. Cancellation is checked between steps via a flag read from the run row.
- **Execution** in a FastAPI `BackgroundTasks`-launched thread (sync provider call in a worker). One process, local only. On startup, stale `running`/`queued` rows are failed with `interrupted_by_restart`.
- **Tools** take `incident_id` from the run context, never from model arguments. Argument validation uses pydantic; unknown tools and extra arguments are recorded as `error` steps. Tool output is wrapped as `<evidence_data>...</evidence_data>` JSON with a system instruction that it is untrusted data.
- **Answer validation** and citation validation in `schema.py` (R1.5–R1.7). The repair attempt costs one step.
- **No hidden shortcuts**: no cached or canned answers anywhere in `app/`. The scripted provider lives in `backend/tests/fakes.py`.

## 6. Evaluator
- `metrics.py` functions are pure: `(run_view, evidence_view, label_view | None) -> MetricResult`. `service.py` assembles the views and persists.
- `loop_detection` canonicalizes arguments (sorted keys, normalized strings) before comparing.
- `root_cause_accuracy` implements the matching policy in R3.9 with negation handling: a keyword inside a clause negated by "not", "no", "isn't", "healthy" within the same sentence does not count. Policy and limits (it is keyword based, not semantic) are written in `docs/EVALUATION.md`. An optional LLM judge is a later, separately flagged metric.
- Scoring config `backend/scoring_config/scoring.v1.json` holds weights and the cap. Its hash is stored on each evaluation.
- Metric result shape: `{id, status, value, criteria, details, refs: {steps:[], evidence_ids:[]}}`.

## 7. API
| Method and path | Purpose |
|---|---|
| `GET /health` | adds `ai_investigator_available`, `ai_investigator_reason`, `evaluator_version` |
| `POST /api/incidents/{id}/investigations` | start (202), 404, 409, 503 |
| `GET /api/incidents/{id}/investigations` | list runs with latest evaluation summary |
| `GET /api/investigations/{run_id}` | run with answer, citation errors |
| `GET /api/investigations/{run_id}/steps` | ordered steps |
| `POST /api/investigations/{run_id}/cancel` | cancel |
| `POST /api/investigations/{run_id}/evaluations` | evaluate (409 if not terminal) |
| `GET /api/investigations/{run_id}/evaluations` | history |
| `GET /api/evaluations/{id}` | full report; includes label content only for labeled cases, read from manifest |
| `GET /api/evidence/{evidence_id}` | single evidence row, for citation links |

CORS methods must add nothing beyond GET and POST. The label content is returned only by `GET /api/evaluations/{id}`.

## 8. Frontend
(Superseded by section 12: the UI is now Next.js with path routes instead of a hash router.) Split `main.tsx` into `api.ts`, `App.tsx`, and screens `IncidentExplorer`, `InvestigationStudio`, `EvaluationLab`. Add Vitest and Testing Library for: citation link rendering, unverified badge and no-score rendering, disabled start with reason, polling stop on terminal status. Keep the existing style and components; no new UI library.

## 9. Future integration seams (no M1 code beyond the interfaces)
- **CloudWatch / OpenSearch / OTel**: implement `EvidenceRepository` (`search`, `get`, `list_services`, `summary`) plus an ingestion adapter that writes normalized rows with `kind`, `attributes`, and `source_alias`. Tools and evaluator are unchanged.
- **MCP (M3)**: a separate process wrapping `tools.py` functions and the GET endpoints. Read-only; no label access.
- **Versioned investigator (M3)**: `agent_config/investigator.v{n}.json` files plus run and evaluation rows already record version and hash.
- **Crew (M5)**: consumes HTTP API only.

## 10. Test plan
Unit
- Parsers and redaction (existing); `ts_utc` normalization with offsets, missing and invalid timestamps; neutral alias.
- Tools: scoping to incident, row and size caps, rejection of extra arguments and of other incident ids.
- Citation validation: foreign incident id, nonexistent id, id never retrieved in run, valid id.
- Answer schema: diagnosed without citation, invalid JSON, repair attempt succeeds, repair fails.
- Evaluator metrics with hand-built run views: each metric pass, fail, unverified and not_applicable; loop detection; cap applied; `null` overall when nothing scoreable.
- Root-cause matcher: exact, alias, near-miss, negation ("database crashed" vs pool label), empty text.
- Determinism: evaluate twice, equal metric JSON; re-evaluation adds a row.
- Manifest validation: bad line reference, missing field, wrong schema version.

Integration (TestClient, scripted provider from `tests/fakes.py`)
- Happy path labeled run: start, poll, steps saved, citations valid, evaluate, reopen after reopening the database.
- Unlabeled upload run: evaluation `unverified`, no verdict, `evidence_support` not_applicable.
- Insufficient-evidence and healthy cases with correct and incorrect agent behavior.
- No provider configured: 503 and `/health` reason; browsing still works.
- Timeout, limit reached, provider error, cancel, restart recovery: partial steps persisted, non-success status.
- Concurrent start returns 409.
- Prompt-injection fixture with a scripted provider that tries a disallowed tool.
- Canary: sentinel in test label absent from every model request, tool result, API response and DB row of the investigator tables.
- Import-boundary test (R5.4).
- API key absent from DB and responses.

Frontend (Vitest) as in section 8, plus `npm run build` as a gate.

Real-model smoke (manual, not CI): one run per controlled case with a real key, results saved and recorded in `KIRO_BUILD_LOG.md` only as observed.

## 11. Implementation notes and deviations from this design (recorded after implementation)
- **One step row per tool call.** A tool call and its result are stored in one `tool_call` step (arguments, result, returned ids, error). The `tool_result` kind exists in the schema but is unused. Model turns are `model_turn` rows, failures `error` rows.
- **Cancellation of a running run** uses an in-process flag checked between steps, which is valid for the single-process local deployment. Queued runs are cancelled immediately in the database.
- **`service_summary` ids do not count as retrieved.** The tool lists severe evidence ids, but they only count as citable after `get_evidence` or `search_evidence` returned the row.
- **Uncited diagnosis**: a `diagnosed` answer with no valid root-cause citation ends `failed` with reason `uncited_diagnosis`. The answer and citations are kept for inspection and still evaluated (as `UNSUPPORTED_DIAGNOSIS`).
- **Label access split.** `app/cases.py` seeds controlled incidents by reading only the public manifest fields (`incident_id`, `title`, `kind`, `evidence_file`). `app/evaluation/labels.py` is the only module that reads `ground_truth`. A test asserts the investigator package imports neither module.
- **Source aliases** are `file-N`, assigned per incident by file order, for every incident, not only benchmark cases.
- **Evaluator integrity check.** The evaluator recomputes the run content hash and refuses a run whose stored answer or steps no longer match (`run_integrity`).
- **`INSUFFICIENT_EVIDENCE` is a capped critical failure** (see `docs/EVALUATION.md`). Rev 2 only capped `WRONG_ROOT_CAUSE` and `UNSUPPORTED_DIAGNOSIS`.
- **Runs with no answer are not scored** (overall `null`), even if their tool calls were clean, so a run that failed early cannot look good on process metrics.
- **Provider injection for tests** uses a FastAPI dependency (`provider_source`) instead of a module-level override. The scripted provider is only in `backend/tests/`. The real adapter is additionally exercised over HTTP against a local protocol stub in `test_http_adapter_integration.py`.
- **Not done at the time:** real-model run (no credentials available; real-model runs were done later); evidence-ID stability for databases created before the `case_001.jsonl` rename (evidence ids hash the file name, so ids of a pre-rename `sample_checkout` row would differ from newly seeded ones; no such database existed in this workspace).

## 12. Frontend migration to Next.js (App Router, TypeScript, Tailwind)
**Layout**
```
frontend/src/app/            layout.tsx (AppProvider + AppShell), page.tsx (redirect), loading/error/not-found,
                             incidents/[incidentId], agent, new, how-it-works (final build; the old paths are redirects in `next.config.ts`),
                             api/[...path]/route.ts and health/route.ts (proxy), globals.css (Tailwind + legacy component styles)
frontend/src/components/     Client Components (AppProvider, AppShell, screens, IncidentExplorer, InvestigationStudio, EvaluationLab, RunReport, TraceView, ScoreCard, EvidenceChip)
frontend/src/lib/            api.ts (same-origin client), nav.ts (route <-> path helpers, useNavigate)
frontend/src/server/         backend-proxy.ts (server-only)
frontend/e2e/                Playwright suite and the protocol stub
```
**API communication.** Rewrites were rejected because Next.js evaluates them at build time, which would bake the backend address into the build. Route handlers read `INCIDENTIQ_API_URL` per request, enforce the allow-list (`/api/*`, `/health`, GET and POST), strip cookies and authorization, reduce response headers to `content-type`, bound the request at 60 s, and return generic `502`/`504` errors. FastAPI CORS now allows `localhost:3000` only for direct tool access; the browser path needs no CORS.
**Styling.** Tailwind v4 via `@tailwindcss/postcss`. The app shell and error/loading/not-found pages use utilities. The M1 component styles were carried into `globals.css` under `@layer components` and are to be converted incrementally. External Google Fonts were dropped: the UI falls back to system fonts, so there are no third-party requests.
**Behavior changes during the migration.** Hash routes became path routes (`#/investigate/x` is now `/investigate/x`). Starting a run now fetches the run immediately instead of waiting for the first poll. A run-load error is no longer cleared by a successful list load (found by the browser E2E).
**Known limits.** The proxy is unauthenticated like the backend (module 11 is later). `next start` honors `INCIDENTIQ_API_URL` at runtime; `next dev` reads it at start-up.

## 13. Environment configuration and recovery verification (Phase 2)
- All configuration variables use the single prefix `INCIDENTIQ_`: `MODEL_PROVIDER`, `MODEL_ID`, `MODEL_API_KEY`, `MODEL_BASE_URL`, `DB_PATH`, `BENCHMARK_DIR`, `AGENT_CONFIG_VERSION`, `ENV_FILE`, `API_URL` (frontend, server-side). A test scans the repository and fails on any other `INCIDENT?_` spelling.
- `app/envfile.py` loads `backend/.env` (or `INCIDENTIQ_ENV_FILE`) at start-up: only `INCIDENTIQ_*` keys, real environment wins, empty values ignored, values never logged, warning (names only) if the file is group or world readable. The provider's `repr` excludes the key.
- `tests/test_real_process_recovery.py` runs the real uvicorn process against a holding protocol stub to verify SIGKILL mid-run, restart recovery (`interrupted_by_restart`, partial steps kept), unchanged evaluations after restart, deterministic re-evaluation and cancellation of a running run.
