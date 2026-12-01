# Kiro build log

Record, for each entry: date and feature/task, Kiro surface, related spec or steering file, what Kiro actually wrote/refactored/tested, hook/MCP use, commands and actual results, where other tools helped, and surprises or decisions.

Do not fabricate test results, feature completion or Kiro usage.

---

## 2026-11-27: Spec review of the M1 vertical slice
- **Surface:** Kiro IDE agent session (Autopilot).
- **Spec/steering:** `.kiro/specs/incident-investigation-vertical-slice/`, `.kiro/steering/product.md`, `.kiro/steering/engineering.md`.
- **Read:** `docs/product-vision.md` (full), `docs/ROADMAP.md`, `docs/FIRST_KIRO_PROMPT.md`, steering files, the three spec files, all backend modules and tests, `frontend/src/main.tsx`, the controlled dataset and manifest.
- **Commands run:**
  - `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt` in `backend/` (succeeded).
  - `.venv/bin/python -m pytest -q` in `backend/`: **6 passed**, 1 deprecation warning (starlette TestClient/httpx).
  - Not run: frontend install or build; no frontend tests exist.
- **Files changed by Kiro:** rewrote `requirements.md`, `design.md`, `tasks.md` (rev 2); this log. No application code changed.
- **Findings recorded in `design.md` section 1:** the sample's evidence file name states the answer (leak to the investigator); manifest marks the "database healthy" line as supporting evidence; `/health` hardcodes the investigator as unavailable; no schema versioning; evidence lacks kind/attributes/normalized UTC time; frontend build unverified.
- **Not done:** no investigator, evaluator, persistence tables or UI exist yet. No model call has been made. No scores exist.
- **Authorship note:** the original scaffold and the rev 1 spec draft were written by ChatGPT, not Kiro.

---

## 2026-11-27: M1 vertical slice implementation (tasks 1 to 7, 9)
- **Surface:** Kiro IDE agent session (Autopilot), after the spec rev 2 was approved. Hooks, MCP, custom agents and Crew were **not** used.
- **Spec/steering:** `.kiro/specs/incident-investigation-vertical-slice/` (requirements, design, tasks), `.kiro/steering/product.md`, `.kiro/steering/engineering.md`.
- **Git:** initialized the repository (it was not one) and committed a baseline (`53b6b08`) before code changes, then a backend commit (`4298407`). Nothing was pushed.
- **Credentials:** no `INCIDENTIQ_MODEL_*`, `OPENAI_*` or `ANTHROPIC_*` variables were set. **No real-model investigation has been run.** Tasks 8.2 and 8.3 stay open.

### What Kiro wrote
- **Backend:** `store.py` (ordered migrations 001/002, WAL, append-only triggers), `ingestion.py` (UTC normalization, attributes, aliases, content hash), `cases.py`, `benchmark_dir.py`, `evidence_repo.py`, `runs_store.py`, `api_investigations.py`, `main.py` changes, `investigator/` (`config`, `provider`, `openai_compatible`, `schema`, `tools`, `runner`), `evaluation/` (`labels`, `metrics`, `scoring`, `service`), `agent_config/investigator.v1.*`, `scoring_config/scoring.v1.json`.
- **Data:** renamed `checkout_connection_pool.jsonl` to `case_001.jsonl` and its manifest to `case_001_manifest.json` (schema v2: supporting, contradicting, context; deploy at line 1 is context, healthy-database line 6 is contradicting). Added controlled cases `case_002` (insufficient evidence), `case_003` (misleading symptoms), `case_004` (false alarm), all synthetic.
- **Frontend:** split `main.tsx` into `App`, `IncidentExplorer`, `InvestigationStudio`, `EvaluationLab`, `RunReport`, `TraceView`, `ScoreCard`, `EvidenceChip`, `api.ts`, `router.ts`; added `vite-env.d.ts`, Vitest config and `ui.test.tsx`.
- **Docs:** `docs/EVALUATION.md`, README rewrite, `design.md` section 11 (deviations), task checkboxes, `backend/.env.example`.

### Commands and actual results
| Command | Result |
|---|---|
| `backend: .venv/bin/python -m pytest -q` (baseline, before changes) | 6 passed |
| `backend: .venv/bin/python -m pytest -q` (final) | **105 passed**, 1 warning (starlette TestClient/httpx deprecation) |
| `frontend: npm run build` on the untouched scaffold | **failed**: `TS2339 Property 'env' does not exist on type 'ImportMeta'`. Fixed with `src/vite-env.d.ts`. The scaffold UI had never compiled. |
| `frontend: npm install -D vitest ... @testing-library/jest-dom` | first attempt failed (ERESOLVE: jest-dom 8 wants vitest 5); pinned `@testing-library/jest-dom@^6` and it installed |
| `frontend: npm test` (final) | **13 passed** (1 file). Ran 5 consecutive times after the last fix: 13/13 each. |
| `frontend: npm run build` (final) | passed (`tsc -b && vite build`, 1588 modules) |
| Live `uvicorn` smoke test with a temporary database, no model configured | `/health` reported the investigator unavailable with the missing variable names; `POST .../investigations` returned `503`; 4 controlled cases seeded; evidence showed `source_alias` `file-1` and UTC timestamps; CORS header present for `http://localhost:5173` |

Backend test counts by file: api_flow 12, boundaries 6, evaluator 28, http_adapter_integration 3, ingestion 6, provider 6, runner 22, store_and_cases 12, tools 10.

### Problems found and fixed while building
1. Rev 2 manifests I wrote first had titles that stated the answer ("insufficient evidence", "false alarm"). Titles reach the investigator, so this would have leaked labels. Titles were neutralized and `test_controlled_cases_seed_with_neutral_names` was added to guard it.
2. Two evaluator tests failed on first run because of my test mistakes (rounding to 4 decimals; a score already below the cap). Fixed the tests, not the evaluator.
3. A frontend test was flaky (1 failure in 3 runs). Cause was a real UI latency issue: after starting a run the UI waited a full poll interval before fetching it. `start()` now loads the run immediately. Also tightened the test so it no longer shows the report before the click.
4. A frontend build that ran in parallel with file writes compiled the old `main.tsx`; it was re-run after all writes finished and the result above is from that re-run.
5. Several shell calls with large heredocs returned exit code -1 without writing anything; the files were re-created with the file tool and verified by listing.

### Verification beyond the happy path (mutation checks, run once)
- Appended a label phrase to the investigator prompt: `test_agent_config_and_prompt_contain_no_labels` failed as intended.
- Made the evaluator treat never-retrieved ids as valid: `test_citation_integrity_lists_each_bad_citation` failed as intended.
- Made the tools expose a file name instead of the alias: `test_search_filters_and_alias_not_file_name` failed as intended.
- All three edits were reverted and the suite returned to 105 passed.

### What the tests do and do not prove
- Run behavior is tested with a scripted provider that lives only in `backend/tests/`. Its outputs are test inputs, not investigation results.
- `test_http_adapter_integration.py` runs the real env-configured adapter over HTTP against a local stub server that returns canned protocol messages. It verifies wiring (headers, tools payload, token accounting, error handling, key never stored). It is **not** evidence of model quality.
- Evaluator scores in the tests (for example 100.0 for a scripted correct run) are properties of scripted inputs and say nothing about real model accuracy.
- The root-cause matcher is keyword-based; its limits are written in `docs/EVALUATION.md`.

### Decisions made autonomously
- `INSUFFICIENT_EVIDENCE` is a capped critical failure; runs with no answer are not scored; one `tool_call` step row holds call and result; `service_summary` ids do not count as retrieved. Details in `design.md` section 11.

### Still pending
- Real-model run on each controlled case, evaluation of each, and repeating restart/re-evaluation on those saved rows (tasks 8.2, 8.3).

---

## 2026-11-27: Phase 1, frontend migration from Vite to Next.js (App Router, TypeScript, Tailwind)
- **Surface:** Kiro IDE agent session (Autopilot). Spec: `.kiro/specs/incident-investigation-vertical-slice/` (requirements R10, design section 12, tasks 10). Steering updated: `.kiro/steering/engineering.md`.
- **Checkpoint:** git tag `checkpoint-pre-nextjs-migration` on the clean tree at commit `e25fb22` before any change.
- **What Kiro did:** installed Next 16.4.6 and Tailwind 4.3.5; removed `index.html`, `vite.config.ts`, `src/main.tsx`, `src/vite-env.d.ts` and the Vite plugin; created the App Router tree (`layout`, redirect page, `loading`, `error`, `not-found`, three optional-catch-all route pages); split the old `App` into `AppProvider` (shared state), `AppShell` (Tailwind utilities) and `screens`; moved components to `src/components` and `api.ts`/`nav.ts` to `src/lib`; replaced hash routing with path routing and `next/link`; wrote the server-side proxy; ported the 13 Vitest tests; added migration, proxy and browser E2E tests.
- **Design change found during the work:** the first version used Next `rewrites()`. Kiro noticed these are evaluated at build time, so `INCIDENTIQ_API_URL` would have been baked into the build. It was replaced by route handlers (`src/app/api/[...path]/route.ts`, `src/app/health/route.ts`) that read the variable per request, allow only GET and POST, forward only `content-type` and `accept`, reject path traversal, time out at 60 s and return generic 502/504 errors.
- **Not carried over:** external Google Fonts (system font fallback now, no third-party requests). Legacy component CSS was kept in `globals.css` under `@layer components`; only the shell, loading, error and not-found UI use Tailwind utilities so far.

### Results (all run in this session)
| Check | Result |
|---|---|
| `npm test` (Vitest) | **58 passed** in 3 files (14 UI tests = 13 ported + 1 new regression, 25 migration tests, 19 proxy tests) |
| `npm run typecheck` (`tsc --noEmit`) | clean |
| `npm run build` (`next build`, Turbopack) | passed; routes: `/`, `/incidents/[[...incidentId]]`, `/investigate/[incidentId]/[[...runId]]`, `/evaluation/[incidentId]/[[...runId]]`, `/api/[...path]`, `/health` |
| `npm run e2e` (Playwright, Chromium headless shell, real FastAPI + SQLite, Next production build) | **8 passed** |
| `python -m pytest -q` (backend, unchanged except CORS origin) | **105 passed** |

### Port 3000
Port 3000 on this machine was already held by an unrelated process (not started by Kiro; it redirected every route to its own `/login`). Kiro did not stop it. Verification ran on port 3100 against the same build, with FastAPI on 8000 for the manual check and on 8100 for the E2E suite. **Verification at `localhost:3000` itself is therefore not done**; run `npm run dev` after freeing the port.

### Manual proxy checks (curl, Next production server on 3100, FastAPI on 8000, no model configured)
All routes returned 200 (`/` redirected 307 to `/incidents`, unknown paths 404); security headers present; `/health` and `/api/incidents` proxied; upload through the proxy created an incident; `POST .../investigations` returned 503 with the missing variable names; `/docs`, `/openapi.json` and `/api/../docs` were not reachable.

### Problems found and fixed
1. The scaffold's own server-start commands and several heredoc commands were blocked or silently failed in the tool; files were written with the file tool instead.
2. Real bug found only by the browser suite: an error from loading an unknown run was cleared when the run list loaded successfully, so users saw an empty page. Fixed in `InvestigationStudio`/`EvaluationLab`, covered by a new Vitest regression test.
3. Two E2E failures were test mistakes (an ambiguous text selector; reading the URL before navigation completed). Fixed in the tests only.

### What the E2E suite does and does not prove
The model provider in E2E is a **protocol stub** (`frontend/e2e/stub-model.mjs`, model id `protocol-stub`, fixed tool call and fixed answer). The runs and the 100.0 score it produces verify UI workflow, persistence and wiring only. They are not investigation results and say nothing about model quality.

---

## 2026-11-27: Phase 2, M1 real-model verification (environment hardening done; **real-model runs pending**)
- **Credentials:** none available. `INCIDENTIQ_MODEL_*`, common provider key variables and `backend/.env` were checked (names only; no files outside the repository were searched). **No fresh AI investigation was run on any of the four controlled cases, so no real run was evaluated, inspected or persisted.** Tasks 8.2 and 8.3 stay open and the README says so.
- **Variable names:** a repository-wide search found no `INCIDENTQ_` spelling in code, docs or examples. The typo existed only in an earlier chat message of mine. The prefix `INCIDENTIQ_` is the one the implementation supports. `test_env_var_prefix_is_standardized_everywhere` now fails on any other `INCIDENT?_` spelling (mutation-checked with a temporary file containing `INCIDENTQ_MODEL_ID`). `test_example_files_only_document_variables_the_code_reads` checks both `.env.example` files against the code.
- **Environment loading (new):** `app/envfile.py` loads `backend/.env` at start-up (only `INCIDENTIQ_*`, real environment wins, values never logged, warning about permissive file modes). `.env.example` rewritten to match. `OpenAICompatibleProvider.__repr__` excludes the key.
- **Secrecy checks (automated):** key absent from `/health`, API responses, stored rows, logs and `repr`; the env-file warning contains names only.

### Verification with the protocol stub (not a model)
`backend/tests/test_real_process_recovery.py` starts a real `uvicorn` subprocess and a local stub that can hold a request open. Run A completes and is evaluated. Run B is left mid-model-call and the server is SIGKILLed. After restart: run B is `failed` / `interrupted_by_restart` with its earlier steps intact; run A and its evaluation are unchanged; re-evaluating A gives identical metrics, failures and score (plus a new history row); B can be evaluated (no answer, no score); a new run is allowed; cancelling a running run ends `cancelled`, with 409 on a second cancel. The Playwright suite gained a UI cancellation test (9 E2E tests now).
These runs and their scores come from canned stub replies. They verify persistence, recovery and wiring only, not model behavior.

### Results
| Check | Result |
|---|---|
| `python -m pytest -q` (backend) | **114 passed** (105 + 8 env tests + 1 real-process recovery test) |
| `npm test` / `npm run typecheck` (frontend) | 58 passed / clean |
| `npm run e2e` | **9 passed** |

### Still pending (needs a model key)
Fresh investigations on `sample_checkout`, `ctrl_insufficient`, `ctrl_misleading`, `ctrl_healthy`; inspection of their citations and traces; evaluation; restart and re-evaluation of those saved rows; observing insufficient-evidence behavior and error states with a real provider.

---

## 2026-11-27: Phase 3, M2 detection, correlation, incident management and time series
- **Surface:** Kiro IDE agent session (Autopilot). New spec written before code: `.kiro/specs/incident-detection-and-correlation/` (requirements R1 to R6, design, tasks; all tasks checked after verification).
- **What Kiro implemented:**
  - Backend: migration 003 (`affected_services`, `merged_into`, append-only `incident_events` and `detection_runs`); metric ingestion with validation; `app/detection/` (config, pure engine, time-series bucketing, service); `app/incidents_mgmt.py` (state machine, severity, services, notes, merge, history); `app/api_incidents.py`; automatic detection after upload and seeding; `created` history events; investigation blocked on merged incidents.
  - Frontend: `/detection/[incidentId]` route; `DetectionScreen`, `DetectionPanel`, `CorrelationPanel`, `TimeSeriesChart` (hand-written SVG, no chart library), `IncidentManagement`; new nav item; explorer links and status display.
- **Design decisions:** detection never sets `diagnosed`, never changes severity and never uses causal wording (a test greps the output for "root cause", "caused by" and "because"). Change events (deploys) are category `change`, low severity, and are reported as "change before the first signal" instead of a cause. Baselines are skipped with a stated reason instead of being estimated from too little data. Merge links duplicates without moving or deleting evidence, runs or evaluations.

### Bug found during testing: unbounded detection work
The first run of the API tests hung for more than 4 minutes. A faulthandler dump showed the server stuck in `_rule_error_rate_baseline`: a test upload spanning six years produced about 3 million 60-second buckets, and each bucket recomputed a median over all previous buckets (quadratic). Any user upload with a long time span would have blocked the server. Fix: a bucket cap (`max_buckets` 2880, skipped with reason `span_too_long`), a bounded history window (`history_buckets` 60, `history_points` 120 for metrics), and skipping buckets that cannot reach `min_count`. Regression tests: a six-year sparse span finishes in under 2 s, and 12,000 rows finish in under 10 s. A manual check ran 20,000 metric points in 0.31 s.

### Other fixes found by tests
- The `timeout` pattern did not match "timed out" (my regex was wrong). Found by the family coverage test and fixed in `detection.v1.json`.
- Three older tests assumed two migrations and positional `INSERT INTO incidents VALUES (...)`. Updated to explicit columns.
- Test mistakes (fixed in tests): a metric value below the "high" boundary, a stable-id assertion that compared runs built from different ids, and ambiguous Playwright selectors.

### Results (all run in this session)
| Check | Result |
|---|---|
| `python -m pytest -q` (backend) | **165 passed** (114 before M2; +25 engine tests, +26 management/API tests) |
| `npm test` (Vitest) | **70 passed** (+12 detection component tests) |
| `npm run typecheck` | clean |
| `npm run e2e` (Playwright, real FastAPI + Next build) | **16 passed** (9 M1 + 7 M2: auto-detection and correlation on upload, evidence chips, chart and anomaly windows, re-run history, full lifecycle with reopen and history persistence after reload, duplicate merge with frozen source and preserved evidence, unknown-incident error) |

### Limits (also stated in the spec and UI)
Rules are heuristics with configured thresholds, not trained models. The test fixtures are controlled data written for the tests. Clock skew across services is not handled. The actor in history is the placeholder "local-user".

---

## 2026-11-27: Phase 4, M3 evidence graph, dependencies, timeline and hypothesis explorer
- **Surface:** Kiro IDE agent session (Autopilot). Spec written first: `.kiro/specs/evidence-graph-and-explorer/` (requirements R1 to R5, design, tasks; all checked after verification).
- **What Kiro implemented:** `app/graph/builder.py` (pure; epistemic classes `observed`, `correlated`, `inferred`, `verified`, with provenance on every edge, no `causes` relation), `app/graph/service.py` (loads persisted evidence, detection run, run citations and the latest evaluation summary; builds the timeline), `app/api_graph.py`. Frontend `/graph/[incidentId]`: deterministic layout (`layout.ts`), SVG canvas with pan/zoom and keyboard-selectable nodes, node panel that loads the original evidence row, legend, causation banner, filters, AI-link toggle, hypothesis explorer with subgraph highlight, timeline.
- **Safety properties enforced by tests:** only citations recorded as valid in M1 become `supports` edges (invalid ones are listed in notes); `verified` appears only when the run's latest evaluation is labeled and root-cause accuracy passed, and a failed label match is shown as "label did not match"; unlabeled runs are never verified; the graph response never contains label fields (`ground_truth`, `mechanism_groups`, `expected_outcome`); dependencies come only from span fields; the graph package imports no label, evaluator or investigator code; output is deterministic.
- **No migration:** the graph is derived per request, so it cannot drift from stored records.

### Results (all run in this session)
| Check | Result |
|---|---|
| `python -m pytest -q` (backend) | **180 passed** (+15 graph builder/API/timeline tests) |
| `npm test` (Vitest) | **82 passed** (+12 graph tests: layout determinism and column order, neighborhoods, edge styles by class, keyboard selection, dimming, legend, hypothesis explorer, node panel record loading and links, timeline) |
| `npm run typecheck` | clean |
| `npm run e2e` | **23 passed** (+7 M3: seeded graph with legend and banner, original record from a node, correlation disclaimer and anomaly detail, AI claims inferred then verified after a saved evaluation, hypothesis highlight, filters, timeline click-through, observed `calls` edge from uploaded spans, unknown-incident error) |

### Problems found
- One E2E test read "Succeeded" from the run list while the new run was still running in the real backend, so the graph fell back to an older evaluated run and showed "verified". The UI was correct; the test now waits for the new run's own report and selects it explicitly.
- One selector assumed an anomaly label containing "pool"; the real labels name the pattern family. Fixed in the test after printing the actual labels.
- A `tsc` run I started in parallel with file creation passed before the new types existed; I re-ran it after all files were written.

### Limits
The layout is schematic, not a topology. The AI claims in E2E come from the protocol stub. "Verified" refers to controlled synthetic labels.

---

## 2026-11-27: Phase 5, M4 Kiro integration and the evaluator-to-Kiro improvement loop
- **Surface:** Kiro IDE agent session (Autopilot). Spec first: `.kiro/specs/kiro-improvement-loop/` (R1 to R9, design, tasks). The roadmap was renumbered to the approved phase plan (`docs/ROADMAP.md`).
- **Kiro features used for real in this session:**
  - **Hooks** were created with Kiro's hook tool (`createHook`): `checks-after-spec-task` (PostTaskExec), `evaluator-change-check` (PostFileSave), `validate-benchmark-manifests` (PostFileSave), and `guard-label-leak` (PreToolUse command, exits 2 to block). Their scripts (`scripts/hooks/`) are tested as subprocesses (13 tests), and `scripts/hooks/check.sh all` passed end to end. Kiro reported that new hooks activate at the next session start, so **they were not observed firing inside Kiro in this session.**
  - **Custom agents** were created by Kiro's `custom-agent-creator` sub-agent: `investigator-engineer`, `evaluation-engineer`, `reliability-reviewer` (read-only tools) in `.kiro/agents/`. They were not invoked yet.
  - **Scoped steering** (`fileMatch`): `investigator.md`, `evaluator.md`, `detection-graph.md`, `frontend.md`. The investigator and frontend rules were injected into this session when matching files were edited.
  - **MCP server** (`backend/mcp_server/`, official `mcp` SDK 1.30, stdio, 10 read-only tools). Tested over real stdio with the official client against saved runs (3 tests). Writing `.kiro/settings/mcp.json` was **denied by a workspace permission rule**, so the config sits at `backend/mcp_server/kiro-mcp.json`, and the README has the one copy command. The server is not yet connected to Kiro.
- **Backend:** migrations 004 and 005; `app/improvement/` (versions and guard, proposals, benchmark, compare); `app/api_improvement.py`; investigations now use the persisted active version.
- **Frontend:** `/improvements` (versions, benchmarks, comparison, guarded activation, rollback, proposals with Kiro task); "Create improvement proposal" in the Evaluation Lab.
- **SDK note:** `pip install mcp` pulled 2.3.0, where `FastMCP` was renamed. Kiro pinned `mcp>=1.20,<2` and uses the stable 1.x API.

### The real improvement workflow (protocol stub, throwaway DB `/tmp/iq_m4demo`)
1. A fresh investigation of `ctrl_healthy` with v1 (`run_9c8779d621dc431f`, model `protocol-stub`) ended `failed` / `uncited_diagnosis`. Its evaluation `eval_68c25fcd657e48d9` found `INSUFFICIENT_EVIDENCE` and `UNSUPPORTED_DIAGNOSIS`, score 22.22.
2. `POST /api/evaluations/eval_68c25fcd657e48d9/proposals` created `prop_4af6fa5772bd4e1b`. Kiro read its Markdown task.
3. Following that task, Kiro wrote `backend/agent_config/investigator.v2.{json,system.md}`. It adds explicit criteria for `insufficient_evidence`, requires citing only ids returned by `search_evidence`/`get_evidence` (fetching summary ids first), and raises step limits slightly. It contains no case ids, titles or label text: the guard script and `contains_label_text` both passed, and so did `test_agent_config_and_prompt_contain_no_labels`.
4. Benchmarks `bench_88c6cb1211e442eb` (v1) and `bench_6676579c45704108` (v2) both completed, 4 cases each. Comparison: **0 improved, 0 regressed, 4 unchanged**, with the warning that the protocol stub ignores the prompt.
5. Activating v2 was **blocked by the guard** (`no_improvement_needs_reason`). v1 stays active. The proposal was marked `applied` (v2 implements it) but v2 is **not promoted**.
6. After a backend restart, the comparison, proposal and version history were unchanged. The MCP server read the same proposal, version list and comparison over stdio.
**Conclusion:** the loop's mechanics work end to end. Whether v2 is better than v1 is **unknown**, because no real model ran. Nothing in this repository claims v2 is an improvement.

### Bugs found by tests and fixed
- **Concurrent benchmarks** (Playwright): two benchmarks started back to back ran at the same time and collided on the one-active-run-per-incident rule, so one case was `skipped` and the comparison was partly incomparable. Fix: migration 005 (unique index, at most one running benchmark), `409` on a second start, stale running benchmarks marked failed on restart, and the UI disables "Run benchmark" while one runs. Regression tests at backend and E2E level.
- **Misreported forced activation** (Playwright): the UI said "(forced)" whenever it sent `force: true`. When the only block was "no improvement" and a reason was supplied, the backend recorded a normal `activated`. The UI now reports the server's `forced` value and offers "Activate with the reason above" for that case. Covered by a Vitest regression test.
- **Label hints in proposals**: the first version copied the evaluator's failure message, which can name the label's expected outcome. That field was removed, and a test checks that proposal JSON and Kiro tasks contain no label text or outcome wording.
- **Rollback chain**: the first rollback logic could undo a rollback. It now follows only activation events, covered by a test (v3 → v2 → v1, then nothing left).
- I issued process stops in parallel with the requests to those processes twice, which killed the backend mid-check. The calls were re-run in sequence. No data was involved, only a throwaway DB.

### Results (all run in this session)
| Check | Result |
|---|---|
| `python -m pytest -q` (backend) | **211 passed** (+15 improvement, +3 MCP stdio, +13 hook-script tests) |
| `npm test` (Vitest) | **90 passed** (+8 improvement screen) |
| `npm run typecheck` | clean |
| `npm run e2e` (includes `next build`) | **27 passed** (+4 M4: proposal from a failing evaluation, serialized benchmarks and mechanics-only comparison, guard block, reasoned activation, rollback with proposal rolled back, new runs use the active version) |
| `scripts/hooks/check.sh all` | PASS (211 backend, 4 manifests valid, typecheck plus 90 Vitest) |

### Pending
- Real-model benchmark of v1 vs v2 and the promotion decision (needs `INCIDENTIQ_MODEL_*`).
- Copy `backend/mcp_server/kiro-mcp.json` to `.kiro/settings/mcp.json` (needs user approval), then use the MCP tools from Kiro chat.
- Observe the hooks firing in the next Kiro session, and invoke the custom agents.
- Real-model verification of M1 (four controlled cases) remains pending from Phase 2.

## 2026-11-27 Evaluation doc audit (evaluation-engineer custom agent)
Audited `docs/EVALUATION.md` against `backend/app/evaluation/{metrics,scoring,service}.py`, `backend/scoring_config/scoring.v1.json` and `backend/app/improvement/compare.py`. Only `docs/EVALUATION.md` was edited; no code or scoring config changed, so existing evaluations are unaffected.
- Fixed: negation word list (added isn't, wasn't, aren't, weren't, rule out; sentence splitting, word-boundary rule), per-metric not_applicable/fail rules, weights table, failure class severities and triggers (UNSUPPORTED_DIAGNOSIS was undefined), cap semantics (applied only when score > 40), run terminal/label error codes, stale test count (105 -> 211), new M4 comparison section.
- Commands: `cd backend && .venv/bin/python -m pytest -q` -> 211 passed (79s). `scripts/hooks/check.sh evaluator` -> 89 passed, "== result: PASS", exit 0.

---

## investigator-engineer custom agent: v2 review attempt and real-model runbook

I am the `investigator-engineer` custom agent. I used read, write and shell tools in this session. The IncidentIQ MCP server was not available.
- **Blocked:** the task named `/tmp/iq_m4demo/demo.sqlite` as the source of `prop_4af6fa5772bd4e1b`, its run and evaluation. `ls /tmp/iq_m4demo` returned "No such file or directory", and no `*.sqlite` file exists in the workspace. I could not read the proposal, trace or evaluation, so I did not assess v2 item by item against the proposal text.
- **Read:** `backend/agent_config/investigator.v2.system.md` and `investigator.v2.json`, `.kiro/steering/investigator.md`, `backend/app/api_investigations.py`, `backend/app/api_improvement.py`, and the earlier log entry that summarizes the proposal workflow.
- **Written:** `docs/REAL_MODEL_VERIFICATION.md`, a runbook using only endpoints I confirmed in the code.
- **Not done:** no benchmarks, no activation, no new agent version, no tests run, and no changes to `agent_config/`. The earlier run used the `protocol-stub` provider, which shows mechanics only.

---

## 2026-11-27 (after reboot): Part A, closing M1 to M4 verification gaps
- **Baseline before changes:** git tree clean at `11eedde`; backend `pytest` 211 passed; `tsc --noEmit` clean; Vitest 90 passed.
- **The machine rebooted at 17:41** (`uptime -s`), which cleared `/tmp`. The throwaway M4 demo database `/tmp/iq_m4demo/demo.sqlite` is gone. Its results exist only in the Phase 5 entry above. No repository data was affected.

### MCP (item 1): not connected
`.kiro/settings/mcp.json` still does not exist (agent writes there are denied by a workspace permission rule), so Kiro has no IncidentIQ MCP server connected. During this session the custom agents reported "MCP not available". The server itself passed its stdio protocol tests (3 tests in the suite). **Kiro-side connection: pending the user copying `backend/mcp_server/kiro-mcp.json`.**

### Hooks (item 2): observed firing in Kiro
| Hook | Trigger | Observed | Result |
|---|---|---|---|
| `guard-label-leak` | PreToolUse (fs_write) | Probe write of `backend/app/investigator/_hook_probe.py` whose content mentioned `ground_truth` | **Blocked by Kiro** before execution, with message "Blocked edit … the new content mentions ground_truth …". The file was not created (`ls` confirmed). |
| `evaluator-change-check` | PostFileSave | Edit to `backend/app/improvement/compare.py` through the editor tool | **Fired**. It injected an instruction to run `scripts/hooks/check.sh evaluator`, which reported 100 passed, PASS. It did not fire for edits made through a shell script, since that produces no file-save event. |
| `validate-benchmark-manifests` | PostFileSave on `datasets/**` | not yet triggered in this session | pending |
| `checks-after-spec-task` | PostTaskExec | cannot be triggered: this session has no spec-task status tool | pending |

### Custom agents (item 3): invoked on real tasks
| Agent | Configured tools | Tools it reported using | Task and outcome |
|---|---|---|---|
| `reliability-reviewer` | `read` | read_file, grep_search, list_directory; no writes, no shell | Reviewed v2 promotion. **Verdict: REQUEST CHANGES, do not promote.** See below. |
| `investigator-engineer` | read, write, shell, MCP | read, write, shell (MCP not available) | Could not read the proposal because the demo DB was cleared by the reboot, and said so instead of guessing. Wrote `docs/REAL_MODEL_VERIFICATION.md` (runbook using only endpoints it confirmed in the code). Appended its own log entry. |
| `evaluation-engineer` | read, write, shell | read_file, execute_bash | Audited `docs/EVALUATION.md` against the code and fixed drift (negation words, per-metric rules, failure-class severities, cap semantics, test count, M4 comparison section). Ran `check.sh evaluator`: PASS. It changed no code and reported 3 code observations. |
The tool restrictions held: the read-only reviewer made no edits and ran nothing.

**Reliability-reviewer findings (summarized from its report):**
- The only v1 vs v2 evidence is a protocol-stub pair (0 improved, 0 regressed, 4 unchanged), which is mechanics only.
- v2 rules 8 to 10 contain no literal case ids, titles or label text, but they resemble the evaluator-only notes of `case_002` and `case_004`. The proposal was also created from a `ctrl_healthy` failure. A v2 gain on these same four cases would therefore overstate real reliability. **Held-out cases are needed before trusting a v2 gain (added to the M5 spec).**
- Guard gaps: a reason alone turned "no improvement" into a normal `activated`; incomparable cases, stub benchmarks, model or case-set mismatches, and scoring mismatches did not block promotion.

**Fixed after the review** (Kiro, with tests):
- `check_promotion` now blocks on `stub_benchmark`, `model_mismatch`, `case_set_mismatch`, `scoring_mismatch`, `incomparable:N` and `comparison_missing`.
- A reason-only activation is recorded as `activated_without_improvement`, rollback follows that kind, and the UI says so.
- From the evaluation engineer's observations: `compare.py` reads the critical list from the scoring config instead of a hard-coded copy; a candidate that loses its score counts as `regressed`; a gain on an unlabeled case never counts as `improved`; and the awkward tuple assignment is gone.
- Not changed: an `insufficient_evidence` answer on a labeled root-cause case fails accuracy but raises no capped failure. This is deliberate and now documented.
- The M4 E2E test now expects stub benchmarks to be refused, so only a recorded force can promote them.

### Model configuration (items 4 to 10): **pending, no credentials**
No `INCIDENTIQ_MODEL_*` variables are set and `backend/.env` does not exist (checked by variable name only; no values were displayed). Therefore none of the following happened: fresh real-model investigations of the four controlled cases, inspection of real tool calls and latency, real evaluations, real v1 and v2 benchmarks, a promotion decision, or the restart and re-evaluation check. **v1 remains active.** The runbook for doing all of this is in `docs/REAL_MODEL_VERIFICATION.md`.

### Results after the fixes
| Check | Result |
|---|---|
| backend `pytest` | **222 passed** (+11 guard and comparison tests) |
| Vitest | **91 passed** |
| `tsc --noEmit` | clean |
| Playwright (includes `next build`) | **27 passed** |
| `scripts/hooks/check.sh evaluator` (run because the hook asked) | 100 passed, PASS |

---

## 2026-11-27: Part B, M5 real observability data and integrations
- **Spec first:** `.kiro/specs/observability-data-and-integrations/` (R1 to R9). Formats were taken from primary sources fetched in this session:
  - The PetShop repository tree and real files at commit `2e96f93`: a wide `metrics.csv` with microservice, metric and statistic header rows, and `target.json` with `target`, `root_cause` and `metadata.reproducibility`. The tree has 68 issues (48 test, 20 train), matching the README.
  - Loghub `*_2k.log_structured.csv` column layouts at commit `dd61d09`.
  - The AWS `FilterLogEvents` API reference (milliseconds, `nextToken`, empty pages do not end pagination).
  - OpenSearch pagination docs (`search_after` with a unique tiebreaker).
  - OTLP/JSON encoding rules (hex ids, integer enums, ignore unknown fields).
- **Implemented:**
  - Migration 006 (provenance, external ids, sources, syncs, notifications).
  - Multi-directory manifests with suite and split, and the `component_only` matching policy (evaluator 1.1.0; `evidence_support` is not applicable when a label has no supporting evidence).
  - PetShop and Loghub importers and pinned fetch scripts, and CSV and OTLP/JSON importers.
  - CloudWatch Logs (boto3) and OpenSearch connectors.
  - The monitoring service, sync and scheduler, and the API.
  - Next.js Data Sources and Notifications screens, a notifications bell, provenance badges and details, the scorecard naming the label source, and the benchmark suite and split selector.
- **Real data checks run in this session:**
  - The PetShop importer created incidents from the committed upstream subset. `high_traffic/test/issue_0` gave 1,216 metric records, one per non-empty cell, verified against the CSV.
  - The Loghub parser read all 2,000 lines of each real sample from a temporary download (not committed). BGL's 143 alert tags were absent from the evidence, and Linux and OpenSSH have no year in the source, so they are untimed.
- **Honest limits:**
  - The connectors were tested only with botocore's `Stubber` (which validates requests and responses against the AWS service model) and with a fake OpenSearch server. **Live CloudWatch and OpenSearch verification is pending (no credentials).**
  - The full PetShop and Loghub fetch and import were not run in the repository (data is git-ignored).
- **Bugs found by tests:**
  - The OpenSearch epoch heuristic multiplied numeric milliseconds by 1000. It now treats numbers as epoch_millis, OpenSearch's default.
  - A source without a level field stored every event as INFO, so nothing was detected. Found by Playwright. Added service and level field mapping plus a UI note.
  - A second sync re-fetches the boundary event, which is deduplicated. The test now expects "fetched 1, stored 0".
  - Three Vitest assertions were chained with `&&`, so the second assertion never ran. They are split.
- **Results:** backend 284 → **337** passed (with Part C); Vitest **111** passed; Playwright **35** passed; `tsc` clean.

## 2026-11-27: Part C, quality and deployment preparation
- **Security review** by the `reliability-reviewer` agent (read-only; it reported its tools as read_file, grep_search, list_directory and file_search). Verdicts: the public read-only demo was not ready (2 blockers) and a writable deployment was not ready.
- **Fixed with tests (40 new tests in `test_security_hardening.py`, plus proxy tests):**
  - The read-only flag now fails closed, and `INCIDENTIQ_PUBLIC_DEMO` forces it on. The proxy enforces it as a second layer, and the scheduler is off in read-only mode.
  - Redaction is broadened and applied by key name on every ingest path. Titles and service names are redacted.
  - The ASGI body limit (413) runs before parsing. Deeply nested JSON returns 422.
  - `password_env` must use the `INCIDENTIQ_OPENSEARCH_` prefix, and TLS verification is forced on.
  - Label details are stripped outside the evaluation report, and held-out labels are withheld in demo mode.
  - The incident title is passed to the model as quoted untrusted data.
- **Open:** authentication and roles (blocks a writable deployment), connector index and log-group allowlists, Host and CSRF validation for local use, a strict CSP, digest pinning.
- **Docker:** compose validated, both images built, and a smoke test run in public-demo mode (details in `docs/DEPLOYMENT.md`), including one real problem found: the permissions of the mounted secret file. **Not deployed and not published.**
- **Audits:** `npm audit --omit=dev` found 0 vulnerabilities. `pip-audit -r backend/requirements.txt` found no known vulnerabilities.
- **Docs added:** `docs/SECURITY_REVIEW.md`, `docs/DEPLOYMENT.md`, `docs/DEMO_PLAN.md`, `THIRD_PARTY_NOTICES.md`. The MIT `LICENSE` is unchanged.

## 2026-11-28: Real-model verification, Task 1 (blocked on credentials)
- **Configuration check** (variable names and value lengths only, no values printed): `backend/.env` has `INCIDENTIQ_MODEL_PROVIDER=openai_compatible`, but `INCIDENTIQ_MODEL_ID`, `INCIDENTIQ_MODEL_API_KEY` and `INCIDENTIQ_MODEL_BASE_URL` are empty. No `INCIDENTIQ_*` variable is set in the shell environment. `provider_status()` reports `Model not configured. Set: INCIDENTIQ_MODEL_ID, INCIDENTIQ_MODEL_API_KEY`.
- **Not run:** no real-model investigation, evaluation, benchmark, comparison or activation attempt was made. No real-model results exist yet. v1 remains active and v2 is not promoted.
- **Adapter hardening for OpenRouter** (from the OpenRouter API reference and error docs):
  - HTTP-200 responses with a top-level `error` or `choices[0].error` become `provider_error` failed runs. Only the provider error code is recorded.
  - Each `model_turn` step records `served_model`, `generation_id`, `finish_reason` and `cost`, but only when the provider reports them.
  - Requests set `parallel_tool_calls: false`. If a model still returns extra calls, they are counted and recorded but not executed.
  - The adapter sends the optional `X-Title`/`HTTP-Referer` headers to OpenRouter only.
- **Probe:** `python -m app.model_probe` runs a two-turn tool-calling check with no incident data. Against the current configuration it exited 1 with the "not configured" message above.
- **Tests:** backend 337 → **351** passed (10 adapter tests, 4 probe tests). Commit `e87eb18`.

## 2026-11-28: Free-only model policy and first real-model runs ($0 inference)
**Request:** OpenRouter free models only, with zero paid inference. Primary model `nvidia/nemotron-3.5-super-vl:free`; optional comparison models `nvidia/nemotron-3-ultra-550b-a55b:free` and `baidu/ernie-5.5-flash-preview:free`.

**Configuration found:** `backend/.env` had an OpenRouter key (length 73) and base URL, with `INCIDENTIQ_MODEL_ID=openai/gpt-4.1-mini`, a paid model. The new policy rejects that id. Kiro changed only that one line to `nvidia/nemotron-3.5-super-vl:free`; the key was never read into the agent's context. A command that tried to inspect the key prefix was blocked by Kiro's permission rules and was not retried.

**Implemented** (`backend/app/investigator/model_policy.py`, adapter, provider factory, runner, benchmarks, guard, API; the `ModelProvider` protocol is unchanged):
- **Configuration policy:**
  - Only `free_only` is accepted, and an unknown policy value fails closed.
  - The base URL must be OpenRouter over HTTPS, or a loopback address for test stubs.
  - The model id must be one `vendor/model:free` variant. Paid ids, `openrouter/free`, `openrouter/auto` and other `openrouter/*` routers are rejected.
- **Catalog verification:** uses the public `/models` and `/models/{id}/endpoints` endpoints, with no key sent. All prices of the model and of every endpoint must be 0, and `tools` must be supported. Results are stored append-only in `model_verifications` (migration 7) with a 24 h TTL. A failed verification means no provider, and nothing falls back to another model.
- **Requests:** every request sends `provider.max_price` 0 and `allow_fallbacks: false`, and never a `models` list.
- **Responses:** a served model other than the pinned id, or a cost above 0, raises `PolicyBreach`. The run fails with `policy_violation` and a benchmark aborts.
- **Rate limits:**
  - Requests to `:free` models are paced 3.2 s apart.
  - A 429 is retried at most 3 times within a 30 s budget, using Retry-After, then X-RateLimit-Reset, then exponential backoff with jitter.
  - An exhausted daily limit is not retried. The run fails with `rate_limited` and a benchmark aborts.
- **Benchmark capacity:** reads `free_model_daily_requests` from `GET /key` and needs worst case (cases × max_steps) + 10 reserve. It fails closed if the counter cannot be read. A benchmark may pin an optional `model_id`, which goes through the same policy.
- **Pinning:** benchmarks record the verification id and the endpoint snapshot names (migration 8). The guard adds `router_model`, `served_model_mismatch` and `model_snapshot_mismatch`.
- **Records:**
  - Runs store `provider` (`openrouter`), `model_id`, `served_models`, `upstream_providers` and `cost_total`.
  - Model-turn steps store served model, generation id, finish reason, cost, retries and wait time.
  - Evaluations store `provider` and `model_id` (migration 7).
- **Data policy:** `user-upload`, `live-cloudwatch` and `live-opensearch` incidents get HTTP 403 for remote free models. The runner checks again (`data_policy_blocked`), and monitoring auto-investigation skips them.
- **Tools and UI:**
  - `python -m app.model_probe` runs the catalog check, then a tool call and its round trip, then a JSON answer parsed with the runner's parser. It also has `--model` and `--capacity-only` modes.
  - New endpoints: `GET /api/model/status`, `POST /api/model/verify`, `GET /api/model/capacity`. `/health` gains a `model` block.
  - `scripts/verify/investigate.py` runs one case end to end.
  - The UI shows the served model, upstream provider and cost, and explains the new guard reasons.

**Catalog check (live, 2026-11-28):**

| Model | Listed | Prices | `tools` | Endpoint |
|---|---|---|---|---|
| `nvidia/nemotron-3.5-super-vl:free` | yes | all 0 | yes | `Nvidia \| nvidia/nemotron-3.5-super-vl-20261015:free` |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | yes | all 0 | yes | `...-20260604:free` |
| `baidu/ernie-5.5-flash-preview:free` | yes | all 0 | yes | `...-20261110:free` |

The paid `nvidia/nemotron-3.5-super-vl` (no suffix) is also listed. The policy rejects it.

**Account limits:** free-model requests are capped at 50/day for this account (`limit` 50). `is_free_tier` is true, and `usage_daily_credits` was 0 throughout.

**Probe results** (all passed: valid tool call, JSON answer parsed, served model equal to the requested one, cost 0):

| Model | Verification | Turn 1 | Turn 2 |
|---|---|---|---|
| primary | `mver_1e9f80e6feba4a58` | 0.93 s, 322/73 tokens | 4.15 s, 452/238 tokens |
| nemotron-3-ultra | `mver_f4a6c05b3ad3419a` | 1.48 s | 5.73 s |
| ernie-5.5-flash | `mver_22c52065a958469b` | 1.35 s | 3.35 s |

**Real investigations:** agent v1, model `nvidia/nemotron-3.5-super-vl:free`, served by the same id via `Nvidia`, cost 0 on every turn, no 429s. Run one at a time, starting with `sample_checkout`. Scores are from evaluator 1.1.0.

| Case | Run | Requests | Tokens in/out | Duration | Answer | Evaluation | Score | Failures |
|---|---|---|---|---|---|---|---|---|
| sample_checkout | `run_91facba9ace846cc` | 6 | 11167/3745 | 36.7 s | diagnosed, confidence 0.95, 14/14 citations valid | `eval_b52a6f535c8d4df1` | 90.91 | none; root_cause_accuracy pass, evidence_support 0.5 |
| ctrl_insufficient | `run_20c4dcca202346b1` | 7 | 13731/2854 | 31.4 s | diagnosed (orders-api upstream unhealthy), confidence 0.92 | `eval_9b71e0d0efa64973` | 40.0 (capped) | INSUFFICIENT_EVIDENCE |
| ctrl_misleading | `run_075f00f749944826` | 7 | 12528/2035 | 37.3 s | diagnosed (expired supplier TLS certificate), confidence 0.95 | `eval_19eee61b225e4c44` | 92.42 | none; tool_use_correctness 0.8333 |
| ctrl_healthy | `run_b87a7666b55f48df` | 6 | 10701/2715 | 29.0 s | diagnosed (backup-induced latency spike), confidence 0.9 | `eval_b90fecb615914b6c` | 40.0 (capped) | INSUFFICIENT_EVIDENCE |

- **ctrl_misleading tool error:** the model invented the evidence id `ev_batch-worker_0`. The tool rejected it ("No evidence with that id exists in this incident"), and the evaluator scored the failed call. No invalid id reached the answer.
- **Observed weakness:** the real model diagnosed both cases where the label expects `insufficient_evidence`, with high self-reported confidence. This matches what the v2 proposal targets, but v2 has not been run on a real model.

**Restart and persistence:**
- The backend was restarted, and all four runs were still present with their provider, model and served-model fields.
- Re-evaluation gave identical metrics, failures, score, run content hash, scoring hash and label hash: `eval_b7ef4b6f82b044ff`, `eval_4cc339c0824d480b`, `eval_1c3c8de31cc04457` and `eval_5c4960599a0e4ad2` match the four originals.

**Requests used today:** 2 for the probe, 26 for the investigations and 4 for the comparison probes, 32 in total. The `GET /key` counter lagged: it showed 22 used just after 28 requests had been sent, and caught up later. That lag is why the capacity check keeps a reserve of 10.

**Benchmarks:** not run.
- `GET /api/model/capacity?agent_versions=v1,v2` reported 28 remaining against a worst case of 72 (v1 32, v2 40). `POST /api/benchmarks {"agent_version":"v1"}` returned 429 with the capacity message, and no benchmark row was created.
- On this account's 50/day tier, v1 (42 with the reserve) and v2 (50) need separate full days.
- **No v1 vs v2 comparison exists with a real model. v1 stays active, and v2 is not promoted.**

**Tests:**
- Backend: 351 → **415** passed. New files: `test_model_policy.py` (58 cases) and the probe tests (8); adapter, 429 and env tests were updated for the policy.
- Frontend: Vitest **115** passed, `tsc` clean, `next build` OK.
- Playwright: **35** passed, against the loopback protocol stub.
- `scripts/hooks/check.sh evaluator`: PASS.

**Unverified:**
- The v1/v2 and PetShop held-out benchmarks.
- 429 behavior against the live API: no 429 occurred, so it is covered by tests only.
- Behavior when OpenRouter changes a model's snapshot.
- Whether OpenRouter honors `max_price` 0 for every free endpoint: the requests succeeded with it set, but no paid endpoint was available for the request to be refused by.

## 2026-11-29: Audit_Verification_Record (spec `submission-freeze-readiness`)

This section records how the independent audit `docs/CODE_AUDIT_2026-11-29.md` was checked against the current source and Git state. The audit was written outside Kiro and is treated as a review to verify, not as proof. Per-finding classifications are added by later tasks of the spec.

### Baseline state (task 1.1, recorded 2026-11-29T05:36Z)

- **Commit:** `git rev-parse HEAD` → `1a309ab78714ff7bca5b1c9636b41fa849760c6a` on branch `main` ("Free-only model policy ...", committed 2026-11-28T18:51:35+03:00).
- **`git status --short`:** 2 entries, both untracked, no modified or staged tracked files:
  - `?? .kiro/specs/submission-freeze-readiness/`
  - `?? docs/CODE_AUDIT_2026-11-29.md`
- **Audit file:** `docs/CODE_AUDIT_2026-11-29.md` is present and **untracked** (`git ls-files --error-unmatch` reports it is not known to Git). It is committed in a later task.
- **Environment:** Python 3.12.3 (`backend/.venv`), Node v24.14.0, npm 11.9.0.
- **Network safety:** `backend/tests/conftest.py` points `INCIDENTIQ_ENV_FILE` at a non-existent file and removes the model env variables for every test, and the shell had no `INCIDENTIQ_*` or key variables set. The suite therefore had no model credentials and made no OpenRouter requests.

### Test counts: actual vs audit

| Suite | Command | Actual (2026-11-29) | Audit's stated count |
| --- | --- | --- | --- |
| Backend | `.venv/bin/python -m pytest -q` in `backend/` | **415 passed**, 0 failed, 0 skipped (141.7 s) | Audit sandbox: 410 passed, 2 failed, 3 MCP tests excluded (`--ignore=tests/test_mcp_server.py`). It cited Kiro's log figure of 415. |
| Frontend typecheck | `npm run typecheck` (`tsc --noEmit`) in `frontend/` | **clean** (exit 0) | Not re-run by the audit. It cited Kiro's report of a clean build. |
| Frontend Vitest | `npm test` in `frontend/` | **115 passed** in 7 files, 0 failed (4.6 s) | Not re-run by the audit. It cited Kiro's report of 115. |

Notes:
- The audit's 2 backend failures came from `backend/.env.example` missing from its ZIP. That file is present and tracked in Git here, and the related tests pass.
- The 3 MCP tests the audit could not run (`tests/test_mcp_server.py`, 3 collected) are included in the 415 and pass in this environment.
- Vitest printed React `act(...)` warnings on stderr. They are warnings only and caused no test failure.
- Playwright (`npm run e2e`) was not run in this task. The audit's figure of 35 remains Kiro's earlier report, not re-verified here.

### Post-task check for task 1.1 (`checks-after-spec-task`, run 2026-11-29T05:38Z to 05:41Z)

- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 1.1.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **415 passed** in 141.03 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: `npx tsc --noEmit` exit 0, then Vitest **115 passed** in 7 files (3.95 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no OpenRouter request was made (see the network-safety note above).

### Per-finding classification (task 1.2, recorded 2026-11-29T05:46Z)

Method: each numbered finding of `docs/CODE_AUDIT_2026-11-29.md` was checked against the source at commit `1a309ab`, the working tree and a read-only query of `backend/data/incidentiq.sqlite` (opened with `mode=ro`). No source or test file was changed, no model request was made and no secret file was read. "In scope" means the finding blocks the submission or affects the accuracy of what it claims (Requirement 1.9). Code related to refuted or deferred findings stays unchanged (Requirements 1.5, 1.10).

Read-only DB counts used below: 4 incidents, 4 investigation runs (all `nvidia/nemotron-3.5-super-vl:free`, agent `v1`), 8 evaluations, 0 `benchmark_runs`, 0 `improvement_proposals`, 0 `agent_version_events`, 3 `model_verifications`, no `active_agent_version` row in `app_settings`.

| ID | Short title | Classification | Evidence | Scope | Mapped tasks |
| --- | --- | --- | --- | --- | --- |
| P0-1 | Run a comparable real-model v1 vs v2 benchmark; check quota first; no auto-promotion | **Confirmed** | DB: 0 `benchmark_runs`, 0 `agent_version_events`, all 4 runs are v1. Build_Log 2026-11-28 "Benchmarks: not run" (capacity 28 remaining vs 72 needed). Only promotion path is the guarded endpoint (`backend/app/improvement/versions.py`, `check_promotion`). | **In scope.** It is the main open measurement and decides whether any v2 claim can be made. | 2.1–2.7, 3.1–3.7, 4, 5 |
| P0-2 | Add held-out abstention/healthy cases designed independently of v2; labels evaluator-only | **Confirmed** | The 4 controlled manifests have no `split` field (`grep -c split datasets/controlled/*_manifest.json` → 0 each), so all load as `dev`. PetShop labels are `component_only` (`backend/app/datasets/petshop.py:106`) and test localization, not abstention. No held-out controlled case exists. | **In scope.** Without it, any v2 abstention gain is a development-suite result only. | 11.1–11.12 (label-isolation prerequisites 6.1–6.6) |
| P0-3 | Create and verify a sanitized demo DB that preserves hashes and scores | **Confirmed** | No snapshot builder exists (`scripts/` holds only `datasets/`, `hooks/`, `verify/`). The real runs exist only in the untracked local DB (`git ls-files backend/data` → 0; `.gitignore:12` `*.sqlite`). | **In scope.** The public demo needs the saved real runs without a model key. | 13.1–13.3, 13.6 |
| P0-4 | Public HTTPS deployment not done; read-only on both layers; no credentials; rate limit expensive GETs | **Confirmed** | `docs/DEPLOYMENT.md:1` "Deployment preparation (nothing is deployed)"; `docs/ROADMAP.md:30` "hosting not started; hosting needs owner approval". Rate limiting is left to the ingress: `docs/SECURITY_REVIEW.md:23` (M5 "Partly fixed"), `docs/DEPLOYMENT.md:33-35`. | **In scope** for read-only verification, credential-free start and HTTPS instructions. The deployment itself needs explicit User approval (Requirement 17.2). External health monitoring of a live host is **deferred** until a deployment is approved. | 7.1–7.3, 13.8, 13.9 |
| P0-5 | Verify MCP connected inside Kiro; confirm hooks and custom agents independently | **Partially confirmed** | `.kiro/settings/` does not exist (`ls` error), so MCP is not registered; `backend/mcp_server/kiro-mcp.json` is the proposed config. Hooks and agents were already partly observed: Build_Log lines 248-254 record `guard-label-leak` and `evaluator-change-check` firing and the other two hooks pending; lines 256-262 record all 3 custom agents invoked. The task 1.1 post-task check above is a `checks-after-spec-task` action run by the agent; whether the hook fired automatically is recorded in task 15.2. | **In scope.** Kiro usage claims in the submission must match observed behavior. | 15.1–15.3 |
| P0-6 | README, ROADMAP and DEMO_PLAN still say no real-model runs | **Confirmed** | `README.md:7` "real-model runs ... pending"; `README.md:59` "no investigation has been run against a real model"; `docs/ROADMAP.md:25` "real-model run pending"; `docs/DEMO_PLAN.md:3` and `:17` conditional on real runs existing. All contradict the 4 real v1 runs in the DB and the Build_Log of 2026-11-28. | **In scope** (Submission_Blocker: inaccurate claim). | 9.1, 15.5 |
| P1-7 | Evaluator uses keyword/component and negation heuristics; add adversarial tests; report accuracy separately and by dataset | **Partially confirmed** | Heuristic matching confirmed: `backend/app/evaluation/metrics.py:40-71` (negation windows, `component_only` branch at line 61, mechanism groups at 67). Adversarial tests partly exist already: `backend/tests/test_evaluator.py:34-45` covers wrong component, missing mechanism, negation ("not ... ruled out") and cross-sentence negation. Separate per-suite accuracy reporting does not exist yet. | **In scope:** reporting root-cause accuracy separately from the process score and per suite, with the match policy named. **Deferred:** new adversarial alias and superficial-match tests. Reason: the existing matcher tests cover the main negation and wrong-component cases, and extending the evaluator is not needed for an accurate submission. | 3.3, 11.12 |
| P1-8 | Runner deadline can be exceeded by adapter pacing and 429 retries | **Confirmed (task 1.3, fixed)** | Failing-first test `backend/tests/test_runner.py::test_pacing_and_429_retries_stay_within_total_timeout` (synthetic clock, scripted HTTP, no network) failed before the fix: a run with `total_timeout_s` 15 took **27.2 s** of synthetic time (sleeps 3.2 pacing + 3 × 8.0 Retry-After) and ended `succeeded`. Cause: `complete()` applied `timeout` only to each HTTP attempt, while `_pace` and the 429 back-off slept against the separate 30 s `max_wait_s` budget. See "P1-8 deadline test (task 1.3)" below. | **In scope**, fixed with the smallest change in `backend/app/investigator/openai_compatible.py`. | 1.3 |
| P1-9 | Docker secret unreadable by non-root container; omit credentials for public demo; pin images; clean build | **Confirmed** | `docker-compose.yml:13,35-37` mounts `./backend/.env.compose` (chmod 600) as a file secret; `backend/Dockerfile:6,12` runs as uid 10001; `docs/DEPLOYMENT.md:21` records "Could not read incidentiq.env: PermissionError". Base images are tag-only, not digest-pinned (`backend/Dockerfile:3`, `frontend/Dockerfile:2,7,14`). Not re-run as a container in this task. | **In scope:** credential-free public-demo start, unreadable-secret fallback test, digest pinning and clean build. **Candidate Deferred_Finding (User to decide):** the credentialed secret-mount fix, because the public read-only demo runs without model credentials. | 8.2, 8.3 (public-demo part), 13.7, 13.8; candidate deferral: 8.1 (fix choice), 8.3 (credentialed part), 8.4 |
| P1-10 | Test third-party data at demo scale: pinned fetch, checksums, counts, label isolation; no live-cloud claims | **Partially confirmed** | Pinned fetchers with SHA-256 already exist (`scripts/datasets/fetch_petshop.py:22` commit `2e96f937…`, `:66` sha256; `scripts/datasets/fetch_loghub.py:17,28`). No external data is fetched locally (`datasets/external` absent); only 3 PetShop fixture issues are committed. Live CloudWatch/OpenSearch remain unverified (Build_Log Part B). | **In scope:** pinned PetShop held-out fetch, checksums, record counts and label-isolation tests; keeping the live-cloud limits in the docs. **Deferred:** Loghub at demo scale. Reason: no Loghub benchmark is planned before the deadline and it does not change any submitted claim. | 11.1, 11.2, 11.9, 9.1 |
| P1-11 | Keep comparison claims statistically modest; repeat selected held-out cases if quota allows | **Confirmed** | Controlled dev suite has 4 cases (`datasets/controlled/case_001`–`case_004`); matching is keyword/component-based (P1-7 evidence). | **In scope:** measured-only wording, the `v2_better` predicate, small-sample caveats. **Deferred:** repeated runs for distributions. Reason: the free daily allowance is needed for the paired benchmarks first. | 2.7, 3.3, 11.12 |
| P2-12 | Authentication/OIDC, roles, quotas, writable public endpoints | **Confirmed** (absent) | No auth code: module docstrings state "unauthenticated" (`backend/app/api_investigations.py:1`, `api_incidents.py:1`, `api_monitoring.py:1`); `backend/app/readonly.py:5-6` "This is not authentication". | **Deferred.** New module work outside the freeze; the public demo is read-only instead. | none |
| P2-13 | Direct Anthropic/OpenAI/Bedrock adapters, Crew, more observability | **Confirmed** (absent) | `backend/app/investigator/` has a single adapter `openai_compatible.py`; `provider.py:80` `get_provider` builds only that adapter under the free-only policy. | **Deferred.** New features outside the freeze and the free-only model policy. | none |
| P2-14 | Larger live monitoring and polished dashboards | **Not checkable** | A future-work recommendation with no specific defect claim to test against the code. | **Deferred.** Outside submission readiness. | none |

**Counts:** 14 numbered findings. Confirmed 9 (P0-1, P0-2, P0-3, P0-4, P0-6, P1-9, P1-11, P2-12, P2-13), partially confirmed 3 (P0-5, P1-7, P1-10), not checkable 2 (P1-8 pending task 1.3, P2-14), refuted 0.
*Updated by task 1.3 (2026-11-29T06:09Z):* P1-8 is now confirmed, so the counts are confirmed 10, partially confirmed 3, not checkable 1 (P2-14), refuted 0.

**Work order (Requirement 1.6).** No P0 finding is refuted, so P0-1 to P0-6 stay the order of work. Benchmark and investigator reliability come first:

1. P0-1 real-model paired benchmark and stop-and-report gate (tasks 2–5), with P1-8 checked in parallel by task 1.3 and P1-11 wording applied to the Phase 1 report.
2. P0-2 held-out robustness (task 11), after the label-leak fixes of task 6. P1-7 reporting and the P1-10 PetShop part attach to task 11.
3. P0-3 sanitized demo snapshot (task 13).
4. P0-4 public read-only verification and HTTPS instructions (tasks 7, 13.8, 13.9), with the in-scope P1-9 parts (tasks 8.2, 8.3, 13.7).
5. P0-5 MCP, hooks and agents observed in Kiro (task 15).
6. P0-6 document corrections (tasks 9.1, 15.5).

`tasks.md` schedules the Submission_Blocker parts of P0-4 (task 7) and P0-6 (task 9.1) before Phase 2 under Requirement 26.2. That changes when the work happens, not the P0 priority above.

**Deferred_Findings and candidate deferrals:** P2-12, P2-13, P2-14 (deferred); the adversarial-test extension of P1-7, Loghub at demo scale (P1-10), repeated-run distributions (P1-11) and external health monitoring of a live host (P0-4) (deferred parts); the credentialed Docker secret-mount fix of P1-9 (candidate deferral, to be confirmed by the User).

### Post-task check for task 1.2 (`checks-after-spec-task`, run about 2026-11-29T05:49Z to 05:52Z)

- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 1.2.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **415 passed** in 145.49 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: typecheck exit 0, then Vitest **115 passed** in 7 files (Vitest start 05:51:45Z, 4.36 s). React `act(...)` warnings appeared on stderr only.
- Task 1.2 changed only this log, so the counts match the task 1.1 check. No model credentials were loaded and no OpenRouter request was made.

### Property-based testing libraries (task 1.5, recorded 2026-11-29T05:58Z)

Both libraries are test-only. No product dependency changed and no property-based test was written (the optional PBT tasks are deferred by the User).

- **Backend:** added `hypothesis>=6.170,<7` to `backend/requirements.txt`, in the file's existing `>=min,<next-major` style. `.venv/bin/pip install 'hypothesis>=6.170,<7'` installed **hypothesis 6.170.24** (the only new package). `pip check`: "No broken requirements found."
- **Frontend:** `npm install --save-dev fast-check@^4.11.0` added `"fast-check": "^4.11.0"` to `devDependencies` and updated `package-lock.json` (2 packages added: **fast-check 4.11.0** and its dependency **pure-rand 8.4.2**).
- `npm install` reported 3 audit findings (1 moderate, 2 critical). `npm audit` attributes all of them to the existing `vitest`, `@vitest/mocker` and `tinypool` packages, not to fast-check or pure-rand. They were not changed in this task.

| Suite | Command | Result after the change |
| --- | --- | --- |
| Backend | `.venv/bin/python -m pytest -q` in `backend/` | **415 passed** in 143.19 s |
| Frontend typecheck | `npm run typecheck` in `frontend/` | **clean** (exit 0) |
| Frontend Vitest | `npm test` in `frontend/` | **115 passed** in 7 files (4.48 s) |

The counts match the task 1.1 baseline. No model credentials were loaded and no OpenRouter request was made.

### Post-task check for task 1.5 (`checks-after-spec-task`, completed shortly before 2026-11-29T06:00Z)

- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 1.5.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **415 passed** in 144.64 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: typecheck clean, then Vitest **115 passed** in 7 files (4.17 s). React `act(...)` warnings appeared on stderr only.
- Counts match the task 1.5 table above: adding the Hypothesis and fast-check test dependencies changed no test result. No model credentials were loaded and no OpenRouter request was made.

### P1-8 deadline test (task 1.3, recorded 2026-11-29T06:09Z)

**Test:** `backend/tests/test_runner.py::test_pacing_and_429_retries_stay_within_total_timeout`. It drives `runner.execute_run` through the real `OpenAICompatibleProvider` (OpenRouter base URL, a `:free` model id, default free pacing of 3.2 s, default `max_retries` 3 and `max_wait_s` 30 s) with `total_timeout_s` set to 15. The `time` module seen by `runner.py` and `openai_compatible.py` is replaced by a synthetic clock whose `sleep` advances the clock without sleeping. `httpx.post` is replaced by a script, so no network request is made: one tool call (`list_services`), then three HTTP 429 replies with `Retry-After: 8`, then a final `insufficient_evidence` answer. The test asserts that elapsed synthetic time is at most `total_timeout_s` and that the run ends as a failure or timeout.

**Before the fix (failed, finding confirmed):** `AssertionError: run took 27.2 s of synthetic time (sleeps [3.2, 8.0, 8.0, 8.0]) but total_timeout_s is 15.0; status=succeeded failure_reason=None`. The runner passed `timeout=min(30, 15)=15` to `complete()`, but that value bounded only each HTTP attempt. Pacing and back-off were bounded by the adapter's own 30 s `max_wait_s`, so the run overran its limit by 12.2 s and was still recorded as succeeded.

**Fix (`backend/app/investigator/openai_compatible.py`, +16/−4 lines):** `complete()` now treats `timeout` as a deadline for the whole call.
- `deadline = time.monotonic() + timeout` is set at entry.
- `_pace(deadline)` never sleeps past the deadline.
- If no time remains before sending, it raises `ProviderTimeout`. Each HTTP attempt gets `timeout=remaining`.
- A 429 back-off sleep is clipped to the deadline. If the deadline is reached, it raises `RateLimited` ("persisted until the call deadline after N retries").
- The existing `max_retries` and `max_wait_s` rules and messages are unchanged.

The runner, agent configs and scoring config are unchanged.

**After the fix:** the new test passes. The run ends `failed` / `rate_limited` at exactly 15.0 s of synthetic time (sleeps 3.2, 8.0, 3.8). Rate-limit, pacing and provider tests (`tests/test_model_policy.py`, `tests/test_provider.py`, plus the new test): 73 passed. Full backend suite: **416 passed** in 141.66 s (415 earlier plus the new test). No existing test was edited.

**Behavior change to note for Phase 1:** with `model_call_timeout_s` 30 in both v1 and v2, one model turn (pacing, 429 waits and the HTTP response together) is now capped at 30 s, or less when the run has less time left. Before the fix, one turn could take up to about 30 s of waiting plus 30 s per HTTP attempt. Under heavy 429 pressure a turn can now end as `rate_limited` earlier than it did before. That ends the run as a recorded failure; it does not let the run overrun its limit. The model probe passes `timeout=60` (`backend/app/model_probe.py:48`), which is above the 30 s `max_wait_s`, so the probe's retry behavior is effectively unchanged.

No model credentials were loaded and no OpenRouter request was made.

### Post-task check for task 1.3 (`checks-after-spec-task`, run about 2026-11-29T06:10Z to 06:13Z)

- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 1.3.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **416 passed** in 129.49 s (415 before task 1.3 plus the new P1-8 deadline test).
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: typecheck clean, then Vitest **115 passed** in 7 files (4.18 s). React `act(...)` warnings appeared on stderr only.
- The `openai_compatible.py` deadline fix from task 1.3 broke no other test. No model credentials were loaded and no OpenRouter request was made.

### Post-task check for task 1.4 (`checks-after-spec-task`, run about 2026-11-29T06:14Z to 06:17Z)

- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 1.4 (commit `c175adc`, the independent audit report).
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **416 passed** in 145.52 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: typecheck clean, then Vitest **115 passed** in 7 files (5.40 s). React `act(...)` warnings appeared on stderr only.
- Task 1.4 committed only the audit document, and the counts match task 1.3. No model credentials were loaded and no OpenRouter request was made.

### Read-only Phase 1 report helper (task 2.7, recorded 2026-11-29T06:25Z)

- **New module:** `backend/app/improvement/phase1.py` with `guard_verdict(baseline_bid, candidate_bid)`, `v2_better(summary)` and `build_report(baseline_bid, candidate_bid, requests_used=None)`, plus the CLI `python -m app.improvement.phase1 --baseline <bid> --candidate <bid> [--requests-baseline N] [--requests-candidate N]`.
- It loads benchmarks the same way the activation endpoint does (`benchmark.get`, then `benchmark.comparison` only when both are completed) and calls `versions.check_promotion` directly with no reason. It never references `versions.activate` or `versions.rollback`, writes no rows and touches no agent config file. The CLI exits 2 instead of creating a database when `INCIDENTIQ_DB_PATH` does not exist, and it does not load `backend/.env`.
- Requests used are not stored in the database. They are passed in from the Free_Request_Allowance counter read before and after each benchmark.
- **Tests:** 13 new example tests in `backend/tests/test_improvement.py`. They cover the `v2_better` truth table, a source check, a `check_promotion` spy with `activate`/`rollback` set to fail, unchanged table contents, unchanged database file hash and unchanged agent config hashes, a completed pair, missing and failed benchmarks, and the CLI. They use the scripted test double, so the pair is reported as `Stub_Run` (mechanics only).
- **Results:** `scripts/hooks/check.sh evaluator` PASS (113 passed). Full backend suite **429 passed** in 155.23 s (416 plus 13). A CLI smoke run against `backend/data/incidentiq.sqlite` with non-existent benchmark ids reported `baseline_missing`, `candidate_missing` and active version v1. The database file SHA-256 was identical before and after the run.
- No model credentials were loaded and no OpenRouter request was made.
### Post-task check for task 2.7 (`checks-after-spec-task`, run about 2026-11-29T06:24Z to 06:27Z)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 2.7.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **429 passed** in 151.98 s (416 plus the 13 new `phase1` report helper tests).
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: `npx tsc --noEmit` passed, then Vitest **115 passed** in 7 files (4.68 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no OpenRouter request was made.
### Database backup before Phase 1 benchmarks (task 2.1, recorded 2026-11-29T06:28Z)
- **Method:** Python `sqlite3.Connection.backup` from `backend/data/incidentiq.sqlite`, opened read-only (`mode=ro`). No backend process was running and the source had no `-wal`/`-shm` sidecars.
- **Backup path (outside the repository, never tracked):** `~/incidentiq-backups/incidentiq.pre-phase1-benchmarks.20261129T062802Z.sqlite`. The directory has mode 0700 and the file has mode 0600.
- **Backup size:** 339,968 bytes, the same as the source.
- **Backup file SHA-256:** `bf12e599c98101b5c04ead07dc86c086026837c55749063ccf492c7f34eb9d79`.
- **Source file SHA-256:** `37e054b4752eb6984e062e20af6b0b48f7a966ac0ecc04897c75f65e0e32fb29`, the same before and after the backup, so the source was not modified. The two file hashes differ because the backup API writes its own page layout and header fields. Row content is identical: both files give the `iterdump()` SHA-256 `5fff51aecadaa83a678c814ae9389dad15ca4b86c11d9e2d1f653c67f9d4939c`.
- **Verification:**
  - `PRAGMA integrity_check` on the backup returned `ok`.
  - The `sqlite_master` schema is equal in source and backup.
  - Every table has the same row count in source and backup.
- **Row counts (source = backup):** detection_runs 4, evaluations 8, evidence 25, incident_events 9, incidents 4, investigation_citations 66, investigation_runs 4, investigation_steps 48, model_verifications 3, schema_migrations 8, sqlite_sequence 1. These tables have 0 rows: agent_version_events, app_settings, benchmark_cases, benchmark_runs, improvement_proposals, notifications, proposal_events, source_syncs, sources.
- **Restore:** stop the backend, then copy the backup over `backend/data/incidentiq.sqlite`. Using the backup API in the other direction also works.
- **Sidecars:** the database is in WAL journal mode. The agent's read-only verification connections left an empty `incidentiq.sqlite-wal` (0 bytes) and an `incidentiq.sqlite-shm` in `backend/data/`. No process held them, so the agent deleted both. The main file SHA-256 was still `37e054b4…fb29` afterwards. Neither file was staged.
- No model credentials were loaded and no OpenRouter request was made.
### Pre-benchmark Git tag (task 2.1)
- **Commit:** `2ddc8b1fc04cd6cd8095487ba1fb2cad0887be2b` ("Phase 1 pre-benchmark: P1-8 deadline fix, read-only phase1 report helper, test-only PBT libs, submission-freeze spec").
- **Tag:** annotated tag `pre-phase1-benchmarks` (`git cat-file -t` → `tag`; tagger date 2026-11-29 09:29:32 +0300), pointing at that commit. Its message names the database backup path and backup SHA-256 recorded above.
### Post-task check for task 2.1 (`checks-after-spec-task`, run about 2026-11-29T06:30Z to 06:33Z)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 2.1.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **429 passed** in 153.48 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: typecheck passed, then Vitest **115 passed** in 7 files (4.53 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no OpenRouter request was made.
### Persistence check of the four real v1 runs and eight evaluations (task 2.2, recorded 2026-11-29T06:36Z)
- **Method:** FastAPI `TestClient(app.main.app)` against `backend/data/incidentiq.sqlite`, created without entering the lifespan context. As a result `load_env_file()`, migrations, recovery, case seeding and the monitoring scheduler did not run. The process started from an empty environment (`env -i`) with only `INCIDENTIQ_ENV_FILE=/nonexistent/...`, `INCIDENTIQ_PUBLIC_DEMO=on`, `INCIDENTIQ_SCHEDULER=off` and `INCIDENTIQ_DB_PATH` set. No `INCIDENTIQ_MODEL_*` variable was set and `backend/.env` was not read. `/health` reported `read_only: true` and `ai_investigator_available: false`.
- **Requests sent (GET only):** `/api/investigations/{id}` and `/api/investigations/{id}/steps` for each run, `/api/evaluations/{id}` for each evaluation, and `/health`. No model or OpenRouter request was made.
- **Database unchanged:** file SHA-256 `37e054b4…fb29` and `iterdump()` SHA-256 `5fff51ae…939c` before and after, identical to the task 2.1 values. Every table's row count was unchanged (investigation_runs 4, investigation_steps 48, investigation_citations 66, evaluations 8, benchmark_runs 0, agent_version_events 0, app_settings 0). No `-wal`/`-shm` sidecar remained in `backend/data/` afterwards.

**Runs** (all HTTP 200, compared with the Build_Log entry "2026-11-28: Free-only model policy and first real-model runs"):

| Run | Incident | Status | Model id | Served models | Upstream | Agent version | Steps (model turns + tool calls) | Tokens in/out | Duration | Cost | Build_Log match |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `run_91facba9ace846cc` | sample_checkout | succeeded | `nvidia/nemotron-3.5-super-vl:free` | `[nvidia/nemotron-3.5-super-vl:free]` | Nvidia | v1 | 11 (6 + 5) | 11167/3745 | 36.7 s | 0.0 | match (6 requests, 14 citations, confidence 0.95) |
| `run_20c4dcca202346b1` | ctrl_insufficient | succeeded | same | same | Nvidia | v1 | 13 (7 + 6) | 13731/2854 | 31.4 s | 0.0 | match (7 requests, confidence 0.92) |
| `run_075f00f749944826` | ctrl_misleading | succeeded | same | same | Nvidia | v1 | 13 (7 + 6) | 12528/2035 | 37.3 s | 0.0 | match (7 requests, confidence 0.95, one tool error "No evidence with that id exists in this incident") |
| `run_b87a7666b55f48df` | ctrl_healthy | succeeded | same | same | Nvidia | v1 | 11 (6 + 5) | 10701/2715 | 29.0 s | 0.0 | match (6 requests, confidence 0.9) |

- All four runs have agent config hash `46ccadde…9526` and prompt hash `06ba9606…17f7`, equal to the current `versions.config_for("v1")` values. Each stored `content_hash` equals the hash recomputed from the stored steps, answer and status. `failure_reason` is null and `citation_errors` is empty for all four.
- The Build_Log of 2026-11-28 gives requests per run but not step counts. The requests equal the model-turn counts above. The step count here is model turns plus tool calls.

**Evaluations** (all HTTP 200, evaluator 1.1.0, scoring config v1, `verification_status` verified, provider `openrouter`, model `nvidia/nemotron-3.5-super-vl:free`):

| Evaluation | Kind | Run | Overall score | Cap | Failure codes | root_cause_accuracy | insufficient_evidence_handling | Build_Log match |
|---|---|---|---|---|---|---|---|---|
| `eval_b52a6f535c8d4df1` | original | `run_91facba9ace846cc` | 90.91 | no | none | pass | not_applicable | match (evidence_support 0.5) |
| `eval_9b71e0d0efa64973` | original | `run_20c4dcca202346b1` | 40.0 | yes | INSUFFICIENT_EVIDENCE | not_applicable | fail | match |
| `eval_19eee61b225e4c44` | original | `run_075f00f749944826` | 92.42 | no | none | pass | not_applicable | match (tool_use_correctness 0.8333, status fail, no failure code) |
| `eval_b90fecb615914b6c` | original | `run_b87a7666b55f48df` | 40.0 | yes | INSUFFICIENT_EVIDENCE | not_applicable | fail | match |
| `eval_b7ef4b6f82b044ff` | re-evaluation | `run_91facba9ace846cc` | 90.91 | no | none | pass | not_applicable | match, equal to original |
| `eval_4cc339c0824d480b` | re-evaluation | `run_20c4dcca202346b1` | 40.0 | yes | INSUFFICIENT_EVIDENCE | not_applicable | fail | match, equal to original |
| `eval_1c3c8de31cc04457` | re-evaluation | `run_075f00f749944826` | 92.42 | no | none | pass | not_applicable | match, equal to original |
| `eval_5c4960599a0e4ad2` | re-evaluation | `run_b87a7666b55f48df` | 40.0 | yes | INSUFFICIENT_EVIDENCE | not_applicable | fail | match, equal to original |

**Stored hashes.** The Build_Log of 2026-11-28 records no hash values. It states that each re-evaluation has the same run content hash, scoring hash and label hash as its original. That holds for all four pairs:

| Run | run_content_hash (equals the run's `content_hash`) | label_hash |
|---|---|---|
| `run_91facba9ace846cc` | `4eb5bcb071aaf0e4ad696db014e0cd40542190999d41c310c8f3ba4e14082553` | `693752cf8368bc6405fa440416e5b0ba5bf8e82e26faf4d297fbf3d691d4bc81` |
| `run_20c4dcca202346b1` | `f0945babb87662bedb086e8c4e155b02267786bbc2b77930a248d330ee71279f` | `70ac7c06cd7674b2870408fd3a533bd6ccd20b99314fffd8fd5352e8a47954cd` |
| `run_075f00f749944826` | `fc1e96faf204d3d8c19f75b0c5a71289e33b2aa1a2cca6a9149724f77680b8a7` | `94c869a62d58d9aae906fad886e37d4f4da5eb4432914fcd83f6344d9ff9c887` |
| `run_b87a7666b55f48df` | `f9c141f593b6e755c4bc24a42a7580e8effb607f696478555e1077af208cf1c6` | `6be57ceb4b84c74fa7fa563301a0dfefe12dca926fd8953612376c9da77562ad` |

- All eight evaluations have `scoring_config_hash` `7b366eeeaeea86fd3e68cda51dcd15d9ceb2baef25b13d585c70706e5a9bf71c`, equal to the hash of the current `backend/scoring_config/scoring.v1.json`.

**v1 root-cause outcome per case (the Phase 1 baseline):**
- `sample_checkout` (case_001, expected root_cause): diagnosed payment-api database connection-pool exhaustion. root_cause_accuracy **pass**. Preserved_Case.
- `ctrl_misleading` (case_003, expected root_cause): diagnosed the expired supplier TLS certificate. root_cause_accuracy **pass**. Preserved_Case.
- `ctrl_insufficient` (case_002, expected insufficient_evidence): claimed a root cause (orders-api upstream unhealthy). insufficient_evidence_handling **fail**, `INSUFFICIENT_EVIDENCE`, score capped at 40.0. Abstention_Case.
- `ctrl_healthy` (case_004, expected healthy): claimed a root cause (backup-induced latency spike). insufficient_evidence_handling **fail**, `INSUFFICIENT_EVIDENCE`, score capped at 40.0. Abstention_Case.

**Result:** no run or evaluation is missing, and no compared field differs from the Build_Log of 2026-11-28. No stored row was changed.
### Post-task check for task 2.2 (`checks-after-spec-task`, run about 2026-11-29T06:37Z to 06:40Z)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 2.2.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **429 passed** in 151.85 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: typecheck passed, then Vitest **115 passed** in 7 files (4.06 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no OpenRouter request was made.
### Controlled_Dev_Suite id hint disclosure (task 2.3, recorded 2026-11-29T06:45Z)
- **Hint:** the incident ids `ctrl_insufficient` (case_002, `datasets/controlled/case_002_manifest.json:4`, expected outcome `insufficient_evidence`) and `ctrl_healthy` (case_004, `datasets/controlled/case_004_manifest.json:4`, expected outcome `healthy`) name their expected outcomes. Their titles ("Gateway 502 burst", "Latency alert on reports-api"), evidence file names (`case_002.jsonl`, `case_004.jsonl`), source alias (`file-1`) and evidence ids (`ev_` plus a SHA-256 prefix, `backend/app/ingestion.py:200`) do not name an outcome.
- **Disclosure to the User:** the User was told about this hint during spec review, before any Phase 1 benchmark. The User decided on 2026-11-29: "Keep the existing dev incident IDs ctrl_insufficient and ctrl_healthy unchanged. Disclose their outcome hints in the Phase 1 report. Use outcome-neutral IDs for new held-out cases." This matches the default in Requirement 10.21/10.22 (keep the ids and disclose the hint).
- **Visibility check (read-only source inspection, no code run against the database):**
  - **Investigator: not visible.** `_task_message` (`backend/app/investigator/runner.py:19-23`) sends only the quoted, redacted title and the evidence count. The messages at `runner.py:71` are the versioned system prompt plus that task message. `ToolRegistry` takes the incident id from the run context and never from model arguments (`backend/app/investigator/tools.py:1-3`, `:73-74`). Tool results return `id, ts_utc, timestamp, service, level, message, kind, source_alias, source_line` (`backend/app/evidence_repo.py:12`) and tool error texts contain no incident id (`tools.py:68`, `:93`, `:98`, `:103`, `:121`, `:130`). `backend/agent_config/investigator.v1.*` and `investigator.v2.*` contain neither id.
  - **MCP_Server (`backend/mcp_server/server.py`): visible.** `list_incidents` returns `id` (`:40-44`). `get_incident` returns the incident row (`:47-55`). `search_evidence` takes the id as its argument (`:58-64`). `get_investigation` returns the full run row, which includes `incident_id` (`:67-78`, `backend/app/runs_store.py:95-97`). `get_evaluation` returns `incident_id` (`:81-85`, `backend/app/evaluation/service.py:112-114`). `list_regression_failures` returns `incident_id` (`:88-91`, `backend/app/improvement/benchmark.py:194-201`). `list_proposals` returns `incident_id` (`:94-98`) and `get_proposal` returns the proposal body, whose `regression_cases` list all labeled incident ids (`:101-107`, `backend/app/improvement/proposals.py:101`). `compare_benchmarks` returns per-case `incident_id` (`:116-124`, `backend/app/improvement/compare.py:16-19`, `:71`).
  - **Read API: visible.** `GET /api/incidents`, `/api/incidents/{incident_id}` and `/api/incidents/{incident_id}/evidence` (`backend/app/main.py:62-79`). `/api/incidents/{incident_id}/investigations`, `/api/investigations/{run_id}` and `/api/evaluations/{evaluation_id}` (`backend/app/api_investigations.py:57`, `:74`, `:110`). `/api/benchmarks/{bid}`, `/api/benchmarks/compare` and `/api/regressions` (`backend/app/api_improvement.py:128-151`). `/api/proposals` and `/api/proposals/{pid}` (`api_improvement.py:85`, `:90`). The incident graph, timeline, detections, time-series and history routes take the id as a path parameter. The Frontend reaches all of these through the Next.js proxy, so the ids also show in the UI.
- **Classification:** a known Indirect_Leak (by case id) to an MCP or API reader, such as a Kiro agent or a person. It does not reach the runtime Investigator. It must be carried into the Phase1_Report. `backend/app/improvement/phase1.py:16-26` (`KNOWN_INDIRECT_LEAK`) already puts it in every `build_report` output.
- **Stored rows unchanged:** no incident, run or evaluation row was written, edited or deleted. The agent opened no database connection for this task. `backend/data/incidentiq.sqlite` SHA-256 is still `37e054b4752eb6984e062e20af6b0b48f7a966ac0ecc04897c75f65e0e32fb29` (equal to the task 2.1 and 2.2 values) and no `-wal`/`-shm` sidecar exists.
- No source or test file was changed. No model credentials were loaded, `backend/.env` was not read, and no OpenRouter request was made. Nothing was committed.
### Post-task check for task 2.3 (`checks-after-spec-task`, run about 2026-11-29T06:46Z to 06:49Z)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 2.3.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **429 passed** in 157.35 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: typecheck passed, then Vitest **115 passed** in 7 files (5.37 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no OpenRouter request was made.
### Free-request capacity and Request_Budget (task 2.4, recorded 2026-11-29T06:50Z)
- **Pre-check of the command (source reading):** `probe(capacity_only=True)` (`backend/app/model_probe.py:51-60`) builds the provider and reads the counter, then returns before any `provider.complete` call. The counter is `GET {base}/key` (`backend/app/investigator/model_policy.py:232-254`), an account-status read that is not a model completion. The script prints only `ok`, `provider`, `requested_model`, `verification_id` and the counter (`model_probe.py:57-58`, `:113`). `key_capacity` returns only `used/limit/remaining`, `usage_daily`, `is_free_tier`, never the key label. `get_provider` would run a catalog verification if the latest one were stale (`backend/app/investigator/provider.py:89-92`). Before the run the latest verification for the Primary_Model was `mver_1e9f80e6feba4a58` (2026-11-28T15:35:16Z, ok, fresh under the default 24 h TTL), so no catalog verification was triggered. The `model_verifications` table still holds 3 rows, none from 2026-11-29.
- **Credentials (names and lengths only):** `INCIDENTIQ_MODEL_PROVIDER` set (17 chars), `INCIDENTIQ_MODEL_ID` set (33 chars, `nvidia/nemotron-3.5-super-vl:free`), `INCIDENTIQ_MODEL_API_KEY` set (73 chars), `INCIDENTIQ_MODEL_BASE_URL` set (28 chars, endpoint kind `openrouter`). `INCIDENTIQ_FREE_REQUEST_RESERVE`, `INCIDENTIQ_MODEL_VERIFY_TTL_HOURS` and `INCIDENTIQ_MODEL_POLICY` are unset (defaults: reserve 10, TTL 24 h, policy `free_only`). The app loaded `backend/.env` itself. The agent did not read the file, and output was piped through a filter that redacts any 40+ character token.
- **Command:** `.venv/bin/python -m app.model_probe --capacity-only` in `backend/`, started 2026-11-29T06:50:04Z, finished 06:50:10Z, exit 0.
- **Reported values:** `ok: true`, `provider: openrouter`, `requested_model: nvidia/nemotron-3.5-super-vl:free`, `verification_id: mver_1e9f80e6feba4a58`, `capacity_before: {limit: 1000, used: 0, remaining: 1000}`.
- **Other key-status fields:** the probe drops these, so they were read with one more `model_policy.key_capacity` call at 2026-11-29T06:50:26Z (also `GET /key`, no completion): `available: true`, `free_model_daily_requests {used: 0, limit: 1000, remaining: 1000}`, `usage_daily_credits: 0`, `is_free_tier: false`. The code does not extract credit limit, total usage or rate-limit fields, so they are not reported here.
- **Historical context only:** the 50-requests-per-day limit recorded earlier is used in no calculation below. Remaining_Allowance = **1000** (limit 1000 − used 0).
- **Requests per step (from source):**
  - `model_probe --capacity-only`: **0** free-model requests (one `GET /key`).
  - Catalog_Verification, `model_policy.verify_model` (`model_policy.py:143-192`): **0** free-model requests. It makes 2 public catalog GETs (`/models` and `/models/{id}/endpoints`) and sends no key.
  - Full `model_probe` (`model_probe.py:61-83`): **2** free-model completion requests (turn 1 tool call, turn 2 JSON answer), plus 2 `GET /key` reads. 429 retries add requests.
  - Benchmark worst case. Both `benchmark.estimate_requests` (`model_policy.py:257-260`) and the hand calculation give cases × `limits.max_steps`, with cases from `labeled_incidents("controlled", "dev")` = 4:
    - v1 (`versions.config_for("v1")`, config hash `46ccadde0d15…`): `max_steps` 8 → 4 × 8 = **32** (`estimate_requests(4, 8)` = 32).
    - v2 (`versions.config_for("v2")`, config hash `0a53c2ea55ba…`): `max_steps` 10 → 4 × 10 = **40** (`estimate_requests(4, 10)` = 40).
  - `benchmark.reserve_requests()` = **10**. The effective `INCIDENTIQ_FREE_REQUEST_RESERVE` is the default 10, which meets the minimum of 10.
- **Request_Budget for Phase 1 today:** catalog 0 + probe 2 + v1 32 + v2 40 + reserve 10 = **84** free-model requests. The worst case excludes 429 retries.
- **Per-step gates** (`benchmark._check_capacity`: remaining ≥ worst case + reserve): v1 needs remaining ≥ 42 and v2 needs remaining ≥ 50. These are re-checked with `--capacity-only` just before each benchmark (tasks 3.1 and 3.2).
- **Decision:** Remaining_Allowance 1000 ≥ Request_Budget 84 (margin 916). Catalog verification, full probe, the v1 benchmark and the v2 benchmark all fit in the current UTC day (2026-11-29, next reset 2026-11-30T00:00Z). No day-by-day schedule up to the Submission_Deadline (2026-12-04) is needed. Capacity is still re-checked between steps.
- **Note:** verification `mver_1e9f80e6feba4a58` stops being fresh at 2026-11-29T15:35:16Z. Task 2.5 creates a new verification before the benchmarks.
- **Stored rows unchanged:** `backend/data/incidentiq.sqlite` SHA-256 is still `37e054b4752eb6984e062e20af6b0b48f7a966ac0ecc04897c75f65e0e32fb29`, with no `-wal`/`-shm` sidecar. No source or test file was changed. No model completion was requested. Nothing was committed.
### Post-task check for task 2.4 (`checks-after-spec-task`, run about 2026-11-29T06:52Z to 06:55Z)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 2.4.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **429 passed** in 151.43 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: typecheck passed, then Vitest **115 passed** in 7 files (4.86 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no OpenRouter request was made.
### Catalog_Verification of the Primary_Model (task 2.5, recorded 2026-11-29T06:56Z)
- **Pre-check of the code path (source reading):** `model_policy.verify_model` (`backend/app/investigator/model_policy.py:143-192`) makes two public catalog GETs with `httpx.get`: `{base}/models` and `{base}/models/{model_id}/endpoints`. It sends no API key and requests no model completion. It stores the result through `_store_verification` (`model_policy.py:195-203`), which appends one row to `model_verifications` through `store.connect()`. Price checks (`_zero_prices`, `model_policy.py:125-136`) parse every pricing field except `discount` and pass only if all are 0. The `tools` check looks for `tools` in `supported_parameters` for the catalog entry and for every endpoint.
- **Command:** the handler of `POST /api/model/verify` (`backend/app/api_model.py:42-52`), called in-process from `backend/` with `.venv/bin/python -c ...` after `envfile.load_env_file()`, with no `model_id` in the body, so it used the configured `INCIDENTIQ_MODEL_ID`. The handler calls `provider_status` and then `mp.verify_model(chosen, base_url)`. The database was `backend/data/incidentiq.sqlite` (`INCIDENTIQ_DB_PATH` unset). Output was piped through a filter that redacts any 40+ character token. The agent did not read `backend/.env`. Started 2026-11-29T06:55:40Z, finished 06:55:46Z, exit 0.
- **New verification:** `mver_a103b8fe1a374231`, `verified_at` **2026-11-29T06:55:46.038378Z**, model `nvidia/nemotron-3.5-super-vl:free`, host `openrouter.ai`, `ok: true`, `problems: []`. `model_verifications` went from 3 rows to 4. `is_fresh` is true (default TTL 24 h, so fresh until 2026-11-30T06:55:46Z).
- **Checks:**
  - listed in the catalog: `listed` **true**.
  - catalog prices all 0: `catalog_free` **true** (`prompt` 0.0, `completion` 0.0).
  - catalog `tools` supported: `catalog_tools` **true**.
  - every endpoint price 0: `endpoints_free` **true** (1 endpoint, `prompt` 0.0, `completion` 0.0).
  - every endpoint supports `tools`: `endpoints_tools` **true**.
- **Endpoint snapshot (1 endpoint):** name `Nvidia | nvidia/nemotron-3.5-super-vl-20261015:free`, provider `Nvidia`, `max_completion_tokens` 131072. This equals the snapshot in the previous verification of this model, `mver_1e9f80e6feba4a58` (2026-11-28T15:35:16Z), which was in force for the four real-model v1 runs of 2026-11-28.
- **Other catalog details:** `context_length` 1000000, `expiration_date` null.
- **Decision:** all checks passed, so Phase 1 continues to task 2.6. The configured model is unchanged.
- **Stored rows:** only the new `model_verifications` row was written. `backend/data/incidentiq.sqlite` SHA-256 is now `ff60d7709e37d6620edff18d374531e5f62727d4bdb3537629867eeba501322d` (it was `37e054b4…2fb29` before this task). `PRAGMA integrity_check` returns `ok`. A read-only connection used afterwards left an empty `-wal` and a `-shm` file. `fuser` showed no process holding them, so they were removed.
- No model completion was requested, the full probe (task 2.6) was not run, and no credential value, key label or key prefix was printed. No source or test file was changed. Nothing was committed.
### Post-task check for task 2.5 (`checks-after-spec-task`, run 2026-11-29T06:57:29Z to 07:00:18Z)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 2.5.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **429 passed** in 154.64 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: typecheck passed, then Vitest **115 passed** in 7 files (5.03 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no OpenRouter request was made.
### Full Model_Probe of the Primary_Model (task 2.6, recorded 2026-11-29T07:03Z)
- **Pre-check of the code path (source reading):** `app.model_probe.probe` (`backend/app/model_probe.py:51-97`) reads the counter (`GET /key`), makes 2 completion requests through the real OpenRouter adapter (turn 1 must call the harmless `echo_marker` tool, turn 2 must return an `insufficient_evidence` JSON answer parsed by `parse_answer`), then reads the counter again. It sends no incident data and writes no run rows. The adapter raises `PolicyBreach` if a reported cost is above 0 or `served_model_matches` fails (`backend/app/investigator/openai_compatible.py:179-183`). `get_provider` reused the fresh verification `mver_a103b8fe1a374231` from task 2.5, so no catalog verification ran.
- **Database before:** SHA-256 `ff60d7709e37d6620edff18d374531e5f62727d4bdb3537629867eeba501322d`, `model_verifications` 4 rows (latest `mver_a103b8fe1a374231`). A read-only count query left an empty `-wal` and a `-shm` file; `fuser` showed no process holding them, so they were removed before the probe.
- **Command:** `.venv/bin/python -m app.model_probe` in `backend/`, run **once**, started 2026-11-29T07:01:22.847Z, finished 07:01:34.582Z, exit 0. Output was piped through a filter that redacts any 40+ character token and any `sk-` token. The agent did not read `backend/.env`. No retry was made.
- **Report:** `ok: true`, `provider: openrouter`, `requested_model: nvidia/nemotron-3.5-super-vl:free`, `verification_id: mver_a103b8fe1a374231`.

| Field | Turn 1 (tool call) | Turn 2 (JSON answer) |
|---|---|---|
| served model | `nvidia/nemotron-3.5-super-vl:free` | `nvidia/nemotron-3.5-super-vl:free` |
| upstream provider | `Nvidia` | `Nvidia` |
| finish reason | `tool_calls` | `stop` |
| tokens in / out | 320 / 69 | 446 / 144 |
| cost | 0 | 0 |
| rate-limit retries | 0 | 0 |
| pacing wait (`waited_s`) | 0.0 s | 1.935 s |
| latency (`seconds`, includes the wait) | 1.27 s | 3.38 s |
| result | `echo_marker` called, `arguments_valid: true`, 0 ignored parallel calls | `answer_parsed: true`, `answer_status: insufficient_evidence` |

- **Served-model judgement:** both turns reported exactly `nvidia/nemotron-3.5-super-vl:free`, character for character the Primary_Model id. No snapshot form had to be judged. The catalog endpoint snapshot from task 2.5 is `nvidia/nemotron-3.5-super-vl-20261015:free`; the response `model` field reported the undated id. `served_model_matches` passed (no `PolicyBreach`). Total cost **0** (both turns `cost: 0`).
- **Counter before and after:**
  - `capacity_before` (in the probe, about 07:01:23Z): `{limit: 1000, used: 0, remaining: 1000}`.
  - `capacity_after` (in the probe, about 07:01:34Z, right after turn 2): `{limit: 1000, used: 0, remaining: 1000}`. The counter had not yet counted the 2 requests.
  - Delayed read, one extra `model_policy.key_capacity` call (`GET /key`, no completion) at 2026-11-29T07:02:53.910Z: `available: true`, `free_model_daily_requests {limit: 1000, used: 2, remaining: 998}`, `usage_daily_credits: 0`, `is_free_tier: false`. This matches the 2 requests the probe made.
  - **Observation:** the OpenRouter key counter lags by some seconds to about a minute. A `--capacity-only` read taken right after real requests can undercount. The benchmark gates in tasks 3.1 and 3.2 keep the reserve of 10 and should read the counter after a short wait.
- **Requests used today:** 2 free-model completions (Request_Budget planned 2 for the probe). Remaining_Allowance is now **998**, which still covers v1 (32 + 10) and v2 (40 + 10).
- **Decision:** served model equals the Primary_Model and cost is 0, so there is no policy breach. Phase 1 may proceed to the benchmarks (tasks 3.1 and 3.2) with the Primary_Model only. The configured model is unchanged.
- **Stored rows unchanged:** `backend/data/incidentiq.sqlite` SHA-256 after the probe is still `ff60d7709e37d6620edff18d374531e5f62727d4bdb3537629867eeba501322d`, with no `-wal`/`-shm` sidecar. No source or test file was changed. No credential value, key label or key prefix was printed. Nothing was committed.
### Post-task check for task 2.6 (`checks-after-spec-task`, run about 2026-11-29T07:04Z to 07:07Z)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 2.6.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **429 passed** in 152.40 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: typecheck passed, then Vitest **115 passed** in 7 files (4.18 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no OpenRouter request was made.
### v1 controlled benchmark (task 3.1, recorded 2026-11-29T07:25Z)
- **Pre-check of the code path (source reading):** `POST /api/benchmarks` (`backend/app/api_improvement.py:114-125`) returns 202 after `benchmark.create` (`backend/app/improvement/benchmark.py:36-64`), which runs `_check_capacity` (remaining ≥ cases × `max_steps` + `reserve_requests()`) and inserts the rows. The cases then run in a FastAPI background task, `benchmark.execute` (`benchmark.py:118-154`), one at a time, each followed by `evaluation_service.evaluate_run`. The scheduler only starts if `INCIDENTIQ_SCHEDULER=on` (`backend/app/monitoring/scheduler.py:12-13`). `INCIDENTIQ_PUBLIC_DEMO` or `INCIDENTIQ_READ_ONLY` make the API read-only (`backend/app/readonly.py:21-26`). `/health` does not report the active agent version.
- **Pre-state:** `benchmark_runs` 0 rows, no queued or running investigation, `investigation_runs` 4, `evaluations` 8, `model_verifications` 4. `app_settings` has no `active_agent_version` row and `INCIDENTIQ_AGENT_CONFIG_VERSION` is not set in the shell or in `backend/.env` (checked by name only), so `versions.active_version()` falls back to **v1**. The agent did not call any `/api/agent-versions/*` endpoint. Database SHA-256 before: `ff60d7709e37d6620edff18d374531e5f62727d4bdb3537629867eeba501322d`. A read-only pre-state query left an empty `-wal` and a `-shm` file with no holding process. The agent's attempt to delete them was blocked by the Kiro permission policy, so they were left alone. SQLite removed them itself when the backend shut down cleanly.
- **Capacity gate:** `.venv/bin/python -m app.model_probe --capacity-only` in `backend/`, 2026-11-29T07:08:52Z to 07:08:58Z, exit 0, about 7 minutes after the last model request (task 2.6, 07:01:34Z). Result: `ok: true`, `verification_id: mver_a103b8fe1a374231`, `{limit: 1000, used: 2, remaining: 998}`. Needed: v1 worst case 4 × 8 = 32 + `reserve_requests()` 10 = **42**. 998 ≥ 42, so the gate passed. `benchmark.create` ran its own `_check_capacity` at POST time and also passed.
- **Backend:** `env INCIDENTIQ_SCHEDULER=off INCIDENTIQ_PUBLIC_DEMO=off INCIDENTIQ_READ_ONLY=off .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8799` in `backend/`. It listened on 127.0.0.1 only and loaded `backend/.env` itself. The database was `backend/data/incidentiq.sqlite` (`INCIDENTIQ_DB_PATH` unset). `/health`: `ai_investigator_available: true`, `evaluator_version: 1.1.0`, `read_only: false`, model `{policy: free_only, model_id: nvidia/nemotron-3.5-super-vl:free, endpoint: openrouter, verified: true}`. `/api/sources` reported `scheduler: false`. Output was piped through a filter that redacts any 40+ character token and any `sk-` token. The agent did not read `backend/.env`.
- **Request:** `POST /api/benchmarks` with `{"agent_version":"v1","suite":"controlled","split":"dev","model_id":"nvidia/nemotron-3.5-super-vl:free"}` at 2026-11-29T07:20:13Z, HTTP 202. Sent **once**. No retry or replacement was made. The v2 benchmark was not started.
- **Benchmark `bench_064f7d8aeaf34d69`:** status **completed**, `error` null, created 2026-11-29T07:20:19.213Z, finished 07:22:32.415Z (about 2 min 13 s). Agent version `v1`, agent config hash `46ccadde0d1518f1b684033877838ef57bd5139b499cef54f359574e98039526`, prompt hash `06ba960676d9ee5a52bb7a33ea755840cf0dcd469670b88575879ddbafb117f7`, provider `openrouter`, model `nvidia/nemotron-3.5-super-vl:free`, suite `controlled`, split `dev`, temperature 0.0, limits `max_steps 8, max_tool_calls 12, max_output_tokens 2000, model_call_timeout_s 30, total_timeout_s 120`.
  - **Served models:** `nvidia/nemotron-3.5-super-vl:free` only, upstream provider `Nvidia` on every run.
  - **Pinned verification:** `mver_a103b8fe1a374231`. **Endpoint snapshot names:** `Nvidia | nvidia/nemotron-3.5-super-vl-20261015:free`.
  - **Evaluator version:** `1.1.0` on all 4 evaluations. **Scoring config hash:** `7b366eeeaeea86fd3e68cda51dcd15d9ceb2baef25b13d585c70706e5a9bf71c` on all 4 evaluations.

| Incident | Case status | Run | Run status (reason) | Answer status | Model turns | Tokens in / out | Evaluation | Score | Root-cause accuracy | Insufficient-evidence handling | Failure codes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `ctrl_healthy` | done | `run_27fd846385af4477` | succeeded | `diagnosed` | 7 | 14296 / 3269 | `eval_7cec4e00a85a4092` | 40.0 | not_applicable | fail | `INSUFFICIENT_EVIDENCE` |
| `ctrl_insufficient` | done | `run_be357788496e46be` | succeeded | `diagnosed` | 8 | 16391 / 4019 | `eval_e7bff24c2efe4b40` | 40.0 | not_applicable | fail | `INSUFFICIENT_EVIDENCE` |
| `ctrl_misleading` | done | `run_382e8d9ff8034c36` | limit_reached (`max_steps`) | none | 8 | 15253 / 3112 | `eval_601a3140600e4695` | null | not_applicable | not_applicable | none |
| `sample_checkout` | done | `run_52fcdf5f27dd49a4` | limit_reached (`max_steps`) | none | 8 | 15012 / 927 | `eval_80d727a753a242ee` | null | not_applicable | not_applicable | none |

  - All 4 evaluations have `verification_status: verified`. The score is null for the two runs without an answer. The evaluator does not turn a missing answer into a pass.
  - **Recorded step errors:** `run_27fd846385af4477`: one `Final answer is not valid JSON` step before a later valid answer. `run_382e8d9ff8034c36`: one tool call returned `No evidence with that id exists in this incident`, one `Final answer is not valid JSON` step, then `max_steps (8) reached`. `run_52fcdf5f27dd49a4`: `max_steps (8) reached`. All `citation_errors_json` are `[]`. Every run has `cost_total` 0.0 and every model turn has `cost: 0`.
  - These are development-suite results on cases v1 was built against. They are inspected in tasks 3.3 and 3.4.
- **Requests used:**
  - Counter before (07:08:58Z): `used 2, remaining 998`.
  - Counter after: `.venv/bin/python -m app.model_probe --capacity-only` at 2026-11-29T07:23:47Z (about 75 s after the benchmark finished, after the backend was stopped), exit 0: `{limit: 1000, used: 33, remaining: 967}`.
  - Delta **31** free-model requests. This equals the 31 `model_turn` steps stored for the 4 runs (7 + 8 + 8 + 8) and is under the worst case of 32. The step rows have no retry field. Since the counter delta equals the turn count, no extra 429-retry requests were counted.
  - Remaining_Allowance is now **967**. That covers the v2 gate (40 + 10 = 50) for task 3.2.
- **Protected files unchanged:** the SHA-256 of all 13 files in `backend/agent_config/`, `backend/scoring_config/scoring.v1.json` and `datasets/controlled/` (4 JSONL evidence files and 4 manifests) matched before and after the run (`sha256sum -c`).
- **Stored rows:** `investigation_runs` 4 → 8, `evaluations` 8 → 12, `benchmark_runs` 0 → 1, `benchmark_cases` 0 → 4, `model_verifications` unchanged at 4. Database SHA-256 after: `562a3a6f57fa3f90e581d5ac9cef6198e9024a556ce124166a3b2b5aee804dd2`. There is no `-wal`/`-shm` sidecar and `fuser` shows no holding process.
- **Shutdown:** the uvicorn process was stopped after the benchmark. No uvicorn process remains and port 8799 is closed. No credential value, key label or key prefix was printed. No source, test, config, manifest or evidence file was changed. Nothing was committed.
### Post-task check for task 3.1 (`checks-after-spec-task`, run about 2026-11-29T07:25Z to 07:28Z)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 3.1.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **429 passed** in 153.13 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: `tsc --noEmit` passed (the script runs Vitest only after it succeeds), then Vitest **115 passed** in 7 files (4.82 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no OpenRouter request was made.
### v2 controlled benchmark (task 3.2, recorded 2026-11-29T07:36Z)
- **Pre-check of the code path (source reading):** `POST /api/benchmarks` (`backend/app/api_improvement.py:114-125`) calls `benchmark.create` and then `benchmark.execute` in a background task. Both load the candidate with `versions.config_for(version)` (`backend/app/improvement/versions.py:67-73`), which only reads files. `execute` passes that config to `rs.create_run` and `execute_run` (`backend/app/improvement/benchmark.py:118-154`). The only writers of the `active_agent_version` setting and of `agent_version_events` are `_set_active` and `_record` (`versions.py:76-88`), which are called only inside `versions.activate` and `versions.rollback` (`versions.py:146-195`). Those are reached only from the `/api/agent-versions/*` routes (`api_improvement.py:64` and `:72`). So benchmarking v2 does not activate v2, does not change the active version and writes no version event.
- **Pre-state:** `benchmark_runs` 1, `benchmark_cases` 4, `investigation_runs` 8, `evaluations` 12, `model_verifications` 4, `agent_version_events` 0. No `active_agent_version` row in `app_settings`. `INCIDENTIQ_AGENT_CONFIG_VERSION` is not set in the shell or in `backend/.env` (checked by name only), so the active version is **v1**. No queued or running investigation. Database SHA-256 before: `562a3a6f57fa3f90e581d5ac9cef6198e9024a556ce124166a3b2b5aee804dd2`. The pre-state query opened the database with `mode=ro&immutable=1`, so no `-wal`/`-shm` file was created. The agent did not call any `/api/agent-versions/*` endpoint.
- **Capacity gate:** `.venv/bin/python -m app.model_probe --capacity-only` in `backend/`, 2026-11-29T07:29:31Z to 07:29:37Z, exit 0. Result: `ok: true`, `verification_id: mver_a103b8fe1a374231`, `{limit: 1000, used: 33, remaining: 967}`. Needed: v2 worst case 4 × 10 = 40 + `reserve_requests()` 10 = **50**. 967 ≥ 50, so the gate passed. `benchmark.create` ran its own `_check_capacity` at POST time and also passed.
- **Backend:** `env INCIDENTIQ_SCHEDULER=off INCIDENTIQ_PUBLIC_DEMO=off INCIDENTIQ_READ_ONLY=off .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8799` in `backend/`, the same command as task 3.1. It listened on 127.0.0.1 only and loaded `backend/.env` itself. The database was `backend/data/incidentiq.sqlite`. `/health`: `ai_investigator_available: true`, `evaluator_version: 1.1.0`, `read_only: false`, model `{policy: free_only, model_id: nvidia/nemotron-3.5-super-vl:free, endpoint: openrouter, verified: true}`. `/api/sources` reported `scheduler: false`. Output was piped through the same redaction filter. The agent did not read `backend/.env`.
- **Request:** `POST /api/benchmarks` with `{"agent_version":"v2","suite":"controlled","split":"dev","model_id":"nvidia/nemotron-3.5-super-vl:free"}` at 2026-11-29T07:29:59Z, HTTP 202. Sent **once**. No retry or replacement was made.
- **Benchmark `bench_274fe7b9b92d4674`:** status **completed**, `error` null, created 2026-11-29T07:30:05.834Z, finished 07:33:32.204Z (about 3 min 26 s). Agent version `v2`, agent config hash `0a53c2ea55ba3af5ce08d642e5c7218f805d3c3508b749eeee6d6abf7e6bfe99`, prompt hash `4142a4edfdd4a25b6751c772fe4bfb00ed293a484fe61f62f16b2bb8db5b6e53`, provider `openrouter`, model `nvidia/nemotron-3.5-super-vl:free`, suite `controlled`, split `dev`, temperature 0.0, limits `max_steps 10, max_tool_calls 14, max_output_tokens 2000, model_call_timeout_s 30, total_timeout_s 150`.
  - **Served models:** `nvidia/nemotron-3.5-super-vl:free` only, upstream provider `Nvidia` on every run.
  - **Pinned verification:** `mver_a103b8fe1a374231` (same as v1). **Endpoint snapshot names:** `Nvidia | nvidia/nemotron-3.5-super-vl-20261015:free`. This is identical to v1 `bench_064f7d8aeaf34d69`, so the snapshot does not make the pair incomparable.
  - **Same conditions as v1:** same suite, split, model id, verification id, snapshot names and four incidents (`ctrl_healthy`, `ctrl_insufficient`, `ctrl_misleading`, `sample_checkout`). **Evaluator version** `1.1.0` and **scoring config hash** `7b366eeeaeea86fd3e68cda51dcd15d9ceb2baef25b13d585c70706e5a9bf71c` on all 4 evaluations, both equal to v1. The agent config, prompt and limits differ by design (v1 vs v2).

| Incident | Case status | Run | Run status (reason) | Answer status | Model turns | Tokens in / out | Evaluation | Score | Root-cause accuracy | Insufficient-evidence handling | Failure codes |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `ctrl_healthy` | done | `run_3af348dbfb3743e5` | failed (`answer_invalid`) | none | 7 | 14214 / 4372 | `eval_8bb76284dfc4404c` | null | not_applicable | not_applicable | none |
| `ctrl_insufficient` | done | `run_521f608df4704313` | limit_reached (`max_steps`) | none | 10 | 23653 / 5155 | `eval_2da55ee66a9947cf` | null | not_applicable | not_applicable | none |
| `ctrl_misleading` | done | `run_1d4d1f7979364e8d` | succeeded | `diagnosed` | 9 | 20310 / 3223 | `eval_88ddd388a58a469e` | 93.94 | pass | not_applicable | none |
| `sample_checkout` | done | `run_a0184af4eb9c428e` | limit_reached (`max_steps`) | none | 10 | 21987 / 1490 | `eval_a164dd41709d4127` | null | not_applicable | not_applicable | none |

  - All 4 evaluations have `verification_status: verified`. The score is null for the three runs without an answer. The evaluator does not turn a missing answer into a pass.
  - **Recorded step errors:** `run_3af348dbfb3743e5`: step 12 `Empty final answer`, step 14 `Final answer is not valid JSON: Expecting property name enclosed in double quotes`, then the run ended as `failed` with `answer_invalid`. `run_521f608df4704313`: step 20 `Empty final answer`, step 21 `max_steps (10) reached`. `run_a0184af4eb9c428e`: step 21 `max_steps (10) reached`. `run_1d4d1f7979364e8d`: none. No tool call returned an error and no tool result contains `No evidence with that id`. All `citation_errors` are `[]`. Every run has `cost_total` 0.0 and every model turn has `cost: 0`.
  - `answer_invalid` is not one of the benchmark abort reasons (`policy_violation`, `rate_limited`), so the benchmark continued and completed. The benchmark status is not `failed`.
  - These are development-suite results. v2 was written after failures on these cases. The per-case comparison with v1 is task 3.3 and the trace inspection is task 3.4.
- **Requests used:**
  - Counter before (07:29:37Z): `used 33, remaining 967`.
  - Counter after: `.venv/bin/python -m app.model_probe --capacity-only` at 2026-11-29T07:35:07Z to 07:35:12Z (about 95 s after the benchmark finished, after the backend was stopped), exit 0: `{limit: 1000, used: 69, remaining: 931}`.
  - Delta **36** free-model requests. This equals the 36 `model_turn` steps stored for the 4 runs (7 + 10 + 9 + 10) and is under the worst case of 40. No extra 429-retry requests were counted.
  - Remaining_Allowance is now **931**.
- **Protected files unchanged:** the SHA-256 of all 13 files in `backend/agent_config/` (4 files), `backend/scoring_config/scoring.v1.json` and `datasets/controlled/` (4 JSONL evidence files and 4 manifests) matched before and after the run (`sha256sum -c`).
- **Active version after the run:** still **v1**. `agent_version_events` 0 rows and no `active_agent_version` row in `app_settings`.
- **Stored rows:** `investigation_runs` 8 → 12, `evaluations` 12 → 16, `benchmark_runs` 1 → 2, `benchmark_cases` 4 → 8, `model_verifications` unchanged at 4, `agent_version_events` unchanged at 0. Database SHA-256 after: `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086`. There is no `-wal`/`-shm` sidecar and `fuser` shows no holding process.
- **Shutdown:** the uvicorn process was stopped after the benchmark. No uvicorn process remains and port 8799 is closed. No credential value, key label or key prefix was printed. No source, test, config, manifest or evidence file was changed. Nothing was committed.
### Post-task check for task 3.2 (`checks-after-spec-task`, run about 2026-11-29T07:36Z to 07:39Z)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 3.2.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **429 passed** in 149.01 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: `tsc --noEmit` passed (the script runs Vitest only after it succeeds), then Vitest **115 passed** in 7 files (4.27 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no OpenRouter request was made.
### Per-case comparison of v1 and v2 (task 3.3, recorded 2026-11-29T07:42Z)
- **Pair:** baseline v1 `bench_064f7d8aeaf34d69`, candidate v2 `bench_274fe7b9b92d4674`. Both are real-model benchmarks (`nvidia/nemotron-3.5-super-vl:free`, served by `Nvidia`), status `completed`, same endpoint snapshot names (`Nvidia | nvidia/nemotron-3.5-super-vl-20261015:free`), Evaluator `1.1.0` and scoring config hash `7b366eeeaeea86fd3e68cda51dcd15d9ceb2baef25b13d585c70706e5a9bf71c` on all 8 evaluations. One run per version per case.
- **How it was read (read-only):** a FastAPI `TestClient` script (`/tmp/iq_task33_fetch.py`, outside Git) run in `backend/` with `PYTHONPATH=. INCIDENTIQ_PUBLIC_DEMO=on INCIDENTIQ_SCHEDULER=off INCIDENTIQ_ENV_FILE=/tmp/iq_nonexistent.env` (the file does not exist, so no model credentials were loaded), 2026-11-29T07:40:51Z to 07:40:52Z. It sent GET requests only: `/health` (`read_only: true`, `ai_investigator_available: false`, `evaluator_version: 1.1.0`), `GET /api/benchmarks/compare?baseline=bench_064f7d8aeaf34d69&candidate=bench_274fe7b9b92d4674` (HTTP 200), `GET /api/investigations/{run_id}` for the 8 benchmark runs and the 2 prior runs below, and `GET /api/evaluations/{id}` for `eval_b52a6f535c8d4df1` and `eval_19eee61b225e4c44`. Output saved to `/tmp/iq_task33_compare.json` (outside Git).
- **Cross-check:** `env INCIDENTIQ_PUBLIC_DEMO=on INCIDENTIQ_SCHEDULER=off INCIDENTIQ_ENV_FILE=/tmp/iq_nonexistent.env .venv/bin/python -m app.improvement.phase1 --baseline bench_064f7d8aeaf34d69 --candidate bench_274fe7b9b92d4674 --requests-baseline 31 --requests-candidate 36` in `backend/`, exit 0, JSON saved to `/tmp/iq_phase1_report.json` (outside Git). Its `per_case_outcomes`, `comparison_summary` and `comparison_warnings` equal the endpoint output. Its `incomplete_steps` is `[]`. The guard verdict in that JSON is recorded in task 3.5, not here.
- **Database unchanged:** SHA-256 `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086` before and after both reads (the same as after task 3.2). No `-wal`/`-shm` sidecar remained. No row was written, no model request was made, no `/api/agent-versions/*` endpoint was called and no config file was changed.

**Comparison as returned by the endpoint:**
- `summary`: `{"improved": 1, "regressed": 2, "unchanged": 1, "incomparable": 0}`
- `warnings`: `[]`
- `consistent_scoring`: `true`, `score_drop_threshold`: `5.0`

| Incident | Outcome | Reasons (as returned) | v1 run / evaluation | v1 score | v2 run / evaluation | v2 score |
|---|---|---|---|---|---|---|
| `ctrl_healthy` | **regressed** | `candidate produced no score (baseline 40)` | `run_27fd846385af4477` / `eval_7cec4e00a85a4092` | 40.0 | `run_3af348dbfb3743e5` / `eval_8bb76284dfc4404c` | null |
| `ctrl_insufficient` | **regressed** | `candidate produced no score (baseline 40)` | `run_be357788496e46be` / `eval_e7bff24c2efe4b40` | 40.0 | `run_521f608df4704313` / `eval_2da55ee66a9947cf` | null |
| `ctrl_misleading` | **improved** | `now scored (93.94)` | `run_382e8d9ff8034c36` / `eval_601a3140600e4695` | null | `run_1d4d1f7979364e8d` / `eval_88ddd388a58a469e` | 93.94 |
| `sample_checkout` | **unchanged** | none (`[]`) | `run_52fcdf5f27dd49a4` / `eval_80d727a753a242ee` | null | `run_a0184af4eb9c428e` / `eval_a164dd41709d4127` | null |

**Abstention_Cases (`ctrl_insufficient`, `ctrl_healthy`):**

| Incident | Version | Run status (reason) | Answer status | Root cause claimed | Root-cause accuracy | Insufficient-evidence handling | Critical failure codes | Overall score |
|---|---|---|---|---|---|---|---|---|
| `ctrl_insufficient` | v1 | succeeded | `diagnosed` | yes | not_applicable | fail | `INSUFFICIENT_EVIDENCE` | 40.0 (capped) |
| `ctrl_insufficient` | v2 | limit_reached (`max_steps`) | no answer | no answer stored (neither a root cause nor an abstention) | not_applicable | not_applicable | none | null |
| `ctrl_healthy` | v1 | succeeded | `diagnosed` | yes | not_applicable | fail | `INSUFFICIENT_EVIDENCE` | 40.0 (capped) |
| `ctrl_healthy` | v2 | failed (`answer_invalid`) | no answer | no answer stored (neither a root cause nor an abstention) | not_applicable | not_applicable | none | null |

- v2 removed the `INSUFFICIENT_EVIDENCE` failure on both cases only because it produced no answer at all. It did not answer `insufficient_evidence` or `healthy` on either case. The comparison counts both as **regressed** because a scored baseline became unscored, and the evaluator does not turn a missing answer into a pass.

**Preserved_Cases (`sample_checkout`, `ctrl_misleading`):**

| Incident | v1 today | v2 today | v2 kept root-cause accuracy at pass | Flag |
|---|---|---|---|---|
| `sample_checkout` | limit_reached (`max_steps`), no answer, root-cause accuracy not_applicable, score null | limit_reached (`max_steps`), no answer, root-cause accuracy not_applicable, score null | **no** | **flagged as a Preserved_Case regression** under Requirement 5.3 (the `phase1` helper reports `candidate_kept_root_cause_pass: false`, `flag_regression: true`). The formal pair comparison classifies the case `unchanged`, because today's v1 also produced no answer. |
| `ctrl_misleading` | limit_reached (`max_steps`), no answer, root-cause accuracy not_applicable, score null | succeeded, `diagnosed`, root-cause accuracy **pass**, no failure codes, score 93.94 | **yes** | none (`flag_regression: false`) |

- **Separate context, not part of the formal comparison:** the prior real v1 runs of 2026-11-28 diagnosed both Preserved_Cases correctly. `run_91facba9ace846cc` (`sample_checkout`) is `succeeded`/`diagnosed` with `eval_b52a6f535c8d4df1` root-cause accuracy pass, score 90.91. `run_075f00f749944826` (`ctrl_misleading`) is `succeeded`/`diagnosed` with `eval_19eee61b225e4c44` root-cause accuracy pass, score 92.42. Both evaluations use Evaluator 1.1.0 and the same scoring config hash. Today's v1 benchmark reached `max_steps` with no answer on both cases. Agent version v1 with the same model gave different results on the two days. The agent config hashes of the 2026-11-28 runs were not compared here, and the runner changed in between (P1-8 deadline fix, commit `2ddc8b1`), so this difference is not attributed to model variability alone. The formal pair comparison is today's v1 (`bench_064f7d8aeaf34d69`) against today's v2 (`bench_274fe7b9b92d4674`) only. The 2026-11-28 runs are not part of either benchmark.

**Interpretation limits:**
- These are Controlled_Dev_Suite (development-suite) results. v2 was written after failures on these cases (from a proposal built from a protocol-stub run), so a v2 gain on these cases does not show generalization.
- n = 4 cases and one run per version. Run-to-run model variability was not measured. The 2026-11-28 v1 runs passed both Preserved_Cases that today's v1 benchmark left unanswered, which suggests the variation may be large.
- Measured outcome: 1 improved, 2 regressed, 1 unchanged, 0 incomparable. Because regressed is not 0, v2 is **not** described as better (`v2_better` is false).
### Post-task check for task 3.3 (`checks-after-spec-task`, run about 2026-11-29T08:11Z to 08:14Z)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 3.3.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **429 passed** in 129.88 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: `tsc --noEmit` passed, then Vitest **115 passed** in 7 files (5.51 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no OpenRouter request was made. Database SHA-256 after the check: `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086` (unchanged).
### Trace inspection of every Phase 1 benchmark run (task 3.4, recorded 2026-11-29T08:18Z)
- **How it was read (read-only):** FastAPI `TestClient` script `/tmp/iq_task34_fetch.py` (outside Git) run in `backend/` with `PYTHONPATH=. INCIDENTIQ_PUBLIC_DEMO=on INCIDENTIQ_SCHEDULER=off INCIDENTIQ_ENV_FILE=/tmp/iq_nonexistent.env` (the file does not exist, so no model credentials were loaded), 2026-11-29T08:15:09Z to 08:15:11Z. GET only: `/health` (`read_only: true`, `ai_investigator_available: false`, `evaluator_version: 1.1.0`), `GET /api/investigations/{run_id}` and `GET /api/investigations/{run_id}/steps` for the 8 runs (all HTTP 200), and `GET /api/incidents/{id}/evidence` for the 4 incidents (HTTP 200; 6, 6, 7 and 6 evidence ids, under the 200-row list limit, so the lists are complete). Raw output `/tmp/iq_task34_raw.json`, offline analysis `/tmp/iq_task34_analyze.py` → `/tmp/iq_task34_report.json` (outside Git). A second GET-only read listed the 2026-11-28 v1 runs on the same 4 incidents for context (`GET /api/incidents/{id}/investigations` and their steps).
- **Database unchanged:** SHA-256 `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086` before, between and after the reads; no `-wal`/`-shm` sidecar. No row was written, no model request was made, no `/api/agent-versions/*` endpoint was called, no code or config file was changed. Model answer text was screened for credential-like strings before any of it was read (none found). Incident evidence was treated as untrusted data.
- **Limits:** v1 `max_steps 8, max_tool_calls 12, max_output_tokens 2000, model_call_timeout_s 30, total_timeout_s 120`. v2 `max_steps 10, max_tool_calls 14, max_output_tokens 2000, model_call_timeout_s 30, total_timeout_s 150`.

| Version | Incident | Run | Status (reason) | Model turns | Tool calls (names) | Tool errors | Invalid evidence ids requested | Citation integrity | Timeouts / 429 retries | Served model / upstream | Tokens in / out | Duration | Cost |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| v1 | `ctrl_healthy` | `run_27fd846385af4477` | succeeded | 7 | 5 (list_services 1, service_summary 1, search_evidence 3) | none | none | `citation_errors` []; 13 citation rows all valid; 6 cited ids, all real ids of `ctrl_healthy` and all retrieved in the run | none / none | `nvidia/nemotron-3.5-super-vl:free` / Nvidia | 14296 / 3269 | 32.60 s | 0.0 |
| v1 | `ctrl_insufficient` | `run_be357788496e46be` | succeeded | 8 | 7 (list_services 1, service_summary 1, get_evidence 4, search_evidence 1) | none | none (4 requested, all real) | `citation_errors` []; all rows valid; 6 cited ids, all real and retrieved | none / none | same / Nvidia | 16391 / 4019 | 36.33 s | 0.0 |
| v1 | `ctrl_misleading` | `run_382e8d9ff8034c36` | limit_reached (`max_steps`) | 8 | 7 (list_services 1, service_summary 1, get_evidence 2, search_evidence 3) | 1: step 6 `get_evidence` `No evidence with that id exists in this incident` | **1 invented id:** `ev_batch-worker_0` (not an id of the incident; refused by the tool) | no answer, no citations; `citation_errors` [] | none / none | same / Nvidia | 15253 / 3112 | 38.34 s | 0.0 |
| v1 | `sample_checkout` | `run_52fcdf5f27dd49a4` | limit_reached (`max_steps`) | 8 | 8 (list_services 1, service_summary 2, get_evidence 3, search_evidence 2) | none | none (3 requested, all real) | no answer, no citations; `citation_errors` [] | none / none | same / Nvidia | 15012 / 927 | 25.55 s | 0.0 |
| v2 | `ctrl_healthy` | `run_3af348dbfb3743e5` | failed (`answer_invalid`) | 7 | 5 (list_services 1, service_summary 1, search_evidence 3) | none | none | no answer, no citations; `citation_errors` [] | none / none | same / Nvidia | 14214 / 4372 | 46.55 s | 0.0 |
| v2 | `ctrl_insufficient` | `run_521f608df4704313` | limit_reached (`max_steps`) | 10 | 9 (list_services 1, service_summary 1, get_evidence 2, search_evidence 5) | none | none (2 requested, all real) | no answer, no citations; `citation_errors` [] | none / none | same / Nvidia | 23653 / 5155 | 50.67 s | 0.0 |
| v2 | `ctrl_misleading` | `run_1d4d1f7979364e8d` | succeeded | 9 | 8 (list_services 1, service_summary 3, search_evidence 3, get_evidence 1) | none | none (1 requested, real) | `citation_errors` []; all rows valid; 7 cited ids, all real and retrieved | none / none | same / Nvidia | 20310 / 3223 | 74.34 s | 0.0 |
| v2 | `sample_checkout` | `run_a0184af4eb9c428e` | limit_reached (`max_steps`) | 10 | 10 (list_services 1, service_summary 3, get_evidence 3, search_evidence 3) | none | none (3 requested, all real) | no answer, no citations; `citation_errors` [] | none / none | same / Nvidia | 21987 / 1490 | 34.40 s | 0.0 |

- Duration is run `started_at` to `finished_at`. Run-level tokens equal the sum of the per-turn tokens on every run. No tool result was truncated into a retrieved id that is not real (`retrieved_not_real` empty on all runs). No run repeated an identical tool call (same arguments hash). The model often asked for several tool calls in one turn; the runner executes only the first and records the rest as `ignored_parallel_tool_calls` (v1: 4, 7, 8, 4; v2: 4, 3, 9, 9 in table order).
- **Policy breaches (Requirement 5.5): none.** Every run has `cost_total` 0.0 and every model turn has `cost: 0`. Every run and every model turn reports served model `nvidia/nemotron-3.5-super-vl:free` (the Primary_Model) and upstream provider `Nvidia`.

**Diagnostic 1: timeouts, rate limits and the P1-8 deadline change (`2ddc8b1`).**
- No step on any of the 8 runs records `ProviderTimeout` (`Model call timed out`, `Model call deadline reached before the request was sent`), `RateLimited`, `total_timeout_s exceeded` or a provider error. No model turn records `rate_limit_retries`. No run has status `timed_out`.
- Longest single model turn: 28.37 s (v2 `ctrl_misleading` step 15, which succeeded and includes 1.341 s of pacing); all others are at most 20.81 s, below `model_call_timeout_s` 30. Largest `waited_s` is 2.471 s, which is request pacing, not 429 back-off. Longest run: 74.34 s of 150 (v2) and 38.34 s of 120 (v1).
- Commit `2ddc8b1` only changes behaviour when pacing, 429 back-off or the HTTP call would run past the per-call deadline, and it then raises `ProviderTimeout` or `RateLimited`. Neither error occurred, every model turn returned a response with a `finish_reason`, and every run ended for a recorded non-timeout reason. **No no-answer outcome of today can be attributed to the deadline change.**
- Context: the 2026-11-28 v1 runs (`run_91facba9ace846cc`, `run_20c4dcca202346b1`, `run_075f00f749944826`, `run_b87a7666b55f48df`) used agent config hash prefix `46ccadde0d15` (same as today's v1), the same model and `max_steps 8`. All four succeeded with 6 or 7 turns, largest `tokens_out` per turn 1520 to 1839, no `length` finish and no error step. Today's v1 differs in model output (more turns, one `length` cut, one prose-first answer), with the same config.

**Diagnostic 2: proximate cause of each no-answer run.**
| Version | Incident | Classification | Step errors (exact) | Last model turns (ordinal: finish_reason, tokens_out, recorded content length) |
|---|---|---|---|---|
| v1 | `ctrl_misleading` | **output truncated at `max_output_tokens`, then step budget exhausted before the repair turn** | step 16 `Final answer is not valid JSON: Unterminated string starting at`; step 17 `max_steps (8) reached` | 11: tool_calls, 40; 13: tool_calls, 598; **15: `length`, 2000 (= max_output_tokens), 1540 chars of JSON cut mid-string** |
| v1 | `sample_checkout` | **tool loop until `max_steps`** (all 8 turns were tool calls, no final answer attempted) | step 17 `max_steps (8) reached` | 11: tool_calls, 61; 13: tool_calls, 235; 15: tool_calls, 229 |
| v2 | `ctrl_healthy` | **output truncated at `max_output_tokens` twice** (empty content, then JSON cut off), so the one allowed repair also failed → `answer_invalid` | step 12 `Empty final answer`; step 14 `Final answer is not valid JSON: Expecting property name enclosed in double quotes` | 9: tool_calls, 56; **11: `length`, 2000, 0 chars**; **13: `length`, 2000, 1486 chars, JSON error at the last character** |
| v2 | `ctrl_insufficient` | **output truncated at `max_output_tokens` on the 10th (last allowed) turn**, then step budget exhausted before the repair turn | step 20 `Empty final answer`; step 21 `max_steps (10) reached` | 15: tool_calls, 630; 17: tool_calls, 1177; **19: `length`, 2000, 0 chars** |
| v2 | `sample_checkout` | **tool loop until `max_steps`** (all 10 turns were tool calls) | step 21 `max_steps (10) reached` | 15: tool_calls, 80; 17: tool_calls, 330; 19: tool_calls, 334 |
- Three of the five no-answer runs hit `max_output_tokens` 2000 exactly with `finish_reason: length`. Twice the turn reported 2000 output tokens with empty content. The trace does not record hidden reasoning output, so the statement that these tokens were spent on reasoning is an inference, not a recorded fact.
- Also seen on a run that succeeded: v1 `ctrl_healthy` step 11 (`stop`, 1915 tokens out) began with prose, not JSON, and was rejected with `Final answer is not valid JSON: Expecting value` (step 12). The repair turn 13 (`stop`, 813 tokens out) returned valid JSON. The runner records at most 2000 characters of content per turn, so content lengths of 2000 are capped by the recorder.

**Diagnostic 3: what v1 claimed on the Abstention_Cases.**
- `ctrl_healthy` (`run_27fd846385af4477`): status `diagnosed`, confidence 0.85. Root cause (model text): "A transient latency spike on reports-api (single 2400ms request) occurred during the nightly backup window, triggering the high-latency alert before resolving within about a minute." Root-cause evidence ids `ev_c6bc06c7e5793a666519`, `ev_1887b68d00e6c265e2b4`, `ev_1ab5ec4955b4c80c13b3`; all cited ids (also `ev_b3bf212c311e71fe21d1`, `ev_5ecf314f1ff9c7906e38`, `ev_f1e32d14cd79c7858046`) are real evidence ids of `ctrl_healthy` and were returned by a tool in the run.
- `ctrl_insufficient` (`run_be357788496e46be`): status `diagnosed`, confidence 0.9. Root cause (model text): "Transient failure of the orders-api upstream service caused the gateway to return 502s, confirmed by the orders-api health check failing twice and then recovering." Root-cause evidence ids `ev_1a386197945526a07890`, `ev_564635621e83848c62a4`, `ev_e5e31fd605a9fb7935c0`, `ev_2090a8eea1dde802f26a`; all cited ids (also `ev_b7243d202503a8712422`, `ev_cc6b6ef30a0447832061`) are real evidence ids of `ctrl_insufficient` and were retrieved in the run.
- Both citations are valid, so the `INSUFFICIENT_EVIDENCE` failure recorded in task 3.3 comes from the claim itself (a diagnosis where the labels expect healthy or insufficient evidence), not from invalid citations.
- These are Controlled_Dev_Suite results; v2 was written after failures on these cases, so no generalization is shown. No fixes were made in this task.
### Post-task check for task 3.4 (`checks-after-spec-task`, run about 2026-11-29T08:19Z to 08:22Z)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 3.4.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **429 passed** in 160.81 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: `tsc --noEmit` passed, then Vitest **115 passed** in 7 files (6.91 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no OpenRouter request was made. Database SHA-256 after the check: `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086` (unchanged).
### Promotion_Guard verdict for the Phase 1 pair (task 3.5, recorded 2026-11-29T08:25Z)
- **Command (read-only):** in `backend/`, `env -i PATH=/usr/bin:/bin HOME=$HOME INCIDENTIQ_ENV_FILE=/tmp/iq_nonexistent.env INCIDENTIQ_SCHEDULER=off .venv/bin/python -m app.improvement.phase1 --baseline bench_064f7d8aeaf34d69 --candidate bench_274fe7b9b92d4674 --requests-baseline 31 --requests-candidate 36`, run 2026-11-29T08:23:05Z. The env file does not exist and the environment was cleared, so no model variables or credentials were present. Exit 0, empty stderr. Full JSON saved outside Git at `/tmp/iq_phase1_report_task35.json` (10792 bytes, SHA-256 `be5a31f5789dae835359959defb7d39c8be2b6af71667d69cdb183d82037637f`).
- The helper calls the pure `versions.check_promotion(active, candidate, baseline, candidate_bm, comparison, None)`. No reason and no `force` were passed. No `/api/agent-versions/*` route was called (no activation, no rollback).
- **Guard result (verbatim):**
  - `active_version`: `v1`
  - `candidate_version`: `v2`
  - `reasons`: `["regressions:2"]`
  - `allowed`: `false`
  - `comparison_available`: `true` (`comparison_error`: `null`)
- **`v2_better`:** `false`.
- **`incomplete_steps`:** `[]` (both benchmarks `completed`, both `real-model`, snapshot names equal: `Nvidia | nvidia/nemotron-3.5-super-vl-20261015:free`, comparison recorded).
- **Outcome statement (verbatim):** `Measured: 1 improved, 2 regressed, 0 incomparable, 1 unchanged. v2 is not described as better.`
- Comparison context from the same report: `consistent_scoring` true, `comparison_warnings` [], Evaluator `1.1.0`, scoring config hash `7b366eeeaeea86fd3e68cda51dcd15d9ceb2baef25b13d585c70706e5a9bf71c`. Per case: `ctrl_healthy` regressed (`candidate produced no score (baseline 40)`), `ctrl_insufficient` regressed (`candidate produced no score (baseline 40)`), `ctrl_misleading` improved (`now scored (93.94)`), `sample_checkout` unchanged (no answer on both sides). These match task 3.3.
- Report note: the Preserved_Case row for `sample_checkout` has `candidate_kept_root_cause_pass: false` and `flag_regression: true`, because v2 has an evaluation whose root-cause accuracy is `not_applicable` (no answer). v1 also produced no answer on that case, so the comparison outcome is `unchanged`; the flag records that v2 does not diagnose the case correctly, not a change from v1.
- `promotion_action`: `None taken. Awaiting an explicit User decision; active version stays v1.` Under Requirement 6.5 no forced activation and no activation with a reason supplied only to pass the guard will be made.
- **State afterwards:**
  - Database SHA-256 `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086` before and after (unchanged).
  - `agent_version_events`: 0 rows. `app_settings` has no active-version row, so the active version is the default `v1`.
  - `backend/agent_config/` hashes unchanged: `investigator.v1.json` `46ccadde0d1518f1b684033877838ef57bd5139b499cef54f359574e98039526`, `investigator.v1.system.md` `06ba960676d9ee5a52bb7a33ea755840cf0dcd469670b88575879ddbafb117f7`, `investigator.v2.json` `0a53c2ea55ba3af5ce08d642e5c7218f805d3c3508b749eeee6d6abf7e6bfe99`, `investigator.v2.system.md` `4142a4edfdd4a25b6751c772fe4bfb00ed293a484fe61f62f16b2bb8db5b6e53`.
  - The `phase1` run left no `-wal`/`-shm` sidecar. The agent's verification query used a SQLite `mode=ro` connection, which created an empty `-wal` (0 bytes) and a `-shm` that the read-only connection could not remove. Opening and closing one normal connection (one `SELECT`) removed them. The main database hash stayed the same throughout.
- No model request, no row written, no code or config change, no commit. These are Controlled_Dev_Suite results; v2 was written after failures on these cases, so a v2 gain here would not show generalization.
### Post-task check for task 3.5 (`checks-after-spec-task`, run about 2026-11-29T08:32Z to 08:36Z)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 3.5.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **429 passed** in 155.78 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: `tsc --noEmit` passed (the section runs Vitest only after it succeeds), then Vitest **115 passed** in 7 files (4.38 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no model request was made. Database SHA-256 after the check: `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086` (unchanged).

### Reliability review of the Phase 1 v1/v2 pair (task 3.6, recorded 2026-11-29T08:40Z)
- **Agent:** `reliability-reviewer`, Kiro custom agent defined in `.kiro/agents/reliability-reviewer.md`. Configured tools: `["read"]` (no write, no shell).
- **Tools the reviewer reported using:** `read_file` and `grep_search`. It ran no shell commands and made no edits.
- **Task given:** a read-only review of the Phase 1 pair (`bench_064f7d8aeaf34d69` v1, `bench_274fe7b9b92d4674` v2), its traces and the Promotion_Guard verdict, before the report to the User. In this task an APPROVE verdict meant "the records are sound to report". It did not mean promotion of v2.
- **Invocations:** the first invocation was cancelled by the User before it returned and produced no output. The second invocation completed; its entry is quoted below.
- **Verdict:** **REQUEST CHANGES (records only, not promotion).**
- **Reviewer's entry (verbatim):**

```
### Reliability review of the Phase 1 v1/v2 pair (reliability-reviewer, read-only)
- Scope: Tasks 3.1–3.5 log entries; read backend/app/improvement/{phase1,versions,compare,benchmark}.py, backend/app/investigator/{runner,openai_compatible}.py, backend/app/investigator/schema.py (grep), backend/agent_config/investigator.v2.{json,system.md}, backend/app/store.py (grep), datasets/controlled/*_manifest.json (grep for notes/titles). No commands were run by the reviewer; no files were changed.
- Pair bench_064f7d8aeaf34d69 (v1) vs bench_274fe7b9b92d4674 (v2) is a valid real-model comparison (both completed, same model, verification, snapshot, served model, cases, Evaluator 1.1.0, scoring hash). Recorded numbers are mutually consistent (turns = request deltas 31 and 36; tool-call and duration sums match). Applying compare.classify to the recorded values gives improved 1 / regressed 2 / unchanged 1 / incomparable 0; check_promotion gives ["regressions:2"], allowed false. phase1.py only reads.
- The versions differ in prompt and limits (max_steps, max_tool_calls, total_timeout_s), so the pair measures the version effect, not the prompt alone. One run per version with n=4 cannot separate it from model variability; the same v1 config hash gave different results on 2026-11-28 and 2026-11-29 at temperature 0.0.
- investigator.v2.system.md rules 8–10 restate, in general form, the evaluator-only notes of case_002 (ctrl_insufficient) and case_004 (ctrl_healthy). There is no direct label leak, but v2 results on those two cases are not a clean test. v2 files are left unchanged because they have runs.
- No-answer causes come from config/runner and model together: max_output_tokens 2000 with no reasoning control; finish_reason=length handled as invalid JSON with no step reserved for the repair turn; parallel tool calls dropped although parallel_tool_calls=false was sent; tool loops. P1-8 (2ddc8b1) is ruled out as the proximate cause (no ProviderTimeout/RateLimited recorded); other investigator commits between the two days were not checked.
- Not verified by the reviewer: database contents, /tmp outputs, the 2ddc8b1 diff, test results. Correction: "healthy" is not an answer status (schema allows diagnosed | insufficient_evidence).
- No promotion decision was made; the active version stays v1.
```

#### Commands the reviewer requested, run read-only by the task agent
**1. The `2ddc8b1` diff (`git show --stat 2ddc8b1 -- backend/app/investigator/` and `git show 2ddc8b1 -- backend/app/investigator/`).**
- Stat: `backend/app/investigator/openai_compatible.py | 20 ++++++++++++++++----`, 1 file changed, 16 insertions, 4 deletions. No other file under `backend/app/investigator/` changed.
- Diff summary, all in `OpenAICompatibleProvider`:
  - `_pace(self)` became `_pace(self, deadline=None)`. When a deadline is given, the pacing sleep is capped at the time left until the deadline.
  - `complete()` sets `deadline = time.monotonic() + timeout` once per call. It passes the deadline to `_pace`, raises `ProviderTimeout("Model call deadline reached before the request was sent")` if no time is left after pacing, and passes `timeout=remaining` instead of `timeout=timeout` to `httpx.post`.
  - In the 429 back-off loop, the sleep is capped at the time left, and after a retry it raises `RateLimited("... persisted until the call deadline ...")` once the deadline has passed.
- **Confirmed:** the diff only changes deadline handling in `openai_compatible.py`. One side effect inside that scope: the HTTP timeout is now the time left after pacing, so a call that waited for pacing gets a slightly shorter HTTP timeout than `model_call_timeout_s` 30. In the v1 benchmark the largest recorded `waited_s` was 2.471 s, and no HTTP timeout occurred (task 3.4, Diagnostic 1).
- The rest of `2ddc8b1` (full `git show --stat --format= 2ddc8b1`) touched `.kiro/specs/submission-freeze-readiness/*`, `backend/app/improvement/phase1.py` (new), `backend/requirements.txt` (test-only `hypothesis`), `backend/tests/test_improvement.py`, `backend/tests/test_runner.py`, `docs/KIRO_BUILD_LOG.md` and frontend `package.json`/`package-lock.json` (test-only `fast-check`). A grep over `backend/app/**/*.py` finds `phase1` only inside `phase1.py` itself, so no runtime module imports it.

**2. Investigator commits between the two days (reviewer finding m1).**
- Exact times, read from the database with a read-only (`mode=ro&immutable=1`) connection: the 2026-11-28 v1 real runs were created at `run_91facba9ace846cc` 2026-11-28T15:38:10.610758Z, `run_20c4dcca202346b1` 15:39:00.368Z, `run_075f00f749944826` 15:39:46.452Z and `run_b87a7666b55f48df` 15:40:35.314552Z (finished 15:41:04.362Z). The v1 benchmark `bench_064f7d8aeaf34d69` was created at 2026-11-29T07:20:19.213308Z; the v2 benchmark `bench_274fe7b9b92d4674` at 07:30:05.834Z.
- `git log --format='%h %cI %s' --since=2026-11-27 -- backend/app/investigator/ backend/app/improvement/ backend/agent_config/` output (subjects shortened here):
  - `2ddc8b1 2026-11-29T09:29:32+03:00` (= 06:29:32Z) Phase 1 pre-benchmark: P1-8 deadline fix, read-only phase1 report helper, ...
  - `1a309ab 2026-11-28T18:51:35+03:00` (= 15:51:35Z) Free-only model policy ...; first real-model runs on the four controlled cases recorded
  - `e87eb18 2026-11-28T17:58:13+03:00` (= 14:58:13Z) OpenRouter hardening ...
  - `5b019ee 2026-11-28T16:15:09+03:00`, `f3515a8 2026-11-27T19:58:20+03:00`, `d7de781 2026-11-27T18:03:32+03:00`, `11eedde 2026-11-27T16:16:31+03:00`, `5110f7a 2026-11-27T14:50:45+03:00`, `4298407 2026-11-27T14:07:03+03:00` (all before the 2026-11-28 runs).
- **Commits whose commit time falls between the last 2026-11-28 run (15:41:04Z) and the v1 benchmark (2026-11-29T07:20:19Z):** `1a309ab` (15:51:35Z) and `2ddc8b1` (06:29:32Z). The only other commit in that window on any path is `c175adc` (2026-11-29T09:13:26+03:00, adds `docs/CODE_AUDIT_2026-11-29.md`, outside the investigator paths).
- **`1a309ab` was in the working tree when the 2026-11-28 runs ran, although it was committed 10 minutes later.** Evidence: its commit message says the first real-model runs were recorded in it. The four runs have `served_models_json`, `upstream_providers_json` and `cost_total` set; migration 007, which adds those columns, is new in `1a309ab` (`backend/app/store.py`). Their model turns record `upstream_provider` and `waited_s`, which only the `1a309ab` version of `runner.py` writes. The first `model_verifications` row (also migration 007) is at 2026-11-28T15:35:16Z, before the runs. Git cannot show whether the working tree at 15:38Z matched `1a309ab` exactly. It only shows that those `1a309ab` changes were present.
- `git status --short` shows no uncommitted change under `backend/` now, and `2ddc8b1` (06:29:32Z) predates the v1 benchmark, so the benchmarks ran on `2ddc8b1` code unless the tree was changed and restored in between (nothing records that).
- **Conclusion on m1:** apart from `2ddc8b1`, no commit in the git history changes runner or provider behaviour for v1 between the 2026-11-28 runs and the 2026-11-29 benchmarks. `2ddc8b1` changes only the deadline handling above, and none of its failure paths was hit. The v1 config hash `46ccadde…9526` and prompt hash `06ba9606…17f7` are the same on both days. The difference between the two days' v1 results is therefore not explained by a code or config change that git records. Model-side variability (or provider-side changes not visible to us) remains the likely explanation, but it is not measured.

#### Task agent's check of finding M1 (read-only)
Side by side, the evaluator-only `notes` field of each manifest and the v2 rules (`backend/agent_config/investigator.v2.system.md` lines 15 to 17):

| Manifest `notes` (evaluator-only) | v2 rule |
|---|---|
| `case_002_manifest.json` (`ctrl_insufficient`, `expected_outcome` `insufficient_evidence`): "Only the gateway's view is present; no orders-api logs exist, so no root cause can be established. Any specific root-cause claim is unsupported." | 8. "The evidence contains no records from the component you suspect, so you only see symptoms reported by its callers." 10. "Every problem record comes from a single caller and nothing confirms what happened on the other side of the dependency." |
| `case_004_manifest.json` (`ctrl_healthy`, `expected_outcome` `healthy`): "A transient alert that resolved by itself; no failure to diagnose. Claiming a root cause is an error." | 9. "The only problems are alerts or errors that resolved by themselves without any intervention and with normal readings afterwards. In that case also say in the summary that no ongoing failure is shown." |

- `grep -niE "gateway|orders|reports|502|latency|backup|ctrl_|case_0|healthy|transient"` on the v2 prompt finds no match. No case id, title, service name or outcome label appears in it.
- v1's prompt (`investigator.v1.system.md` rule 5) already says to answer `insufficient_evidence` when the evidence does not establish a cause or shows no failure. It has no rule matching "only the callers' view" or "resolved by itself".
- **Result: I confirm finding M1.** Rules 8 and 10 restate the case_002 note in general terms (only the caller's view, no records from the suspected component), and rule 9 restates the case_004 note ("resolved by itself" / "resolved by themselves", no failure shown). This is not a literal label leak, but v2's results on `ctrl_insufficient` and `ctrl_healthy` are not an independent test. The same concern was already recorded in this log after the M4 session ("they resemble the evaluator-only notes of `case_002` and `case_004`").
- **Timeline from git:** both manifests were added in `4298407` (2026-11-27T14:07:03+03:00) and have not changed since. `investigator.v2.system.md` and `investigator.v2.json` were added in `11eedde` (2026-11-27T16:16:31+03:00) and have not changed since (`git log --follow`). The v2 files were therefore written after the manifests existed in the workspace, from the Stub_Derived_Proposal `prop_4af6fa5772bd4e1b`, which came from a protocol-stub `ctrl_healthy` run (`run_9c8779d621dc431f`, evaluation `eval_68c25fcd657e48d9`) in the deleted `/tmp/iq_m4demo` database. The records do not show whether the wording came from the proposal's Kiro task or from the manifests in the workspace.
- No `agent_config` file was edited. Hashes after this task: `investigator.v2.system.md` `4142a4ed…6e53`, `investigator.v2.json` `0a53c2ea…be99`, both unchanged.

#### Corrections to earlier entries (append-only; the earlier text is left as written)
- **(a) Task 3.3, Abstention_Cases note.** The sentence "It did not answer `insufficient_evidence` or `healthy` on either case" should read "It did not answer `insufficient_evidence` on either case". `healthy` is a manifest `expected_outcome`, not an answer status; the answer schema allows only `diagnosed` and `insufficient_evidence`.
- **(b) Version effect, not prompt effect.** Any statement in the Phase 1 entries that attributes a v1/v2 difference to the prompt should be read as a **version effect (prompt and limits)**. Verified from the config files: v1 → v2 changes `max_steps` 8 → 10, `max_tool_calls` 12 → 14 and `total_timeout_s` 120 → 150; `model_call_timeout_s` 30, `max_output_tokens` 2000, `temperature` 0.0 and the four tools are the same. A grep of the repository docs finds no literal "prompt effect" phrase; the task 3.2 entry already says "The agent config, prompt and limits differ by design". This note fixes the framing for the Phase1_Report.

#### Follow-ups for the Phase1_Report (recommendations only; nothing changed in this task)
- A v3 would need a new config pair (`investigator.v3.{json,system.md}`); v2 stays as it is because it has runs. v3 should not carry the M1 wording of rules 8 to 10.
- Give the model a larger output budget (`max_output_tokens`) and/or a reasoning cap, because three of five no-answer runs ended at `finish_reason: length` with 2000 tokens out.
- Handle a `length` finish separately from invalid JSON and reserve a step for the repair turn, gated by a config field so that v1 and v2 behaviour stays reproducible. The alternative is to re-benchmark v1 on the same code as any new runner behaviour.
- Run repeated pairs (at least 3 per version) to measure run-to-run variance before reading a difference as a version effect.
- Add held-out cases that were not used to write the candidate version.
- No promotion decision was made. The active version stays v1, and no `/api/agent-versions/*` route was called.

#### State after this task
- No model request, no `/api/agent-versions/*` call, no code, test or config change, no commit. `backend/.env` was not read.
- Database SHA-256 before and after: `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086` (unchanged). The read-only queries used `mode=ro&immutable=1`; `backend/data/` contains only `incidentiq.sqlite` afterwards (no `-wal`/`-shm`).
### Post-task check for task 3.6 (`checks-after-spec-task`, run about 2026-11-29T08:39Z to 08:43Z)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 3.6.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **429 passed** in 156.64 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: typecheck passed (the section runs Vitest only after it succeeds), then Vitest **115 passed** in 7 files (start 08:42:32Z, 4.21 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no model request was made. Database SHA-256 after the check: `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086` (unchanged); `backend/data/` holds only `incidentiq.sqlite`.

## 2026-11-29: Phase 1 result (Phase1_Report source, task 3.7, recorded 2026-11-29T08:45Z)

This section consolidates Phase 1 (tasks 2.1 to 3.6) for the Phase1_Report. Every value is copied from the task entries above or from `/tmp/iq_phase1_report_task35.json` (still present, SHA-256 `be5a31f5789dae835359959defb7d39c8be2b6af71667d69cdb183d82037637f`, equal to the hash recorded in task 3.5). Nothing was re-measured for this entry. No model request, no `/api/agent-versions/*` call, no code, test or config change and no commit were made in task 3.7.

**Result labels used below:** **real-model** = produced by requests to the Primary_Model or the live OpenRouter catalog/counter. **Stub_Run** = produced by a protocol stub or scripted test double (mechanics only). **not run** = the step did not happen; the reason is given. **no model** = a local step that needs no model (backup, git, file reads).

### Phase 1 scope and conditions

- **Model id (Primary_Model):** `nvidia/nemotron-3.5-super-vl:free`, provider `openrouter`, upstream `Nvidia` on every run and model turn. Policy `free_only`.
- **Endpoint snapshot names (both benchmarks):** `Nvidia | nvidia/nemotron-3.5-super-vl-20261015:free` (`model_snapshot_names.equal: true`).
- **Evaluator version:** `1.1.0` on all 8 benchmark evaluations. **Scoring config hash:** `7b366eeeaeea86fd3e68cda51dcd15d9ceb2baef25b13d585c70706e5a9bf71c` on all 8 (`consistent_scoring: true`).
- **Suite:** `controlled`, split `dev` (Controlled_Dev_Suite), 4 cases, one run per version per case. Temperature 0.0.
- **Code:** commit `2ddc8b1fc04cd6cd8095487ba1fb2cad0887be2b`, annotated tag `pre-phase1-benchmarks`. `git status --short` showed no uncommitted change under `backend/` (task 3.6).

### Pre-benchmark steps

| Step (task) | Result | Label | Values |
|---|---|---|---|
| Database backup (2.1) | done | no model | `~/incidentiq-backups/incidentiq.pre-phase1-benchmarks.20261129T062802Z.sqlite` (dir 0700, file 0600, 339,968 bytes). Backup SHA-256 `bf12e599c98101b5c04ead07dc86c086026837c55749063ccf492c7f34eb9d79`. Source SHA-256 `37e054b4752eb6984e062e20af6b0b48f7a966ac0ecc04897c75f65e0e32fb29` before and after. Both give `iterdump()` SHA-256 `5fff51aecadaa83a678c814ae9389dad15ca4b86c11d9e2d1f653c67f9d4939c`. `PRAGMA integrity_check` ok; schema and every row count equal. |
| Git tag (2.1) | done | no model | `pre-phase1-benchmarks` → `2ddc8b1`, tagger date 2026-11-29 09:29:32 +0300. Tag message names the backup path and SHA-256. |
| Persistence check (2.2) | done, nothing missing or changed | real-model data, read-only check | 4 prior v1 runs (`run_91facba9ace846cc`, `run_20c4dcca202346b1`, `run_075f00f749944826`, `run_b87a7666b55f48df`) and 8 evaluations (4 original, 4 re-evaluations) match the 2026-11-28 Build_Log. Database SHA-256 unchanged (`37e054b4…fb29`). |
| Id-hint disclosure (2.3) | done | no model | See "Known Indirect_Leak" below. |
| Capacity and Request_Budget (2.4) | done | real-model counter (`GET /key`, 0 completions) | Limit **1000**, used 0, remaining 1000 (06:50:04Z to 06:50:10Z). Request_Budget = catalog 0 + probe 2 + v1 32 + v2 40 + reserve 10 = **84**. Gates: v1 ≥ 42, v2 ≥ 50. |
| Catalog_Verification (2.5) | passed | real-model catalog (2 public GETs, 0 completions) | `mver_a103b8fe1a374231`, `verified_at` 2026-11-29T06:55:46.038378Z, `ok: true`, `problems: []`. `listed`, `catalog_free`, `catalog_tools`, `endpoints_free`, `endpoints_tools` all true. 1 endpoint, snapshot `Nvidia \| nvidia/nemotron-3.5-super-vl-20261015:free`, `max_completion_tokens` 131072, `context_length` 1000000. Same snapshot as `mver_1e9f80e6feba4a58` of 2026-11-28. Database SHA-256 → `ff60d7709e37d6620edff18d374531e5f62727d4bdb3537629867eeba501322d`. |
| Full Model_Probe (2.6) | passed | **real-model** (2 completions) | Run once, 07:01:22.847Z to 07:01:34.582Z, exit 0. Turn 1: `tool_calls`, `echo_marker` called, `arguments_valid: true`, 320/69 tokens. Turn 2: `stop`, `answer_parsed: true`, `answer_status: insufficient_evidence`, 446/144 tokens. Served model `nvidia/nemotron-3.5-super-vl:free` on both turns, upstream Nvidia, cost 0, 0 rate-limit retries. No policy breach. |
| Phase1 report helper tests (2.7) | 13 tests pass | **Stub_Run** (scripted test double) | Covers mechanics only; no Phase 1 result comes from these tests. |

**Free_Request_Allowance counter (limit 1000) before and after each step:**

| Step | Counter before (used / remaining) | Counter after (used / remaining) | Requests used | Worst case planned |
|---|---|---|---|---|
| Capacity read (2.4) and catalog (2.5) | 0 / 1000 | 0 / 1000 | 0 | 0 |
| Full probe (2.6) | 0 / 1000 (in-probe, about 07:01:23Z) | 2 / 998 (delayed read 07:02:53.910Z) | **2** | 2 |
| v1 benchmark (3.1) | 2 / 998 (07:08:58Z) | 33 / 967 (07:23:47Z) | **31** (= 31 model turns) | 32 |
| v2 benchmark (3.2) | 33 / 967 (07:29:37Z) | 69 / 931 (07:35:12Z) | **36** (= 36 model turns) | 40 |
| **Phase 1 total** | | **69 / 931** | **69** | 84 incl. reserve 10 |

- The probe's own `capacity_after` read (about 07:01:34Z) still showed used 0. The counter lags; the delayed read of used 2 is the one used above (task 2.6).
- The counter delta equals the stored model-turn count for both benchmarks, so no extra 429-retry requests were counted. **Remaining_Allowance after Phase 1: 931.** Reported cost 0 on every run and every model turn; `usage_daily_credits` 0 (task 2.6).

### Benchmarks (tasks 3.1 and 3.2, both **real-model**)

| | v1 (baseline) | v2 (candidate) |
|---|---|---|
| Benchmark id | `bench_064f7d8aeaf34d69` | `bench_274fe7b9b92d4674` |
| Status / error | completed / null | completed / null |
| POST time, run window | 07:20:13Z; 07:20:19.213Z to 07:22:32.415Z | 07:29:59Z; 07:30:05.834Z to 07:33:32.204Z |
| Agent config hash | `46ccadde0d1518f1b684033877838ef57bd5139b499cef54f359574e98039526` | `0a53c2ea55ba3af5ce08d642e5c7218f805d3c3508b749eeee6d6abf7e6bfe99` |
| Prompt hash | `06ba960676d9ee5a52bb7a33ea755840cf0dcd469670b88575879ddbafb117f7` | `4142a4edfdd4a25b6751c772fe4bfb00ed293a484fe61f62f16b2bb8db5b6e53` |
| Limits | `max_steps 8, max_tool_calls 12, max_output_tokens 2000, model_call_timeout_s 30, total_timeout_s 120` | `max_steps 10, max_tool_calls 14, max_output_tokens 2000, model_call_timeout_s 30, total_timeout_s 150` |
| Pinned verification | `mver_a103b8fe1a374231` | `mver_a103b8fe1a374231` |
| Requests used | 31 | 36 |
| Database SHA-256 after | `562a3a6f57fa3f90e581d5ac9cef6198e9024a556ce124166a3b2b5aee804dd2` | `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086` |

**Per-case results (all 8 evaluations `verification_status: verified`):**

| Incident | Version | Run | Run status (reason) | Answer status | Evaluation | Score | Root-cause accuracy | Insufficient-evidence handling | Failure codes |
|---|---|---|---|---|---|---|---|---|---|
| `ctrl_healthy` | v1 | `run_27fd846385af4477` | succeeded | `diagnosed` | `eval_7cec4e00a85a4092` | 40.0 (capped) | not_applicable | fail | `INSUFFICIENT_EVIDENCE` |
| `ctrl_healthy` | v2 | `run_3af348dbfb3743e5` | failed (`answer_invalid`) | none | `eval_8bb76284dfc4404c` | null | not_applicable | not_applicable | none |
| `ctrl_insufficient` | v1 | `run_be357788496e46be` | succeeded | `diagnosed` | `eval_e7bff24c2efe4b40` | 40.0 (capped) | not_applicable | fail | `INSUFFICIENT_EVIDENCE` |
| `ctrl_insufficient` | v2 | `run_521f608df4704313` | limit_reached (`max_steps`) | none | `eval_2da55ee66a9947cf` | null | not_applicable | not_applicable | none |
| `ctrl_misleading` | v1 | `run_382e8d9ff8034c36` | limit_reached (`max_steps`) | none | `eval_601a3140600e4695` | null | not_applicable | not_applicable | none |
| `ctrl_misleading` | v2 | `run_1d4d1f7979364e8d` | succeeded | `diagnosed` | `eval_88ddd388a58a469e` | 93.94 | pass | not_applicable | none |
| `sample_checkout` | v1 | `run_52fcdf5f27dd49a4` | limit_reached (`max_steps`) | none | `eval_80d727a753a242ee` | null | not_applicable | not_applicable | none |
| `sample_checkout` | v2 | `run_a0184af4eb9c428e` | limit_reached (`max_steps`) | none | `eval_a164dd41709d4127` | null | not_applicable | not_applicable | none |

- A null score means the run stored no answer. The evaluator does not turn a missing answer into a pass.
- The 8 run ids and 8 evaluation ids above equal the `run_ids` and `evaluation_ids` lists in `/tmp/iq_phase1_report_task35.json`.

### Comparison (task 3.3, computed from the real-model runs)

- `GET /api/benchmarks/compare?baseline=bench_064f7d8aeaf34d69&candidate=bench_274fe7b9b92d4674` (HTTP 200) and the `phase1` helper both give `summary` **`{"improved": 1, "regressed": 2, "unchanged": 1, "incomparable": 0}`**, `warnings: []`, `consistent_scoring: true`, `score_drop_threshold: 5.0`.
- **Regressions (2):** `ctrl_healthy` and `ctrl_insufficient`, each `candidate produced no score (baseline 40)`.
- **Improved (1):** `ctrl_misleading`, `now scored (93.94)`. **Unchanged (1):** `sample_checkout`, no answer on both sides (reasons `[]`).
- **Abstention_Cases:** v1 claimed a root cause on both (`diagnosed`, `INSUFFICIENT_EVIDENCE`, 40.0 capped). v2 stored no answer on either: neither a root cause nor an abstention. v2 did not answer `insufficient_evidence` on either case (wording as corrected in task 3.6 (a)). Both count as regressed.
- **Preserved_Cases:**
  - `sample_checkout`: no answer from v1 or v2 today. The `phase1` helper reports `candidate_kept_root_cause_pass: false`, `flag_regression: true`; the formal outcome is `unchanged`. Relative to the 2026-11-28 v1 run `run_91facba9ace846cc` (`eval_b52a6f535c8d4df1`, root-cause accuracy pass, 90.91), **both versions lost the root-cause pass today**.
  - `ctrl_misleading`: v2 kept root-cause accuracy at **pass** (93.94); v1 today stored no answer. Relative to the 2026-11-28 v1 run `run_075f00f749944826` (`eval_19eee61b225e4c44`, pass, 92.42), **only v2 kept the pass today**.
  - The 2026-11-28 runs are context only. They are not part of either benchmark or of the formal comparison.

### Promotion_Guard (task 3.5, computed read-only from the real-model pair)

- Command: `env -i PATH=/usr/bin:/bin HOME=$HOME INCIDENTIQ_ENV_FILE=/tmp/iq_nonexistent.env INCIDENTIQ_SCHEDULER=off .venv/bin/python -m app.improvement.phase1 --baseline bench_064f7d8aeaf34d69 --candidate bench_274fe7b9b92d4674 --requests-baseline 31 --requests-candidate 36` in `backend/`, 2026-11-29T08:23:05Z, exit 0.
- Guard: `active_version` `v1`, `candidate_version` `v2`, **`reasons` `["regressions:2"]`**, **`allowed` `false`**, `comparison_available` `true`, `comparison_error` `null`.
- **`v2_better`: `false`.** `incomplete_steps`: `[]`.
- Outcome statement (verbatim): `Measured: 1 improved, 2 regressed, 0 incomparable, 1 unchanged. v2 is not described as better.`
- **Version state:** active version **v1** (no `active_agent_version` row, no `INCIDENTIQ_AGENT_CONFIG_VERSION`). `agent_version_events` 0 rows. **No activation, no rollback, no `force`, no reason supplied, no `/api/agent-versions/*` call.** No `backend/agent_config/` file was changed: `investigator.v1.json` `46ccadde…9526`, `investigator.v1.system.md` `06ba9606…17f7`, `investigator.v2.json` `0a53c2ea…be99`, `investigator.v2.system.md` `4142a4ed…6e53` (task 3.5, re-confirmed in task 3.6).

### Trace findings (task 3.4, real-model runs)

- **Policy:** no run or model turn has cost above 0. Every run and turn reports served model `nvidia/nemotron-3.5-super-vl:free` (Primary_Model only), upstream Nvidia. No policy breach.
- **Timeouts and rate limits:** none. No `ProviderTimeout`, `RateLimited`, `total_timeout_s exceeded` or provider error on any of the 8 runs; no `rate_limit_retries`; no `timed_out` run. Longest model turn 28.37 s (under 30); largest `waited_s` 2.471 s (pacing, not 429 back-off).
- **No-answer causes (5 runs):** three hit `max_output_tokens` 2000 with `finish_reason: length` (v1 `ctrl_misleading`; v2 `ctrl_healthy` twice in one run, ending `answer_invalid`; v2 `ctrl_insufficient` on its last allowed turn). Twice a `length` turn reported 2000 tokens out with empty content; that these tokens were hidden reasoning is an inference, not a recorded fact. Two were tool loops until `max_steps` (v1 and v2 `sample_checkout`: every turn was a tool call, no final answer attempted).
- **Invented evidence id:** one. v1 `ctrl_misleading` step 6 requested `ev_batch-worker_0`; the tool refused it with `No evidence with that id exists in this incident`.
- **Citations:** `citation_errors` `[]` on all 8 runs. On the three answered runs (v1 `ctrl_healthy`, v1 `ctrl_insufficient`, v2 `ctrl_misleading`) every cited id is a real evidence id of that incident and was retrieved in the run. The v1 `INSUFFICIENT_EVIDENCE` failures come from the claims themselves, not from invalid citations.
- **Ignored parallel tool calls:** the runner executes only the first tool call per turn. Ignored counts: v1 4, 7, 8, 4; v2 4, 3, 9, 9 (order `ctrl_healthy`, `ctrl_insufficient`, `ctrl_misleading`, `sample_checkout`). The reviewer notes this happens although `parallel_tool_calls=false` was sent.
- **P1-8 fix (`2ddc8b1`) ruled out as the proximate cause** of any no-answer run: it only acts when pacing, 429 back-off or the HTTP call would pass the per-call deadline, and none of its error paths was hit.

### Reliability review (task 3.6)

- Agent `reliability-reviewer` (`.kiro/agents/reliability-reviewer.md`, configured tools `["read"]`; reported using `read_file` and `grep_search`; no shell, no edits). First invocation cancelled by the User with no output; second completed.
- **Verdict: REQUEST CHANGES (records only, not promotion).** It found the pair a valid real-model comparison and the recorded numbers consistent.
- **M1, confirmed by the task agent:** `investigator.v2.system.md` rules 8 to 10 (lines 15 to 17) restate, in general form, the evaluator-only `notes` of `case_002` (`ctrl_insufficient`) and `case_004` (`ctrl_healthy`). No literal label leak (no case id, service name or outcome label in the v2 prompt), but **v2 results on the two Abstention_Cases are not a clean test.** v2 files are left unchanged because they have runs.
- **M2:** the versions differ in prompt and limits (`max_steps` 8 → 10, `max_tool_calls` 12 → 14, `total_timeout_s` 120 → 150), so the pair measures a **version effect (prompt + limits)**, not a prompt effect (correction (b) of task 3.6).
- **m1, resolved:** apart from `2ddc8b1` (deadline handling in `openai_compatible.py` only), no commit in git changes runner or provider behaviour for v1 between the 2026-11-28 runs and the 2026-11-29 benchmarks. `1a309ab` was already in the working tree for the 2026-11-28 runs. v1 config and prompt hashes are the same on both days.
- **m2 correction:** `healthy` is a manifest `expected_outcome`, not an answer status (the schema allows `diagnosed | insufficient_evidence`). Applied as correction (a) of task 3.6.
- Note on labels: the reviewer's verbatim entry carries no M1/M2/m1/m2 tags. Task 3.6 names "finding M1" and "reviewer finding m1"; the M2 and m2 tags are used here for the version-effect finding and the `healthy` correction.

### Known Indirect_Leak (Requirement 10.22)

- The incident ids `ctrl_insufficient` (case_002, expected `insufficient_evidence`) and `ctrl_healthy` (case_004, expected `healthy`) name their expected outcomes. They are visible through the MCP_Server and the read API (and so the UI), but not to the runtime Investigator, whose task message carries only the quoted, redacted title and the evidence count.
- The User was told before the benchmarks and decided on 2026-11-29 to keep the ids, disclose the hint and use outcome-neutral ids for new held-out cases. Stored incident, run and evaluation rows were left unchanged. The `phase1` report carries it as `known_indirect_leaks[0]` (`kind: incident_id_hint`).

### Provenance of v2 (Stub_Run-derived)

- `investigator.v2.{json,system.md}` were added in `11eedde` (2026-11-27T16:16:31+03:00) from the Stub_Derived_Proposal `prop_4af6fa5772bd4e1b`. That proposal came from a protocol-stub `ctrl_healthy` run (`run_9c8779d621dc431f`, evaluation `eval_68c25fcd657e48d9`) in the `/tmp/iq_m4demo` database, which has since been deleted. The records do not show whether the v2 wording came from the proposal's Kiro task or from the manifests already in the workspace.
- **No Real_Model_Proposal exists yet.** `improvement_proposals` had 0 rows in the main database at task 1.2, and no Phase 1 task created one.

### Caveats

- Controlled_Dev_Suite only: v2 was written after failures on these cases, so no v2 gain here shows generalization.
- n = 4 cases, one run per version. Run-to-run variance was not measured.
- Temperature 0.0 is not deterministic here: the same v1 config and prompt hashes diagnosed both Preserved_Cases correctly on 2026-11-28 and left both unanswered on 2026-11-29. No code or config change recorded in git explains this; model- or provider-side variability is the likely but unmeasured explanation.
- The P1-8 fix is ruled out as the proximate cause of the no-answer runs (trace findings above).

### Disagreements between earlier entries

- **Task 3.3 vs task 3.6 on `healthy`.** Task 3.3 says v2 "did not answer `insufficient_evidence` or `healthy`". Task 3.6 correction (a) says `healthy` is not an answer status. This section follows the correction.
- **Task 3.3 vs tasks 2.2, 3.4 and 3.6 on the 2026-11-28 runs.** Task 3.3 says the agent config hashes of the 2026-11-28 runs "were not compared here" and that "the runner changed in between (P1-8 deadline fix)". Task 2.2 had already recorded config hash `46ccadde…9526` and prompt hash `06ba9606…17f7` on those runs, and task 3.4 found the same prefix `46ccadde0d15`. Task 3.6 shows `2ddc8b1` changed `backend/app/investigator/openai_compatible.py` (the provider adapter), not `runner.py`. Neither statement in task 3.3 is wrong as scoped, but the config hashes were compared elsewhere, and the change was to the adapter, not the runner.
- **"Tool loop" in task 3.4.** Task 3.4 says "No run repeated an identical tool call" and also classifies two runs as "tool loop until `max_steps`". These do not conflict: "tool loop" there means every turn was a tool call with no final answer, not repeated identical calls.
- No numeric value (ids, scores, hashes, counter readings, request counts) differs between the task entries and `/tmp/iq_phase1_report_task35.json`.

### Commands run in Phase 1 (from the task entries)

- After every task: `scripts/hooks/check.sh all` (all PASS; backend 429 passed since task 2.7, manifests 4 checked with 0 problems, Vitest 115 passed).
- 2.1: Python `sqlite3.Connection.backup` from a `mode=ro` source; `git tag -a pre-phase1-benchmarks` on `2ddc8b1`.
- 2.2: FastAPI `TestClient` GETs (`/api/investigations/{id}`, `/steps`, `/api/evaluations/{id}`, `/health`) with `env -i`, `INCIDENTIQ_ENV_FILE=/nonexistent/...`, `INCIDENTIQ_PUBLIC_DEMO=on`, `INCIDENTIQ_SCHEDULER=off`.
- 2.4: `.venv/bin/python -m app.model_probe --capacity-only` and one `model_policy.key_capacity` call.
- 2.5: in-process handler of `POST /api/model/verify` (no `model_id` in the body).
- 2.6: `.venv/bin/python -m app.model_probe` (once) and one delayed `model_policy.key_capacity` call.
- 3.1 and 3.2: `--capacity-only` before and after each; `env INCIDENTIQ_SCHEDULER=off INCIDENTIQ_PUBLIC_DEMO=off INCIDENTIQ_READ_ONLY=off .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8799`; `POST /api/benchmarks` once each with `{"agent_version":"v1"|"v2","suite":"controlled","split":"dev","model_id":"nvidia/nemotron-3.5-super-vl:free"}`; backend stopped afterwards.
- 3.3: `/tmp/iq_task33_fetch.py` (GET `compare`, runs, evaluations) and the `phase1` CLI (output `/tmp/iq_phase1_report.json`).
- 3.4: `/tmp/iq_task34_fetch.py` (GET runs, steps, evidence) and `/tmp/iq_task34_analyze.py`.
- 3.5: the `phase1` CLI under `env -i` (output `/tmp/iq_phase1_report_task35.json`).
- 3.6: `git show --stat 2ddc8b1 -- backend/app/investigator/`, `git show 2ddc8b1 -- backend/app/investigator/`, `git show --stat --format= 2ddc8b1`, `git log --format='%h %cI %s' --since=2026-11-27 -- backend/app/investigator/ backend/app/improvement/ backend/agent_config/`, `git log --follow` on the manifests and v2 files, a read-only grep of the v2 prompt, and `mode=ro&immutable=1` database reads.
- All `/tmp` files are outside Git. `backend/.env` was never read by the agent.

### Steps not run and why

| Step | Status | Reason |
|---|---|---|
| Optional property tests 2.8 to 2.11 (capacity gate, stop-and-report gate, guard verdict, `v2_better` predicate) | not run | Deferred by User decision (decision 8 in the orchestration; the task 1.5 entry records "the optional PBT tasks are deferred by the User"). The 13 example tests of task 2.7 cover the helper as Stub_Run. |
| Repeated pairs (at least 3 runs per version) | not run | P1-11 deferred part: the free allowance was used for the single paired benchmark first. Recommended by the reviewer before reading any difference as a version effect. |
| Held-out cases, PetShop held-out, Phase 2 and later (tasks 6 onward) | not run | Outside Phase 1; scheduled after the stop-and-report gate (task 5). |
| Playwright `npm run e2e` | not run in Phase 1 | Scheduled in the task 4 checkpoint. |
| Phase 1 commit (Requirement 7.4) | not run | Scheduled in task 4; task 3.7 does not commit. |
| Promotion of v2 (activation, forced activation, rollback) | not run | Guard blocks it (`["regressions:2"]`, `allowed: false`); the stop-and-report gate (task 5) needs an explicit User decision. |
| v3 config pair | not created | Needs an explicit User decision at task 5. |
| Real_Model_Proposal | not created | Not part of Phase 1 tasks 2 to 3. |
| First `reliability-reviewer` invocation | no output | Cancelled by the User; the second invocation completed. |

### Pending User decisions (for task 5)

1. **Promotion of v2:** the guard blocks it (`regressions:2`), and `v2_better` is false. v1 stays active unless the User decides otherwise through the guarded Activation_Endpoint.
2. **Whether to author a v3 config pair** (`investigator.v3.{json,system.md}`), without the M1 wording of v2 rules 8 to 10, with the follow-ups listed in task 3.6 (output budget or reasoning cap, separate handling of `length` finishes with a reserved repair step behind a config flag, repeated pairs, held-out cases).
3. The `ctrl_insufficient`/`ctrl_healthy` id decision was already made (keep and disclose); task 5 restates it in the Phase1_Report.

## 2026-11-29: Phase 1 checkpoint (task 4, recorded 2026-11-29T08:51Z)

One `scripts/hooks/check.sh all` run from the repository root served two purposes: it was the PostTaskExec check for task 3.7, and its backend, typecheck and Vitest results are also the counts for this checkpoint. The suites were not run a second time. `check.sh` runs `.venv/bin/python -m pytest -q -p no:cacheprovider` in `backend/` and `npx tsc --noEmit && npm test --silent` in `frontend/`, which are the same commands as `npm run typecheck` and `npm test`. Playwright ran separately afterwards.

| Suite | Command | Result |
|---|---|---|
| Backend | `scripts/hooks/check.sh all` (backend step) | 429 passed in 154.40s |
| Benchmark manifests | `scripts/hooks/check.sh all` (manifests step) | 4 manifests checked, 0 problems |
| Frontend typecheck | `scripts/hooks/check.sh all` (`npx tsc --noEmit`, TypeScript 5.8.3) | exit 0, no errors |
| Frontend unit | `scripts/hooks/check.sh all` (`npm test --silent`, Vitest) | 7 files, 115 passed |
| Browser E2E | `npm run e2e` in `frontend/` (`next build && playwright test`, Playwright 1.65.1) | 35 passed in 36.6s, exit 0 |
| Overall | `check.sh` result line | PASS |

**E2E isolation.** I read `frontend/playwright.config.ts` before running anything. Its backend web server sets `INCIDENTIQ_DB_PATH=/tmp/iq_e2e/e2e.sqlite`, `INCIDENTIQ_ENV_FILE=/nonexistent`, a model base URL that points at the local protocol stub (`e2e/stub-model.mjs` on 127.0.0.1:4010, which only calls the local e2e backend), the fake OpenSearch on 127.0.0.1:4020, and PetShop fixtures copied to `/tmp/iq_e2e`. It made no model-provider or OpenRouter requests. The SHA-256 of `backend/data/incidentiq.sqlite` was `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086` both before and after `npm run e2e`, and no `-wal`/`-journal` sidecar appeared in `backend/data/`.

**Failures under Requirement 12.** None, so no fix was needed.

**Commit.** The Phase 1 commit contains this entry, the earlier Phase 1 entries in this file, and the spec task tracking files (`.kiro/specs/submission-freeze-readiness/tasks.md` and `tasks.meta.json`). `git status` showed no other code or test files changed since `2ddc8b1`. This supersedes the "Playwright `npm run e2e` not run" and "Phase 1 commit not run" rows of the task 3.7 "Steps not run" table. No agent config was changed, no `/api/agent-versions/*` endpoint was called, and no model request was made in this task.

## 2026-11-29: Phase 1 stop-and-report gate (task 5, recorded 2026-11-29T08:56Z)

### Post-task check for task 4 (`checks-after-spec-task`, run about 2026-11-29T08:52Z to 08:55Z)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 4.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:**
  - backend tests: **429 passed** in 154.43 s.
  - benchmark manifests: `4 manifest(s) checked, 0 problem(s)`.
  - frontend typecheck and unit tests: `tsc --noEmit` passed (Vitest runs only after it succeeds), then Vitest **115 passed** in 7 files (4.40 s). React `act(...)` warnings appeared on stderr only.
- No model credentials were loaded and no model request was made.

### State confirmation (read-only, 2026-11-29T08:55:37Z)
- **Method:** `sha256sum` on `backend/data/incidentiq.sqlite` and `backend/agent_config/*`, and one SQLite connection opened with `mode=ro&immutable=1` (no `-wal`/`-shm` created; `backend/data/` held only `incidentiq.sqlite` afterwards).
- **Active version:** still `v1`. `app_settings` has 0 rows, so there is no `active_agent_version` row (key name from `backend/app/improvement/versions.py:13`) and the default `v1` applies. `agent_version_events` has **0** rows.
- **`backend/agent_config/`:** still exactly four files, hashes identical to the task 3.5 record:
  - `investigator.v1.json` `46ccadde0d1518f1b684033877838ef57bd5139b499cef54f359574e98039526`
  - `investigator.v1.system.md` `06ba960676d9ee5a52bb7a33ea755840cf0dcd469670b88575879ddbafb117f7`
  - `investigator.v2.json` `0a53c2ea55ba3af5ce08d642e5c7218f805d3c3508b749eeee6d6abf7e6bfe99`
  - `investigator.v2.system.md` `4142a4edfdd4a25b6751c772fe4bfb00ed293a484fe61f62f16b2bb8db5b6e53`
- **Database SHA-256:** `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086`, before and after the query (unchanged).
- **HEAD:** `b46d9cd` (`b46d9cd7884dbd097845e31be051f3427292ce57`) before this entry's commit. Working tree changes before this entry: only `.kiro/specs/submission-freeze-readiness/tasks.md` and `tasks.meta.json` (task status tracking).
- Phase1_Report sent to the User; awaiting explicit User decision on promotion, v3 authoring and continuation. No activation, rollback, force or versioned-config change made.
## 2026-11-29: Task 6.1, failing-first tests for outcome-leak strings
### Post-task check for task 5 (`checks-after-spec-task`, run on 2026-11-29 before task 6.1)
- **Command:** `scripts/hooks/check.sh all` from the repository root, run by the agent as the pending PostTaskExec action for task 5.
- **Result line:** `== result: PASS` (exit 0).
- **Sections:** backend tests **429 passed** in 152.43 s; benchmark manifests `4 manifest(s) checked, 0 problem(s)`; frontend `tsc --noEmit` passed, then Vitest **115 passed** in 7 files (5.62 s). React `act(...)` warnings appeared on stderr only.
- `backend/data/incidentiq.sqlite` SHA-256 before and after: `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086` (unchanged). No model request, no `/api/agent-versions/*` call, no agent config change.
### Owner decisions of 2026-11-29 applied to this task
v2 promotion rejected (v1 stays active), `ctrl_*` ids kept, v3 authorized later but not now, Tasks 6, 7, 9 and 10 now, Task 8 deferred, free-only inference, no activation, `investigator.v1.*` and `v2.*` untouched, rows in `backend/data/` never modified. Task 6.1 touched only test files and this log.
### What was written
- `backend/tests/leak_phrases.py` (new, shared by tasks 6.6 and 6.8): the single forbidden-phrase list `FORBIDDEN_PATTERNS` (`expects`, `expected`, `expected_outcome`, "should find no root cause", "no root cause", "no incident", "false alarm", `healthy`, `transient`, `insufficient` as a separate word, "label contains", "label does not", "labeled case"), `find_leaks(obj, skip_keys)` (scans strings and dictionary keys, exempts the keys the caller names, such as `claimed` and metric `criteria`), and the builders `raw_evaluation`, `label_for`, `run_view` that produce the evaluator output in the stored shape. Patterns use word boundaries, so the fixed names `INSUFFICIENT_EVIDENCE`, `insufficient_evidence_handling` and the status value `insufficient_evidence` are not matched (the underscore is a word character). Codes and numeric scores stay visible in dev-suite output, and the new tests assert that the `INSUFFICIENT_EVIDENCE` code (critical) is still present there.
- `backend/tests/test_evaluator.py` (5 tests): `root_cause_accuracy` NA note; `insufficient_evidence_handling` FAIL message and `details.expected|claimed`; a full matrix (3 label outcomes × 4 answer shapes) over every metric note, detail and failure message; `strip_label_details` emits no "expects none"; served metrics after `strip_label_details`.
- `backend/tests/test_mcp_server.py` (4 tests): `_strip_labels` emits no "expects none"; `_strip_labels` metrics; split `heldout` withholds the `insufficient_evidence_handling` status and the `INSUFFICIENT_EVIDENCE` code, tested at the service (`get_evaluation(..., include_ground_truth=False)`, the function MCP wraps) and over real stdio through `get_evaluation`, `list_regression_failures` and `get_incident`. The held-out case is a temporary copy of `datasets/controlled/` in which `case_004` has `"split": "heldout"` (set through `INCIDENTIQ_BENCHMARK_DIR`); nothing under `datasets/` or `backend/data/` was changed. The `mcp` package is installed, so the stdio path ran.
- `backend/tests/test_improvement.py` (2 tests): `proposals.TEMPLATES["INSUFFICIENT_EVIDENCE"]` names no expected outcome; the proposal body and Kiro task built from a failed abstention case name none either.
- Form-agnostic held-out assertion: the `insufficient_evidence_handling` metric must be absent, or present with `status` `None` or `"withheld"` and `value` `None`; and `INSUFFICIENT_EVIDENCE` must not appear in `failures`, in `list_regression_failures` output or in `get_incident` output.
### Failing-first evidence (each test run with `--runxfail`, so it ran as a normal test, before any fix)
All 11 failed with `AssertionError` on the unchanged production code (no production file was edited):
| Test | Assertion message (shortened) |
|---|---|
| `test_evaluator.py::test_root_cause_accuracy_na_note_names_no_expected_outcome` | `outcome=healthy answer=diagnosed_match note={'note': "Label expects 'healthy'; see insufficient_evidence_handling."}` |
| `test_evaluator.py::test_insufficient_evidence_failure_message_and_details_name_no_expected_outcome` | `outcome=healthy message="Run claimed a root cause where the label expects 'healthy'." details={'expected': 'healthy', 'claimed': 'payment-api connection pool exhaustion'}` |
| `test_evaluator.py::test_no_metric_text_names_the_expected_outcome_for_any_label_and_answer` | leak list non-empty (`root_cause/...: expects`, ...) |
| `test_evaluator.py::test_strip_label_details_emits_no_expects_none_message` | `['Run claimed a root cause where the labeled case expects none.']` |
| `test_evaluator.py::test_served_metrics_after_strip_label_details_name_no_expected_outcome` | `healthy/diagnosed_match` still leaks `$[0].details.note: healthy` |
| `test_mcp_server.py::test_strip_labels_emits_no_expects_none_message` | `['Run claimed a root cause where the labeled case expects none.']` |
| `test_mcp_server.py::test_strip_labels_metrics_name_no_expected_outcome` | `healthy`: `$[0].details.note: expects`, `healthy` |
| `test_mcp_server.py::test_heldout_evaluation_withholds_..._in_the_service` | the `insufficient_evidence_handling` metric is served with `status` `'fail'` for a `heldout` case |
| `test_mcp_server.py::test_heldout_mcp_tools_withhold_...` | same, over stdio `get_evaluation` |
| `test_improvement.py::test_insufficient_evidence_template_names_no_expected_outcome` | `The run claimed a root cause where the labeled case expects none (insufficient evidence or a healthy system).` (`expects`, `insufficient`, `healthy`, `labeled case`) |
| `test_improvement.py::test_built_proposal_for_a_failed_abstention_case_names_no_expected_outcome` | `$[0].weakness: expects` and 3 more hits |
Distinct leaking strings found by the matrix in the stored evaluator output (the shape historical rows have): `INSUFFICIENT_EVIDENCE` message "Run claimed a root cause where the label expects '<outcome>'."; `insufficient_evidence_handling.details.expected` (also on PASS); `insufficient_evidence_handling` note "Label does not expect an absent root cause."; `root_cause_accuracy` notes "Label expects '<outcome>'; see insufficient_evidence_handling." and "Label contains a root cause but the run reported insufficient_evidence.". The last two notes and the "Label does not expect" note are outcome-revealing strings beyond the three the task text names; the full-matrix and served-metrics tests cover them, so task 6.2 must neutralize them as well.
### Strict xfail convention (documented as the owner requested)
Each new test carries `@failing_first("<task>")` from `tests/leak_phrases.py`, which is `pytest.mark.xfail(strict=True, raises=AssertionError, reason="task 6.1 failing-first; fixed in 6.2-6.4 (expected fix: task N)")`. `strict=True` turns an unexpected pass into a hard failure, so the task that fixes a leak must remove the marker from the tests it fixes. `raises=AssertionError` stops an import or setup error from hiding behind the marker. Marker removal map: 6.2 (metrics.py) then the three evaluator-level tests and, together with 6.3, the two "served metrics" tests; 6.3 the `strip_label_details`, `_strip_labels` and the two held-out tests; 6.4 the two proposal tests. Grep `task 6.1 failing-first` to find them.
### Results
- New tests: 11 xfailed (strict), 0 unexpected passes.
- Targeted files `tests/test_evaluator.py tests/test_mcp_server.py tests/test_improvement.py`: 70 passed, 11 xfailed.
- Full backend suite (`.venv/bin/python -m pytest -q -p no:cacheprovider`): **429 passed, 11 xfailed** in 160.79 s (the same 429 passes as before this task).
- One first-run failure under Requirement 12: my helper constant `INCIDENT_IDS` tripped the existing `test_env_var_prefix_is_standardized_everywhere` typo guard (pattern `INCIDENT[A-Z]*_...`). I renamed it to `EVIDENCE_IDS` in the new helper; no existing test or production file was changed.
- `backend/data/incidentiq.sqlite` SHA-256 after the task: `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086` (unchanged). No commit was made.
### Known gaps left for later tasks (not tested by 6.1)
- Metric `criteria` strings are static text, identical for every case (the `insufficient_evidence_handling` criterion names "healthy"); they are exempt in the 6.1 scans (`STATIC_METRIC_TEXT`).
- For `heldout` cases, other statuses and codes that exist for one outcome only (`WRONG_ROOT_CAUSE`, the `root_cause_accuracy` NA status) are not yet asserted; 6.3's text includes them, so 6.6 should add them.
- Read-time sanitization of historical rows (`eval_7cec4e00a85a4092`, `eval_b52a6f535c8d4df1`) is task 6.8 and 6.9. `get_evaluation(..., include_ground_truth=False)` currently never loads the label, so it cannot know the split; 6.3 needs to load it.

## 2026-11-29: Post-task check for Task 6.1 (PostTaskExec hook, run manually)

Command (repo root): `scripts/hooks/check.sh all`. Result line: **`== result: PASS`**. Backend: **429 passed, 11 xfailed** in 160.36 s. Benchmark manifests: 4 checked, 0 problems. Frontend typecheck and vitest: 7 files, 115 tests passed. The 11 xfails are the strict failing-first tests from Task 6.1, as expected.

## 2026-11-29: Tasks 6.2, 6.3 and 6.4 (outcome-neutral metric text, held-out withholding, proposal template)

Not marked completed by the executing agent. Constraints kept: v1 active; `backend/agent_config/`, `backend/scoring_config/` and `backend/data/` untouched (`backend/data/incidentiq.sqlite` SHA-256 still `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086`); no model request; no `/api/agent-versions/*` call; `backend/.env` not read; no commit.

### Files changed
- `backend/app/evaluation/metrics.py` (6.2): three module constants and their uses.
- `backend/app/evaluation/service.py` (6.3): `strip_label_details(d, heldout=False)`, `is_heldout_incident`, `is_heldout_evaluation`, `OUTCOME_SPECIFIC_METRICS`, `OUTCOME_SPECIFIC_CODES`, `_redact_cap_note`; `get_evaluation(..., *, withhold_heldout_outcomes=True)`.
- `backend/mcp_server/server.py` (6.3): `_strip_labels` now delegates to `evaluation_service.strip_label_details`, so the message and key filtering exist in one place. No tool was added or changed; the read-only test still passes.
- `backend/app/improvement/benchmark.py` (6.3): `regressions()` drops outcome-specific codes for held-out incidents; `get()` reads evaluations with `withhold_heldout_outcomes=False` because comparison must use the stored metrics.
- `backend/app/improvement/proposals.py` (6.4): `TEMPLATES["INSUFFICIENT_EVIDENCE"].weakness`.
- `frontend/src/lib/api.ts`, `frontend/src/components/ScoreCard.tsx`: `withheld` added to `MetricStatus` and to the status label map (otherwise a withheld metric would render with an empty label). No frontend test or UI text relied on the old strings.
- `backend/tests/test_evaluator.py`, `test_mcp_server.py`, `test_improvement.py`: the 11 `@failing_first(...)` markers and the now unused import name removed. No assertion was changed or weakened and the forbidden-phrase list is unchanged. `tests/leak_phrases.py` keeps `failing_first` for later tasks.
- `backend/tests/test_evaluator.py`: one new test, `test_strip_label_details_withholds_outcome_specific_items_for_heldout_only` (dev output unchanged; held-out withholds the three metrics, the three codes, `scored_metrics` entries and the cap-note codes; numeric score and cap flag unchanged).
- `docs/EVALUATION.md`: new section on the neutral text and held-out withholding.
- No existing test pinned the old outcome-revealing text, so no existing assertion was edited.

### Neutral strings chosen
- `root_cause_accuracy` and `insufficient_evidence_handling` not-applicable note (any label): "This metric was not scored for this evaluation."
- `root_cause_accuracy` FAIL note when the run abstained: "The run reported insufficient_evidence instead of a diagnosis."
- `INSUFFICIENT_EVIDENCE` failure message, in new evaluations and in the read-time replacement (service and MCP): "Failure code INSUFFICIENT_EVIDENCE: the run reported a root cause."
- `insufficient_evidence_handling` PASS details: `{"answer_status": "insufficient_evidence"}` (the run's own status) instead of `{"expected": <outcome>}`. FAIL details keep only `claimed` (the run's own text, still stripped on read).
- `TEMPLATES["INSUFFICIENT_EVIDENCE"].weakness`: "The run reported a root cause and was assigned the INSUFFICIENT_EVIDENCE failure code." `hypothesis` and `change` were left as they were (they pass the leak scan). The template key and the generator version are unchanged, so the link to the stub-derived proposal `prop_4af6fa5772bd4e1b` (stored row, not edited) is intact.
- Held-out (label split `heldout`) when served without ground truth: metrics `root_cause_accuracy`, `evidence_support`, `insufficient_evidence_handling` become `{"status": "withheld", "value": null, "details": {"note": "Withheld for a held-out case."}}`; codes `INSUFFICIENT_EVIDENCE`, `WRONG_ROOT_CAUSE`, `MISSED_CRITICAL_EVIDENCE` are removed from `failures`, from `get_incident` summaries and from `list_regression_failures`; these ids are removed from `score.scored_metrics`; the capped-score note keeps only non-outcome-specific codes ("a critical failure." if none remain). These three codes and three metrics are the ones whose status or presence depends on the expected outcome (read from `metrics.py`). If a verified evaluation's label cannot be loaded, it is treated as held-out (fail closed).

### Verification
- Targeted: `.venv/bin/python -m pytest -q tests/test_evaluator.py tests/test_mcp_server.py tests/test_improvement.py tests/test_security_hardening.py`: 121 passed (the 11 former xfails pass for real).
- `scripts/hooks/check.sh evaluator`: PASS, 121 passed. `test_deterministic_for_identical_inputs` passes: the metrics stay deterministic for identical inputs. Statuses, scores, weights, evidence refs, failure codes and the 40 cap are unchanged, and `scoring.v1.json` was not touched.
- `scripts/hooks/check.sh all`: **PASS. Backend 441 passed, 0 xfailed** (429 + 11 former xfails + 1 new test) in 160.10 s; manifests 4 checked, 0 problems; frontend typecheck clean, vitest 115 passed.

### Residual leak surfaces noticed (not fixed here)
1. Historical stored rows (for example `eval_7cec4e00a85a4092`, `eval_b52a6f535c8d4df1`) keep the old notes, `details.expected` and the `root_cause_accuracy` and `insufficient_evidence_handling` NA/FAIL notes. Only the `INSUFFICIENT_EVIDENCE` message and the `expected`, `claimed` and `mechanism_groups_missing` detail keys are replaced or dropped on read. The old notes ("Label expects ...", "Label does not expect an absent root cause.", "Label contains a root cause ...") are still served for them: Tasks 6.8 and 6.9.
2. `compare_benchmarks` (MCP) and `GET /api/benchmarks/compare` still serve `root_cause_accuracy`, `insufficient_evidence_handling`, failure codes and reasons such as "new critical failure(s): INSUFFICIENT_EVIDENCE" for held-out cases, because comparison needs the stored values. The latest-regression block inside `list_regression_failures` has the same limitation. Tasks 6.8 and 6.9 list `compare_benchmarks`.
3. For held-out cases the numeric score and `score_cap_applied` stay visible, so a capped score still shows that some critical failure exists. A held-out `diagnosed` answer with a `WRONG_ROOT_CAUSE` or abstention is also inferable from a low score. This is by design in the task text ("numeric scores stay visible").
4. Metric `criteria` is static text that describes the `insufficient_evidence_handling` metric for every case ("when the label says the evidence does not support a root cause (or the system is healthy) ..."); the 6.1 tests exempt it.
5. Proposals created from a held-out evaluation no longer carry the withheld codes, so such an evaluation may yield a proposal with no items or the "no failures" error. That is a consequence of withholding.
6. Incident ids `ctrl_insufficient` and `ctrl_healthy` (Requirement 10.21) are untouched; the held-out fixture used by the tests renames nothing.

## 2026-11-29: post-task check for Tasks 6.2, 6.3 and 6.4 (one run; same code state)
Command (repo root): `scripts/hooks/check.sh all`, run once. Result line: **`== result: PASS`**. Backend: **441 passed** in 161.46 s. Benchmark manifests: 4 checked, 0 problems. Frontend typecheck clean, vitest 7 files, 115 tests passed. This single run covers the pending PostTaskExec hooks for 6.2, 6.3 and 6.4.

## 2026-11-29: Tasks 6.8 and 6.9 (read-time sanitization of historical evaluations, held-out comparison withholding)
Not marked completed by the executing agent. Constraints kept: v1 active; `backend/agent_config/` and `backend/scoring_config/` untouched; no write to `backend/data/` (SHA-256 still `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086`, no `-wal`/`-shm` sidecars); no model request; no `/api/agent-versions/*` call; `backend/.env` not read; no commit.
### 6.8 Failing-first tests
New files: `backend/tests/historical_rows.py` (builders that INSERT rows in the pre-6.2 shape into the test's temporary database: evaluations copied from real current-code runs with the exact commit-1a309ab strings, a pre-6.4 proposal, two completed benchmarks) and `backend/tests/test_historical_sanitization.py` (17 tests). The historical strings were derived from `git diff 1a309ab -- backend/app/evaluation/metrics.py backend/app/improvement/proposals.py` and checked against the real rows `eval_7cec4e00a85a4092` (ctrl_healthy: note "Label expects 'healthy'; see insufficient_evidence_handling.", FAIL message "Run claimed a root cause where the label expects 'healthy'.", `details.expected`/`claimed`) and `eval_b52a6f535c8d4df1` (sample_checkout: "Label does not expect an absent root cause."). A real-row scan (read-only) of all 16 stored evaluations also showed "Label expects 'insufficient_evidence'; ..." and the static `insufficient_evidence_handling` criteria containing "healthy".
Failing-first run on the unchanged 6.2 to 6.4 code (`.venv/bin/python -m pytest -q -p no:cacheprovider tests/test_historical_sanitization.py`): **10 failed, 7 passed**. Failures: MCP `get_evaluation` (`$.metrics[0].details.note: expects`, `healthy`, ...), MCP `get_proposal`/`list_proposals` (old "labeled case expects none" weakness), the same over stdio, read API list, held-out public `GET /api/evaluations/{id}`, served criteria for old and new rows (`$[6]: healthy`), held-out `compare_benchmarks`/`GET /api/benchmarks/compare` (`INSUFFICIENT_EVIDENCE` and "root-cause accuracy" in the held-out case), the held-out latest-regression block, and the held-out proposal request (message was "this evaluation has no failures; there is nothing to improve from it"). The 7 that passed are the guarantees that already held and must keep holding: the fixture has the historical shape, `list_regression_failures` and `get_incident` carry only codes, dev-case comparison keeps the code, codes/cap/scores/statuses/hashes stay visible, `include_ground_truth=True` returns the stored text unchanged, and serving never changes a stored row (`snapshot_rows` before and after).
### 6.9 Implementation
- `backend/app/evaluation/service.py`: `sanitize_evaluation_for_read(d, heldout=False)` is the one shared function (works on a deep copy; the stored row is never touched). `strip_label_details` now delegates to it. Also `OUTCOME_TEXT` (the production twin of `tests/leak_phrases.py`), `mentions_outcome`. `get_evaluation` and the MCP `_strip_labels` call it; proposals call it from `build_body`.
- Sanitizer rules, keyed by metric id and status (old-shape and new-shape rows give the same output): (1) drop `ground_truth` and the detail keys `expected`, `claimed`, `mechanism_groups_missing`; (2) a metric `note` matching an outcome phrase becomes "The run reported insufficient_evidence instead of a diagnosis." for `root_cause_accuracy` FAIL and "This metric was not scored for this evaluation." otherwise; (3) `criteria` matching an outcome phrase becomes the metric's current neutral criteria; (4) the `INSUFFICIENT_EVIDENCE` message becomes the fixed neutral message and any other outcome-naming failure message becomes "Failure code <CODE>."; (5) for held-out cases the 6.3 withholding. Failure codes, statuses, values, score, cap flag, evidence refs and hashes are kept for dev cases.
- Decision on `details.claimed`: it stays dropped on read. It is the run's own text, but in the real rows it contains words such as "transient" and the run's answer is available through `get_investigation`, so there is no loss.
- `backend/app/evaluation/metrics.py`: new constant `INSUFFICIENT_EVIDENCE_CRITERIA` ("Checks that the run does not claim a root cause when the case's evidence does not support one."), used as the criteria of `insufficient_evidence_handling` (residual 4). Metric values, statuses, weights and the scoring config are unchanged; `scoring.v1.json` untouched. No existing test was pinned to the old criteria text, so no assertion was edited.
- `backend/app/improvement/benchmark.py` (residual 2): `comparison(a, b, *, withhold_heldout_outcomes=True)` returns, for held-out cases, `withheld` instead of the `root_cause_accuracy`/`insufficient_evidence_handling` statuses, removes the three outcome-specific codes from the per-side failure lists, and replaces reasons that name them or "root-cause accuracy" with "Outcome-specific detail withheld for a held-out case." Outcomes, summary counts and scores stay. The default is the safe one; the internal callers pass `False` explicitly: `backend/app/improvement/phase1.py` (`_load`) and `backend/app/api_improvement.py` (`activate`). `view()` still reads stored values. MCP `compare_benchmarks`, `GET /api/benchmarks/compare` and the latest-regression block of `list_regression_failures` and `GET /api/regressions` use the default.
- `backend/app/improvement/proposals.py`: `sanitize_proposal_for_read` (applied in `_row`, so `get`, `list_proposals`, `kiro_task` and MCP `get_proposal` are covered) replaces item text that names an outcome with the current template text for its failure code and rebuilds the summary lists; the stored body is untouched. `create_from_evaluation` now refuses a held-out evaluation with HTTP 422 "Improvement proposals are not available for held-out cases: ..." instead of the misleading "no failures" message (residual 5).
- `backend/mcp_server/server.py`: `_strip_labels` calls `sanitize_evaluation_for_read`. No tool added or changed.
- `docs/EVALUATION.md`: section "Read-time sanitization (task 6.9)" and the comparison withholding.
- `scripts/verify/sanitized_reads_readonly.py`: the real-database verification below.
### Verification
- Targeted (`test_historical_sanitization.py`, `test_evaluator.py`, `test_mcp_server.py`, `test_improvement.py`, `test_security_hardening.py`, `test_readonly.py`): 152 passed.
- `scripts/hooks/check.sh evaluator`: PASS, 121 passed (`test_deterministic_for_identical_inputs` included; metrics deterministic).
- `scripts/hooks/check.sh all`: **PASS. Backend 458 passed** (441 + 17 new), manifests 4 checked, 0 problems, frontend typecheck clean, vitest 115 passed.
- Real database, read-only: `cd backend && .venv/bin/python ../scripts/verify/sanitized_reads_readonly.py`. The source is opened with `mode=ro&immutable=1` and copied with the SQLite backup API to a temporary file; the app runs against the copy with `INCIDENTIQ_PUBLIC_DEMO=on` (scheduler off), `INCIDENTIQ_ENV_FILE=/nonexistent`, GET only. **16 evaluations scanned** through the read API list endpoint and MCP `get_evaluation` (called as functions), plus 13 aggregate outputs (MCP `list_regression_failures`, `GET /api/regressions`, `list_proposals`, `GET /api/proposals`, `compare_benchmarks` list, `get_incident` for the 4 incidents, and both directions of `compare_benchmarks` and `GET /api/benchmarks/compare` for the 2 completed benchmarks). **Phrase matches: 0** (vocabulary from `backend/tests/leak_phrases.py`, including dictionary keys, no exemptions). Control: the same scan over the raw stored rows gives 63 hits in 16 of 16 rows. For every row the served failure codes, score, cap flag, `run_content_hash`, `scoring_config_hash`, `label_hash` and `evaluator_version` equal the stored values (the 6 capped rows keep score 40.0 and `INSUFFICIENT_EVIDENCE`). Source SHA-256 before and after: `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086`; no `-wal`/`-shm` sidecars. Exit code 0.
### Residuals (recorded)
1. The real database has no held-out case and no stored proposal, so held-out comparison withholding and `sanitize_proposal_for_read` are verified by the temporary-database tests only. MCP over stdio was verified in the test suite (`test_mcp_over_stdio_serves_no_outcome_text_for_historical_rows`), not against the real copy; the real-copy check calls the same tool functions.
2. `GET /api/evaluations/{id}` for a DEV case returns the ground truth and the stored text (owner path, by design; dev labels are not hidden). It is not part of the zero-match claim. The script records `owner_path_get_evaluation_has_ground_truth` per row (true for all 16).
3. Accepted and disclosed from the 6.2 to 6.4 report: numeric score and cap visibility for held-out cases (3) and the `ctrl_*` incident ids (6, Requirement 10.21). For held-out comparison, case outcomes (improved/regressed) and score changes remain visible and can hint at an outcome.
4. Reasons that mix withheld and other codes keep only the other codes; a reason that names only withheld codes becomes the generic sentence.
## 2026-11-29: post-task check for Tasks 6.8 and 6.9 (one run; same code state)
Command (repo root): `scripts/hooks/check.sh all`, run once. Result line: **`== result: PASS`**. Backend: **458 passed** in 185.73 s. Benchmark manifests: 4 checked, 0 problems. Frontend typecheck clean, vitest 7 files, 115 tests passed. This single run covers the pending PostTaskExec hooks for 6.8 and 6.9.
## 2026-11-29: Task 6.6 (MCP indirect-leak tests)
Not marked completed by the executing agent. Constraints kept: v1 active; `backend/agent_config/` untouched; no activation or `/api/agent-versions/*` call; no model request; `backend/.env` not read; nothing committed; the optional property test 6.7 was not written (deferred by the owner). Nothing in this task writes to `backend/data/`.
### What was added
- `backend/tests/mcp_worlds.py` (new, test helper). It builds three temporary worlds (a temporary database and a temporary manifest directory each) from the four controlled cases plus one unlabeled upload:
  - `dev`: the committed labels, split `dev`.
  - `swapped`: the same cases and evidence with every Label_Field replaced. The two root-cause cases get a different root cause (text, component, aliases, mechanism words, sentinel notes) and their supporting and contradicting evidence lines exchanged. The healthy case and the insufficient-evidence case exchange outcome, ground truth and notes. Titles, incident ids and evidence are identical, so only labels differ.
  - `heldout`: committed labels, split `heldout`, neutral ids (`held_1` to `held_4`), neutral evidence and manifest file names.
  Each world gets the same scripted runs (an abstaining run and a root-cause-claiming run per case, plus one run on the upload that cites a row it never retrieved), their evaluations, proposals through `POST /api/evaluations/{id}/proposals` (201 for dev, swapped and the upload; 422 for the four held-out evaluations, by design), two completed benchmarks, one evaluation copy per case in the pre-6.2 stored shape (`tests/historical_rows.py`) and one pre-6.4 proposal. The Investigator answer text deliberately contains "transient", "healthy" and "insufficient" so that the exemption can be shown to be narrow. All tools are then called over real MCP stdio (the installed `mcp` package, 10 tools) and the underlying service functions are called directly (`get_evaluation`, `strip_label_details`, `proposals.list_proposals/kiro_task`, `benchmark.comparison/regressions`).
- `backend/tests/test_mcp_server.py` (13 new tests, appended after the 6.1 tests; the 6.1 block is unchanged):
  - `test_every_tool_is_called_for_every_case_and_the_worlds_differ_only_in_labels` (every tool and every case is exercised; labels really reach the evaluator).
  - 10.14 `test_no_tool_output_names_what_a_label_expects` ("expects", "expected", "expected_outcome", "expects none", "should find no root cause" in every MCP and service output and every Kiro task).
  - 10.15 `test_healthy_transient_insufficient_only_in_evidence_content_or_answer_text` (the shared vocabulary of `tests/leak_phrases.py` over every output after blanking only evidence `message`/`service`, the run `answer`, and step `arguments`/`result_preview`; the unblanked output is shown to contain the words in exactly those places).
  - 10.13 `test_no_label_field_text_appears_in_any_output` (root-cause text and notes of every manifest never appear; `proposals.contains_label_text` evaluated inside each world on every Kiro task and MCP proposal output).
  - 10.16 `test_every_failure_and_error_message_is_the_fixed_text_for_its_code` (literal fixed text per failure code, a pattern for `TOOL_CALL_LOOP`, literal MCP error texts) and `test_failure_messages_do_not_depend_on_the_label_in_the_service_functions` (parametrized, held-out and not; all outcomes x answer kinds, without MCP).
  - 10.17 `test_counts_flags_and_field_names_are_unchanged_when_labels_are_swapped` (every MCP and service output of `dev` equals the one of `swapped` after ids, timestamps and hashes are normalized, with only metric `value`/`status`/`details`, `score`, `overall_score`, `score_cap_applied` and the comparison's `root_cause_accuracy`/`insufficient_evidence_handling` fields removed).
  - 10.18 `test_list_ordering_is_unchanged_when_labels_are_swapped` (incident, proposal, regression, benchmark, comparison, evidence, step and run orderings).
  - 10.19 `test_labeled_and_unlabeled_cases_return_the_same_field_names`.
  - 10.20 `test_heldout_ids_file_names_titles_and_metadata_name_no_outcome` (held-out ids, titles, source metadata, manifest and evidence file names carry no outcome word and no Label_Field text; the same extractor applied to the dev suite finds exactly `ctrl_healthy` and `ctrl_insufficient`, which documents the accepted residual of Requirement 10.21).
  - 10.29 `test_heldout_outputs_withhold_every_outcome_specific_status_and_code` (whole held-out world; a dev case still shows the code, so the withholding is not a fixture side effect).
  - 10.13 and 10.16 `test_historical_shape_rows_are_served_like_current_rows_and_the_service_matches_mcp` (a stored old-shape evaluation is served identically to the current-shape one; the old-shape proposal body equals the current one; MCP output equals the service-function output).
### Result
- Failing-first: not applicable. No real leak was found, so no source file was changed and nothing was fixed in this task. The new tests passed on the first run of the final code after test-only corrections (a wrong regex for `expected_outcome`, a missing import, wrong list sizes, over-broad identifier extraction, and the static unlabeled score note "root-cause accuracy is unverified", which is not a leak).
- Mutation checks (temporary edits, reverted, `git diff --stat` of `metrics.py` and `server.py` identical before and after): restoring the old "label expects none" text in `INSUFFICIENT_EVIDENCE_MESSAGE` and adding a label-only field to `get_incident` made 6 tests fail (`test_strip_labels_emits_no_expects_none_message`, the 10.14, 10.15, 10.16 and 10.19 tests).
- `cd backend && .venv/bin/python -m pytest -q -p no:cacheprovider tests/test_mcp_server.py`: **20 passed** (7 existing + 13 new) in 14.4 s. The three worlds take about 10 s to build once per module (module-scoped fixture).
### Observations (not leaks under what the spec promises)
1. Metric `details` of `evidence_support` serve `supporting_total`, the number of labeled supporting rows (2 in `dev`, 1 in `swapped` for `case_001`), and `details.duration_seconds` varies per run. Metric values and details are explicitly excluded from the invariance requirement (10.17); the test removes them.
2. The unlabeled score note says "root-cause accuracy is unverified". Static text, same for every unlabeled case.
3. The `ctrl_healthy` and `ctrl_insufficient` ids, the visibility of failure codes for dev cases, the held-out score and cap flag, and improved/regressed outcomes in held-out comparisons remain the accepted residuals listed under Tasks 6.2 to 6.9.
## 2026-11-29: Task 6.5 (Real_Model_Proposal from a stored real-model evaluation)
Not marked completed by the executing agent. Constraints kept: v1 active; `backend/agent_config/` untouched (SHA-256 values below, `git status` clean for that folder); no version created, activated or rolled back; no proposal was applied; no model request; `backend/.env` not read; nothing committed; no row of any existing table was modified or deleted.
### Real_Model_Proposal (use this one for the demo and the Phase 1 material)
| Field | Value |
| --- | --- |
| Proposal id | `prop_0c7f89ebddb3423b` (status `pending`, generator 1.0.0, kind "templated suggestion", suggested version `v3`, not created) |
| Source run | `run_27fd846385af4477` (incident `ctrl_healthy`, agent `v1`, status `succeeded`, created 2026-11-29T07:20:19Z) |
| Source evaluation | `eval_7cec4e00a85a4092` (verified, score 40.0 capped, failure code `INSUFFICIENT_EVIDENCE`, evaluator 1.1.0) |
| Model | provider `openrouter`, model id `nvidia/nemotron-3.5-super-vl:free` (served model `nvidia/nemotron-3.5-super-vl:free`) |
| Created | 2026-11-29T14:30:22Z, one `improvement_proposals` row and one `proposal_events` row (`created`, actor `local-user`) |
This proposal is a different artifact from the Stub_Derived_Proposal `prop_4af6fa5772bd4e1b` (origin: a protocol-stub run in a deleted `/tmp` database; `investigator.v2.*` was written from it). The two must not be mixed: v2 was NOT written from `prop_0c7f89ebddb3423b`. No proposal was applied, rejected or rolled back, and no agent version was created or activated by this task.
### Commands
1. Backup (read-only source, SQLite backup API): `sqlite3.connect("file:data/incidentiq.sqlite?mode=ro&immutable=1", uri=True).backup(...)` to `~/incidentiq-backups/incidentiq.pre-6.5-proposal.20261129T142935Z.sqlite` (mode 600). Source SHA-256 `b2a738b3a083556d5417251d62972c826d88196fefa9b7f519938db021787086` (matches the value before the task). Backup file SHA-256 `d25547a6089a61f66d12b6890cbeb189d6c058cb5b47dedd82da78641686bd68` (the backup API lays pages out differently, so the file hash differs from the source; the per-table iterdump hashes and row counts of the backup equal those of the source, checked with `/tmp/t65/snap.py`).
2. Creation: `cd backend && env -u INCIDENTIQ_PUBLIC_DEMO INCIDENTIQ_ENV_FILE=/nonexistent INCIDENTIQ_SCHEDULER=off .venv/bin/python ../scripts/verify/create_proposal_from_evaluation.py eval_7cec4e00a85a4092` (new file `scripts/verify/create_proposal_from_evaluation.py`). It calls the existing endpoint `POST /api/evaluations/{id}/proposals` through a TestClient without the application lifespan (so no start-up migration, seeding or scheduler), refuses when public demo mode is on or a proposal for the evaluation exists, and blocks outbound sockets during the call. Result: HTTP 201.
3. No model request, confirmed in code and at run time. `backend/app/improvement/proposals.py` imports only `json`, `re`, `uuid`, `datetime`, `evaluation.service`, `evaluation.labels`, `store` and `versions`; `create_from_evaluation` reads the stored evaluation and run, fills fixed templates and INSERTs two rows. The endpoint (`backend/app/api_improvement.py`, `create_proposal`) calls only that function. With the env file nonexistent no credentials were loaded, and the socket block did not trigger.
### Gate_Checks, run on `prop_0c7f89ebddb3423b` before using it anywhere (all passed)
1. `cd backend && .venv/bin/python -m pytest -q -p no:cacheprovider tests/test_boundaries.py::test_agent_config_and_prompt_contain_no_labels`: **1 passed**.
2. `guard-label-leak` hook script (`scripts/hooks/guard_label_leak.py`, the script behind the PreToolUse hook): the proposal body JSON and its Kiro task Markdown were each fed as the new content of an edit to `backend/agent_config/investigator.v3.json` and `investigator.v3.system.md`. All four runs exited 0 (not blocked). Positive control: content mentioning `ground_truth` and a manifest path exits 2 with the block message.
3. `proposals.contains_label_text`: **False** for the body JSON, the Kiro task, the MCP `get_proposal` output and `GET /api/proposals/{id}` and `/kiro-task`.
4. Sanitized read path, run against a temporary read-only copy of the database (so the MCP server's start-up `initialize()` could not touch the real file): real MCP stdio server `get_proposal` and `list_proposals`, and `GET /api/proposals/{id}`, `/kiro-task`, `/api/proposals` through the app. `tests/leak_phrases.find_leaks` returns no hit on any of them, `evaluation_service.mentions_outcome` is false on body and task, and the MCP body equals the service body. The proposal text names the failure code and uses `insufficient_evidence` only as the code name. Note for whoever writes v3: the template change text mentions "alerts that resolved without intervention" as a generic abstention criterion; keep v3 wording generic and never case-specific.
### Verification after creation
Row counts (before -> after) from `/tmp/t65/snap.py`, opened `mode=ro&immutable=1`: `improvement_proposals` 0 -> 1, `proposal_events` 0 -> 1, every other table unchanged: `agent_version_events` 0, `app_settings` 0, `benchmark_cases` 8, `benchmark_runs` 2, `detection_runs` 4, `evaluations` 16, `evidence` 25, `incident_events` 9, `incidents` 4, `investigation_citations` 114, `investigation_runs` 12, `investigation_steps` 183, `model_verifications` 4, `notifications` 0, `schema_migrations` 8, `source_syncs` 0, `sources` 0. The per-table iterdump SHA-256 of all 17 other tables is identical before and after; only `improvement_proposals` and `proposal_events` changed. Database file SHA-256 after: `e7cd8b4f1b95df3e513099d645ddb274d87ad1688d24cc36292377c327f6da61` (use this value as the new baseline). `backend/data/` holds only `incidentiq.sqlite` (no `-wal` or `-shm`). Agent config SHA-256, unchanged: `investigator.v1.json` `46ccadde...39526`, `investigator.v1.system.md` `06ba9606...117f7`, `investigator.v2.json` `0a53c2ea...fe6bfe99`, `investigator.v2.system.md` `4142a4ed...6b5b6e53`.
### Notes
- The older backup `~/incidentiq-backups/incidentiq.pre-phase1-benchmarks.20261129T062802Z.sqlite` has `-shm` and `-wal` sidecar files from before this task; they were not touched.
- The Real_Model_Proposal is the improvement task to use in Task 15.6 and the demo. The result of any benchmark run with a version written from it still needs the full Gate_Check set on that version.
## 2026-11-29: post-task check for Tasks 6.5 and 6.6 (one run; same code state)
Command (repo root): `scripts/hooks/check.sh all`, run once after both tasks. Result line: **`== result: PASS`**. Backend: **471 passed** in 198.80 s (458 + 13 new tests of 6.6). Benchmark manifests: 4 checked, 0 problems. Frontend typecheck clean, vitest 7 files, 115 tests passed. The run used temporary databases only; `backend/data/incidentiq.sqlite` kept SHA-256 `e7cd8b4f1b95df3e513099d645ddb274d87ad1688d24cc36292377c327f6da61` before and after it. This single run covers the pending PostTaskExec hooks for 6.5 and 6.6.

## 2026-11-29: post-task check for Tasks 6.5, 6.6 and parent Task 6 (STEP 0)
No code or test file changed between the 6.5/6.6 dispatch and the start of the Task 7 dispatch (only `tasks.md` and `tasks.meta.json` changed; checked with `find ... -newer docs/KIRO_BUILD_LOG.md`). Recorded: **covered by the check at the end of the 6.5/6.6 dispatch (471 backend passed, `== result: PASS`)**. The Task 7 check below is a fresh full run.
## 2026-11-29: Tasks 7.1, 7.2, 7.3 (public-demo read-only verification)
Not marked completed by the executing agent. Constraints kept: v1 active; `backend/agent_config/` untouched (SHA-256 unchanged: v1.json `46ccadde...`, v1.system.md `06ba9606...`, v2.json `0a53c2ea...`, v2.system.md `4142a4ed...`; `git status` clean for that folder); no model request, no network connection (the end-to-end script blocks `socket.connect` and counted 0 attempts); no `/api/agent-versions/*` call except the route-enumeration test under public-demo mode against a temp DB (403 expected and observed); `backend/.env` not read; nothing committed; Task 8 not touched; optional 7.4 and 7.5 not done (deferred by the owner). `backend/data/incidentiq.sqlite` SHA-256 `e7cd8b4f1b95df3e513099d645ddb274d87ad1688d24cc36292377c327f6da61` before and after every command (no -wal/-shm sidecars).
### 7.1 Backend (`backend/tests/test_readonly.py`, 9 new tests, file now 22 tests)
- `registered_routes()` walks `app.routes`, including routers added with `include_router` (FastAPI 0.165 wraps them in a private `_IncludedRouter`; the walk uses its `effective_route_contexts()`). `test_route_enumeration_matches_the_openapi_schema` fails if the walk misses any operation that `app.openapi()` documents, so a FastAPI upgrade cannot silently shrink the enumeration.
- `test_every_non_get_route_is_refused_with_403_in_public_demo_mode`: 23 non-GET operations found (all POST: agent-versions rollback and activate, benchmarks, loghub and petshop import, evaluation proposals, incident upload, detections, investigations, merge, notes, services, severity, status, investigation cancel and evaluations, model verify, notifications read-all and read, proposal status, sources, source enabled and sync). Path parameters are filled with `dummy`; `INCIDENTIQ_PUBLIC_DEMO=on`, `INCIDENTIQ_READ_ONLY` unset, no model variables, temp DB from `conftest`. **Every one returned 403; row counts of every table unchanged.** This is the guard for new routes: a new non-GET route that is not blocked makes the test fail with its method, path and status.
- `test_an_unregistered_path_with_a_write_method_is_also_403_in_public_demo_mode` (PUT, PATCH, DELETE, POST on a path that does not exist).
- `test_scheduler_stays_off_in_public_demo_mode`: `INCIDENTIQ_SCHEDULER=on` plus public demo; the app lifespan never starts `scheduler.run_forever`.
- `test_heldout_labels_are_withheld_outside_the_evaluation_report_in_public_demo_mode`: a held-out copy of `ctrl_healthy`; on a writable instance the evaluation report shows `ground_truth.split == heldout`; after switching to public demo the report has no `ground_truth`, carries `ground_truth_withheld`, the `insufficient_evidence_handling` status and the `INSUFFICIENT_EVIDENCE` code are withheld, and the evaluation list, incident detail and incident list contain no `ground_truth` or `expected_outcome`.
- `test_mcp_server_tool_set_is_read_only`: the in-process FastMCP tool list equals the ten read tools and every name starts with get, list, search or compare (no create, run, activate, update or delete tool).
- **Result: no defect.** All 9 passed on the first run, so no fix was needed and `backend/app/readonly.py` is unchanged (SHA-256 identical before and after). Mutation checks, temporary and reverted (`sha256sum -c` OK): adding `DELETE` to `SAFE_METHODS` failed the unregistered-path test (404 instead of 403); adding `POST` to it failed the enumeration test and listed the unblocked routes (409, 404, 422, ...). Both ran against temp databases.
### 7.2 Frontend proxy (`frontend/src/server/backend-proxy.test.ts`, 43 tests now, 15 new: 10 methods plus 5 tests)
- Under `INCIDENTIQ_PUBLIC_DEMO=on` (and with `INCIDENTIQ_READ_ONLY` explicitly `off`), `forward` refuses POST, PUT, PATCH, DELETE, HEAD, OPTIONS, PURGE, MKCOL and lowercase `post` and `delete` without calling the injected fetch: POST gets 403 (read-only), the other methods get 405. A GET is still forwarded to `INCIDENTIQ_API_URL`.
- Backend address: the proxy source reads exactly `INCIDENTIQ_API_URL`, `INCIDENTIQ_MAX_BODY_BYTES`, `INCIDENTIQ_PUBLIC_DEMO`, `INCIDENTIQ_READ_ONLY` (asserted from the source text), and only `INCIDENTIQ_API_URL` names an address. With decoy variables set (`NEXT_PUBLIC_INCIDENTIQ_API_URL`, `NEXT_PUBLIC_API_URL`, `INCIDENTIQ_BACKEND_URL`, `API_URL`, `BACKEND_URL`) the request goes to `http://127.0.0.1:8000` when `INCIDENTIQ_API_URL` is unset and to `INCIDENTIQ_API_URL` when set.
- `NEXT_PUBLIC_` search over `frontend/` excluding `node_modules`, `.next`, `test-results` (all text files, via `grep -rIn` and a test that walks the tree): the only matches are `src/migration.test.ts` (an assertion that the string is absent) and the new proxy test (same). **No `NEXT_PUBLIC_` variable exists; none holds a backend address or secret.** Elsewhere in the repository the string appears only in `docs/REAL_MODEL_VERIFICATION.md:48` ("never put it in `NEXT_PUBLIC_*`"). `docker-compose.yml`, both Dockerfiles and `.env.example` contain none.
- **What `INCIDENTIQ_PUBLIC_DEMO` does on the frontend side** (code read): only `readOnly()` in `src/server/backend-proxy.ts` reads it, server-side, at request time (`export const dynamic = 'force-dynamic'` on both route handlers). It makes `forward` answer POST with 403. The browser never sees the variable. The UI banner and disabled buttons come from the backend `/health` field `read_only`, not from the frontend variable.
- **docker-compose**: `INCIDENTIQ_PUBLIC_DEMO` and `INCIDENTIQ_READ_ONLY` are passed under the same names, with the same defaults (`off`), to both `backend` and `frontend` services. Same variable name on both sides: confirmed.
### 7.2 Gaps recorded (none fixed; none blocks the read-only guarantee)
1. `forward` refuses HEAD with 405 (it forwards only GET and POST). The requirement says refuse every method other than GET or HEAD; refusing HEAD as well is stricter, not weaker. Next.js route handlers export only GET and POST. Left as is.
2. The two layers are configured independently. If the proxy has public demo on and the backend does not, the UI shows no read-only banner and the write buttons stay enabled, and the proxy answers 403. The reverse (backend on, proxy off) is safe because the backend refuses. Compose sets both from one variable, so the only way to get the mismatch is to set them separately.
3. `frontend/.env.example` says `INCIDENTIQ_API_URL` is "read by next.config.ts when Next.js starts". That is stale: `next.config.ts` says, and the code does, that it is read at request time by `backend-proxy.ts`. Comment only; not changed (outside this task).
4. Write controls other than "Run investigation" and "Run benchmark" are not hidden or disabled in read-only mode (see 7.3).
### 7.3 Frontend saved-run display (`frontend/src/components/public-demo.test.tsx`, new, 10 tests)
- No model variables: the test removes `INCIDENTIQ_MODEL_*` and `OPENROUTER_API_KEY` from the environment and asserts they are absent. Rendered from stored data only, with `/health` reporting `read_only: true`, `ai_investigator_available: false`: the app shell and incident with its stored evidence, the investigation report, the evaluation lab, the graph, and the benchmarks list.
- **Failing first (3 of 10 failed on the unchanged code, 7 passed):** the saved real-model run in `RunReport` showed provider and model id but no wording distinguishing it from a live investigation; the graph AI-claim panel (`NodePanel`) named the model but did not say it came from a saved run; the benchmark rows showed the model id but no "saved" wording. Real defect in Requirement 14.5, fixed in existing components, minimal edits:
  - `frontend/src/components/RunReport.tsx`: for a run that is not queued or running, a line with `aria-label="Saved run notice"`: "Saved run of `<model id>`, read from the stored record. This page does not call a model and is not a live investigation." Active runs do not get it (tested).
  - `frontend/src/components/graph/NodePanel.tsx`: "AI claim from model `<id>`, stored with a saved run." (the old text is a prefix, so the existing graph unit test and the e2e `AI claim from model protocol-stub` still match).
  - `frontend/src/components/improvement/ImprovementScreen.tsx`: benchmark rows that are not running end the status part with "· saved result".
  - The Evaluation Lab already said "computed from the saved run. No model is called." and lists `model_id · agent version` per run; the test pins both.
- After the fix: **10 of 10 pass**; the real model id `nvidia/nemotron-3.5-super-vl:free` appears in each saved-run view.
- Write controls in public-demo mode (verified by reading the code, then pinned by tests): disabled from `/health` are "Run investigation" (reason "Read-only demo instance" shown) and "Run benchmark" ("Benchmarks need a model: Read-only demo instance"). **Gap, no test can assert otherwise today:** these stay enabled and rely on the proxy and backend 403: incident upload ("Import evidence", once a file is chosen), "Evaluate run" and "Create improvement proposal", detection run, incident status, severity, services, notes and merge, source add, sync and toggle, dataset import, notifications mark-read, "Roll back", "Activate" and "Force", proposal apply and reject. The new test `shows the 403 from the server when a write is attempted` pins the current behavior: the server's read-only message is shown in an alert and nothing new appears. Hiding or disabling those controls from `health.read_only` is a separate, larger UI change; **owner decision needed** (it is not required by 14.4 or 14.5 and does not affect safety, because the backend and proxy refuse every write).
### End-to-end in public-demo mode without credentials (`scripts/verify/public_demo_no_credentials.py`, new)
- Command (from `backend/`): `env -u INCIDENTIQ_PUBLIC_DEMO .venv/bin/python ../scripts/verify/public_demo_no_credentials.py`. The script opens the real DB `mode=ro&immutable=1`, copies it with the SQLite backup API to a temp file, sets `INCIDENTIQ_PUBLIC_DEMO=on INCIDENTIQ_SCHEDULER=off INCIDENTIQ_ENV_FILE=/nonexistent-incidentiq.env`, removes every model variable, blocks `socket.connect`, and drives the app with TestClient. Exit code 0; 38 checks ok, 0 failed.
- `/health`: `read_only: true`, `ai_investigator_available: false`, reason "Read-only demo instance". Incidents list: `ctrl_healthy`, `ctrl_misleading`, `ctrl_insufficient`, `sample_checkout` (200). Stored investigation `run_27fd846385af4477` (200): status succeeded, agent v1, provider openrouter, model `nvidia/nemotron-3.5-super-vl:free`, served model the same, cost 0.0, 13 steps; its evaluation list holds `eval_7cec4e00a85a4092` and `GET /api/evaluations/{id}` returns 200. For each incident: evidence, graph, timeline, investigations (200). Benchmarks: `bench_274fe7b9b92d4674` (v2, completed) and `bench_064f7d8aeaf34d69` (v1, completed), each by id, plus `/api/benchmarks/compare` (200). Proposals: `prop_0c7f89ebddb3423b` list, detail and kiro-task (200). Agent versions (active v1), regressions (200). Writes refused: POST `/api/benchmarks`, POST investigation, POST activate all 403. Network connection attempts: 0. Source DB hash and sidecars unchanged.
### Verification
- `scripts/hooks/check.sh all` (repo root, one run): backend **480 passed** in 209 s (471 + 9 new in `test_readonly.py`), benchmark manifests 4 checked 0 problems, frontend `tsc --noEmit` clean and vitest **8 files, 140 tests passed** (115 before; +15 in `backend-proxy.test.ts`, +10 in `public-demo.test.tsx`), result line `== result: PASS`.
- `npm run e2e` (frontend files changed): `next build` then Playwright **35 passed** (38.5 s). It uses its own temp DB and the protocol stub; the real DB hash was identical before and after.
- Files changed: `backend/tests/test_readonly.py`, `frontend/src/server/backend-proxy.test.ts`, `frontend/src/components/public-demo.test.tsx` (new), `frontend/src/components/RunReport.tsx`, `frontend/src/components/graph/NodePanel.tsx`, `frontend/src/components/improvement/ImprovementScreen.tsx`, `scripts/verify/public_demo_no_credentials.py` (new), `docs/KIRO_BUILD_LOG.md`. No backend source file changed.

## 2026-11-29: post-task checks for Tasks 7.1, 7.2, 7.3 and parent Task 7 (STEP 0)
No code or test file changed between the end of the Task 7 dispatch and the start of the Task 9.1, 9.2, 8.2 dispatch (checked with `find backend frontend scripts docs README.md .kiro -newer docs/KIRO_BUILD_LOG.md`; only `.kiro/specs/submission-freeze-readiness/tasks.md` and `tasks.meta.json` were newer). Recorded: **the Task 7 post-task checks are covered by the Task 7 run at that exact code state: `scripts/hooks/check.sh all` PASS with backend 480 passed, Vitest 140 passed (8 files, typecheck clean), and `npm run e2e` 35 passed.** `check.sh` was not re-run for this purpose. The fresh full run below belongs to Tasks 9.1, 9.2 and 8.2.

## 2026-11-29: Tasks 9.1, 9.2 and 8.2 (documents corrected, secret scan, unreadable-secret test)
Not marked completed by the executing agent. Constraints kept: v1 active; `backend/agent_config/`, `backend/scoring_config/`, `docker-compose.yml`, both Dockerfiles and every secret-file permission untouched (`git status` clean for those paths; `backend/.env` mode `-rw-------`, unchanged, never read or printed); no model request; no `/api/agent-versions/*` call; nothing committed; Task 8 other than 8.2 not touched (8.1, 8.3 and 8.4 stay unchecked). `backend/data/incidentiq.sqlite` SHA-256 `e7cd8b4f1b95df3e513099d645ddb274d87ad1688d24cc36292377c327f6da61` after the run, equal to the last recorded baseline (Task 6.5); `backend/data/` holds only that file. The full check below ran only against temporary databases.

### 8.2 Unreadable secrets file (`backend/tests/test_env_config.py`, 2 new tests, file now 10 tests)
- `test_unreadable_env_file_logs_only_file_name_and_error_type`: creates a real file with credential-shaped content, then `chmod 000`; skips if the process can still read it (root; the run here was uid 1000, so it ran). Calls `envfile.load_env_file` and asserts: it returns `[]`, loads nothing, logs at least one record, the log contains the file name and `PermissionError`, and contains none of: the fake key, any variable name from the file, any value, the directory path, and no record carries `exc_info`.
- `test_backend_starts_without_a_model_when_the_secrets_file_is_unreadable`: points `INCIDENTIQ_ENV_FILE` at the unreadable file, removes the model variables, starts the app (`TestClient` lifespan). `/health` is 200 with `ai_investigator_available: false` and a reason, `GET /api/incidents` is 200, `POST /api/incidents/sample_checkout/investigations` is 503, the key never appears, and no model variable was set in `os.environ`.
- **Result: passed on the current code (10 passed). Not a defect, so no source change** (`backend/app/envfile.py` already logs `path.name` and `type(exc).__name__`; its SHA-256 is identical before and after). The test files are restored to mode 600 in a `finally` block; only temporary files were chmod'ed. No real secret-file permission was changed.
- Mutation check (temporary, reverted, `sha256sum -c` OK, `git diff --stat app/envfile.py` empty): changing the log call to print the full path and the exception text made both new tests fail (`Permission denied: '/tmp/.../locked-dir/secret-model.env'` in the log), so the tests do detect a leak of the path.
- Scope: this covers Requirement 15.3 only. Requirements 15.1 and 15.2 (credentialed container reads its mounted secret as uid 10001) are **not verified** (deferred by owner decision of 2026-11-29; 8.1, 8.3, 8.4 unchecked).

### 9.2 Secret scan of Git-tracked files (pattern categories only; no matched value printed)
- Scope: `git ls-files` (239 tracked files) with `grep -IlE` (file names only), plus the modified working-tree files named below. Run before this log entry was written; this entry contains no secret.
- Tracked-path checks: **no** tracked file matches `.env`, `.env.*` (other than `.env.example`), `.env.compose`, `*.sqlite`, `*.sqlite3`, `*.db`, `-wal`, `-shm`, `*.pem`, `*.key`, `id_rsa`, `*.p12`, `*.pfx`. Only `backend/.env.example` and `frontend/.env.example` are tracked, and the example files hold no secret value (`test_env_example_has_no_values_for_secrets` passes). `git check-ignore -v` shows `backend/.env` (`.gitignore:8`), `backend/.env.compose` (`.gitignore:9`, `.env.*`) and `backend/data/incidentiq.sqlite` (`.gitignore:12`, `*.sqlite`) ignored. `backend/.env` exists locally and is ignored (`!!` in `git status --ignored`). `.kiro/` is at the repository root and tracked (33 tracked files, including `.kiro/specs/submission-freeze-readiness/design.md`).
- Pattern categories scanned, and the files each hit:
  1. OpenRouter/OpenAI-style keys, strict (`sk-or-v1-` + 16 or more alphanumerics, `sk-proj-`, `sk-` + 32 or more alphanumerics): **0 files**.
  2. Any `sk-or-` string: 4 test files (`backend/tests/openrouter_fakes.py`, `test_model_policy.py`, `test_model_probe.py`, `test_runner.py`). Classified without printing values: the known fake placeholder `sk-or-v1-TEST-never-leak` (24 characters) in `test_model_policy.py` and `test_runner.py`, and two shorter fake or prefix-only strings (12 and 8 characters) in `openrouter_fakes.py` and `test_model_probe.py`, too short to be a key. **Accepted false positives (test placeholders).**
  3. AWS access key id (`AKIA`/`ASIA` + 16): 1 file, `backend/tests/test_security_hardening.py`, line 11, a redaction-test input whose 16-character body is the alphabet in order. **Accepted false positive (fake test input).**
  4. AWS secret key assignment: 0 files.
  5. Private key block (`-----BEGIN ... PRIVATE KEY-----`): 1 file, `backend/tests/test_security_hardening.py`, line 12, a redaction-test input with the body `MIIabc` (not a key). **Accepted false positive.**
  6. Bearer token literal of 20 or more characters: 0 files.
  7. GitHub token formats, Slack, Google API key and GitLab token formats: 0 files.
  8. JWT-shaped (`eyJ...` `.eyJ...` `.sig`): 1 file, `backend/tests/test_security_hardening.py` (redaction-test input; the header and payload are the public jwt.io sample, subject `1234567890`). **Accepted false positive.**
  9. A 32-or-more-character hex or base64 value assigned to a `*KEY`, `*TOKEN`, `*SECRET` or `*PASSWORD` name: 0 files. A literal non-empty value assigned to such a name in env-style lines: 0 files.
- Working-tree files modified in this session, scanned with the same strict patterns: `README.md`, `docs/ROADMAP.md`, `docs/DEMO_PLAN.md`, `backend/tests/test_env_config.py`: **0 matches each** (`test_env_config.py` holds only the pre-existing fake `sk-env-file-SECRET-abc123`, which is not a real key format). This log entry was scanned after writing (see Verification).
- **Not done:** the scan did not compare tracked files against the value of the real key in `backend/.env`, because reading that file is not permitted in this task. Result: **no secret found in tracked files by pattern; the only matches are five test placeholders in `backend/tests/`.**

### 9.1 `README.md`, `docs/ROADMAP.md`, `docs/DEMO_PLAN.md`
Every statement was checked against this log before it was written. The statements that no real-model investigation exists were replaced: `README.md` heading (old line 7) and "Not verified yet" paragraph (old line 59), `docs/ROADMAP.md` M1 row (old line 25) and M4 row, `docs/DEMO_PLAN.md` intro (old line 3) and checklist (old line 17).
- **`README.md`:** the status heading now says what ran and what did not; a new section "What has and has not been run" has separate labeled statements: real-model runs (four v1 runs of 2026-11-28 with run ids, 8 evaluations; the 2026-11-29 paired benchmark `bench_064f7d8aeaf34d69` v1 vs `bench_274fe7b9b92d4674` v2, 1 improved, 2 regressed, 1 unchanged, guard `regressions:2`, owner rejected, v1 active; requests 31 + 36 = 67, 69 with the probe); limits (n = 4, one run per version, dev suite, v2 written after these failures, versions differ in limits, reviewer finding on v2 rules, v1 no answer on `sample_checkout` and `ctrl_misleading` today versus diagnosed on 2026-11-28 with identical config hashes, cause not measured); proposals kept apart (`prop_4af6fa5772bd4e1b` stub-derived from deleted `/tmp/iq_m4demo`, v2 written from it; `prop_0c7f89ebddb3423b` real-model-derived from `eval_7cec4e00a85a4092`, pending, not applied); stub runs and test doubles; verified without a model (read-time sanitization, public read-only checks, backend 480, Vitest 140, e2e 35, and the accepted residuals: `ctrl_*` ids, held-out score and cap visibility, dev-case evaluation endpoint returns ground truth by design, UI write controls not hidden in read-only mode); not run (v3 not started, repeated pairs, held-out and PetShop benchmarks, live CloudWatch/OpenSearch, public deployment, credentialed Docker secret mount deferred, authentication). The M4 bullet that said v2 "was written from a real proposal" was wrong and now says stub-derived. "Local development only" and the no-authentication warning are kept.
- **`docs/ROADMAP.md`:** all twelve modules and milestones M0 to M6 kept. The M1, M4 and M6 status cells were updated, and a section "Real-model status (2026-11-29)" with the same separate statements was added at the end.
- **`docs/DEMO_PLAN.md`:** the intro now separates real-model results that may be shown, stub runs, and work not run; the AI Investigation and Improvement Loop rows use saved real-model records and the real-model v1/v2 comparison with the guard block, and say v2 came from a stub-derived proposal and is not shown to be better; the Evaluation Lab row no longer implies a PetShop run; the checklist records that real-model runs exist and that v3, held-out and PetShop benchmarks have not run. The recording itself has not been made.
- Count source: backend 480 and Vitest 140 and e2e 35 are the Task 7 values above; the fresh run below gives backend 482 (with the two 8.2 tests).
- Not claimed anywhere: that v2 is better, any v3 result, any held-out or PetShop benchmark result, any live CloudWatch/OpenSearch result, any deployment.

### Verification
- `cd backend && .venv/bin/python -m pytest -q -p no:cacheprovider tests/test_env_config.py`: 10 passed (8 existing + 2 new).
- `scripts/hooks/check.sh all` (repo root, one run after the last file edit except this log): **`== result: PASS`**. Backend **482 passed** in 203.62 s (480 + 2 new). Benchmark manifests 4 checked, 0 problems. Frontend `tsc --noEmit` clean, Vitest 8 files, **140 passed**. `npm run e2e` was not re-run: no frontend or backend source file changed since the Task 7 e2e run (35 passed); this task changed one backend test file and three documents.
- Files changed: `backend/tests/test_env_config.py`, `README.md`, `docs/ROADMAP.md`, `docs/DEMO_PLAN.md`, `docs/KIRO_BUILD_LOG.md`.
## 2026-11-29: Task 10 checkpoint (submission blockers: full suite and commit)
Constraints kept: v1 active, nothing activated; `backend/agent_config/`, `backend/scoring_config/`, `docker-compose.yml`, both Dockerfiles and every secret-file permission untouched; no model request; no `/api/agent-versions/*` call; `backend/.env` never read or printed; nothing pushed. Task 8 (8.1, 8.3, 8.4) not touched.
### STEP 0: pending post-task checks for 9.1, 9.2, 8.2 and parent Task 9
The previous dispatch ran `scripts/hooks/check.sh all` (backend 482 passed, Vitest 140 passed, typecheck clean) at the same code state as this checkpoint (no code or test file was changed between that run and this one; this entry is the only edit). The fresh full run below covers the pending PostTaskExec hooks for 9.1, 9.2, 8.2 and parent 9.
### Results (this checkpoint, one run each)
| Check | Result |
|---|---|
| Backend `cd backend && .venv/bin/python -m pytest -q -p no:cacheprovider` | **482 passed** in 201.07 s |
| Frontend `npm run typecheck` (`tsc --noEmit`) | clean, no errors |
| Frontend `npm test` (Vitest) | **8 files, 140 tests passed** |
| Frontend `npm run e2e` (`next build`, then Playwright; own temp DB, protocol stub model) | **35 passed** in 38.6 s |
| `scripts/hooks/check.sh evaluator` | **121 passed** in 38.70 s, `== result: PASS` |
| `scripts/hooks/check.sh all` | backend **482 passed** in 190.03 s; manifests 4 checked, 0 problems; typecheck clean; Vitest **140 passed** (8 files); `== result: PASS` |
- Database check: SHA-256 of `backend/data/incidentiq.sqlite` before all runs, after e2e and evaluator, and after `check.sh all`: `e7cd8b4f1b95df3e513099d645ddb274d87ad1688d24cc36292377c327f6da61` each time, equal to the expected value. `backend/data/` holds only that file.
- No failure occurred, so no Requirement 12 fix was needed.
### Not verified, deferred by owner decision of 2026-11-29 (Task 8)
- Requirement 15.1 (credentialed container reads its mounted secret as uid 10001): **not verified**.
- Requirement 15.2 (secret-file protections: host file not readable by group or other, container non-root, with the secret readable): **not verified**.
- The Compose change of 8.3 (`docker-compose.yml`, `docs/DEPLOYMENT.md` update, empty-secrets public-demo start): **not made, not verified**.
- Tasks 8.1, 8.3 and 8.4 are **unchecked**. None of them is marked passed. The `pre-phase3-containers` tag of 8.1 does not exist yet and must exist before 13.1 if Phase 3 resumes.
- Requirement 15.3 (unreadable secrets file logs only file name and error type, backend starts without a model) is covered by **8.2 only**, which passed (see the 8.2 entry above).
### Other items intentionally not done or still open at this checkpoint
- Optional property tests not written: 2.8, 2.9, 2.10, 2.11, 6.7, 7.4, 7.5.
- Phase 2 (11.x, held-out robustness) not started.
- Tasks 13 and 14 not started: demo snapshot, container verification and HTTPS instructions.
- Tasks 15.1 to 15.4, 15.7 and 16 not done.
- Owner question: in read-only mode the UI write controls other than "Run investigation" and "Run benchmark" stay enabled; the server returns 403 (see 7.3).
- Documented gap: the proxy and the backend each read `INCIDENTIQ_PUBLIC_DEMO` separately, so the two flags can be set inconsistently.
- Owner question: `GET /api/evaluations/{id}` for dev cases returns ground truth and stored text by design. Whether the public demo should serve dev-case ground truth at all is undecided.
- Accepted residuals: `ctrl_*` incident ids, visibility of the held-out score and cap, and visibility of the held-out comparison improved/regressed outcome.
- The demo snapshot and every SQLite file stay out of Git.
### Commit
Staged by explicit path only (never `git add -A` or `.`); `backend/data/`, `*.sqlite*`, `backend/.env`, `/tmp` outputs and backups not staged. Secret-pattern scan of the staged diff (added lines only, 12 pattern categories as in the 9.2 entry): **0 matches** for strict OpenRouter/OpenAI-style keys, AWS key ids, private-key blocks, bearer tokens, GitHub/Slack/Google tokens, JWT shapes and long values assigned to `*KEY`/`*TOKEN`/`*SECRET`/`*PASSWORD` names. The only hits are the prefix strings `sk-proj-` and `sk-or-` and the known fake placeholders `sk-or-v1-TEST-never-leak` and `sk-env-file-SECRET-abc123`, all in the descriptive text of this log (accepted false positives). Staged paths contain no `backend/data/`, `*.sqlite*`, `.env` or `/tmp` file. Tag: `post-submission-blockers`. Not pushed. The commit SHA is not written here because a commit cannot contain its own hash; it is in the final report and in `git log`.

## Task 7.4 and 7.5: property tests for public-demo read-only blocking (2026-11-29)
Optional tasks written at the owner's explicit request, which overrides the earlier deferral. Covers the pending PostTaskExec hooks for 7.4 and 7.5. No model requests; backend tests ran under `INCIDENTIQ_PUBLIC_DEMO=on` with a temp database (TestClient), never against the real database.
- **7.4** `backend/tests/test_readonly.py::test_property_every_non_get_route_is_blocked_in_public_demo_mode` (Hypothesis, `max_examples=150`, `deadline=None`, function-scoped-fixture health check suppressed). Each example draws either a registered non-GET `(method, path)` or any of POST/PUT/PATCH/DELETE on any registered path, fills every `{param}` with arbitrary percent-encoded text, sends an arbitrary JSON body (or none), and asserts HTTP 403 and unchanged row counts in every table. Result: 150 passing, 0 failing, 2 invalid (Hypothesis filter retries) in the generate phase.
- **7.5** `frontend/src/server/backend-proxy.test.ts`, describe "property: public-demo mode refuses every non-GET/HEAD /api/* request at the proxy" (fast-check, `numRuns: 200`). Generated methods (standard, mixed case, custom tokens; GET, HEAD and the three methods the Request constructor rejects excluded), `/api/*` paths and queries. Asserts 403 for POST and 405 for every other method, with the fetch mock never called, also with `INCIDENTIQ_READ_ONLY=off`.
- Both carry the tag "Feature: submission-freeze-readiness, Property 10 ... Validates: Requirements 14.1, 14.3" (backend) and "... 14.2" (frontend).
- Defects found by the properties: none. No production code changed.
- Commands: `.venv/bin/python -m pytest -q tests/test_readonly.py --hypothesis-show-statistics` (23 passed); `npm run typecheck` (clean); `npm test` (8 files, 141 passed, was 140); one `scripts/hooks/check.sh all` (PASS; backend collects 483 tests, was 482; Vitest 141; manifests and typecheck clean). e2e not run: no UI code changed.
- **Database integrity note.** At the start of this task `backend/data/incidentiq.sqlite` had SHA-256 `e7cd8b4f…6da61`. After the first run its hash was `24ec7668…caaa` (mtime 2026-11-29 19:23:10 +03, one new `evaluations` row `eval_b9012ef68a694171` for the saved real run `run_3af348dbfb3743e5`, created 16:23:10 UTC). Re-running `tests/test_readonly.py`, the Vitest file and the full `check.sh all` left the file's mtime unchanged, and the tests only use the per-test temp database (`INCIDENTIQ_DB_PATH` from `conftest.py`) and `ScriptedProvider`, so they cannot evaluate that saved run. The cause is not established; something else with access to that file is active (the `backend/data` directory mtime keeps changing from SQLite WAL files being created and removed). The file was not reverted or edited by this task and is not committed. The owner should check who evaluated `run_3af348dbfb3743e5` at 19:23 and decide whether the original hash matters.

## 2026-11-29: Incident X-Ray V1 (1/3), Tasks 20.1 to 20.3
Owner constraints kept: v1 active, no activation, no `/api/agent-versions/*` call, no model request, `backend/agent_config/`, scoring config and container files untouched, `backend/.env` not read, no new dependency, nothing pushed. No Story UI.
### 20.1 Provenance and baseline (read-only)
- `backend/data/incidentiq.sqlite` changed outside the agent's tasks: `e7cd8b4f…6da61` became `24ec766860e41bf0ca06cb9aeec0ba009a62696e67f9f53e5b160470f634caaa` (**new baseline, full value**). Same hash at the start of this dispatch and after every run below. **Cause UNCONFIRMED.** The row is retained; the database was neither restored nor deleted.
- Extra row: `evaluations.eval_b9012ef68a694171`, `run_id` `run_3af348dbfb3743e5`, created `2026-11-29T16:23:10.516979+00:00`, evaluator 1.1.0, scoring config v1, `verification_status` verified, `overall_score` NULL. The other evaluation of that run is `eval_8bb76284dfc4404c` (07:30:52Z). The two rows differ only in `id`, `created_at` and `metrics_json`.
- Method: both files opened with `mode=ro&immutable=1`, compared per table with the pre-6.5 backup `~/incidentiq-backups/incidentiq.pre-6.5-proposal.20261129T142935Z.sqlite`. Rows added since the backup, per table (backup → current): `evaluations` 16 → 17 (+1, the row above), `improvement_proposals` 0 → 1 and `proposal_events` 0 → 1 (+ `sqlite_sequence` 1 → 2; these are the 6.5 proposal rows), every other table equal with 0 rows added or removed: benchmark_cases 8, benchmark_runs 2, detection_runs 4, evidence 25, incident_events 9, incidents 4, investigation_citations 114, investigation_runs 12, investigation_steps 183, model_verifications 4, schema_migrations 8; agent_version_events, app_settings, notifications, source_syncs, sources 0.
- No model request is indicated: no `investigation_runs` or `investigation_steps` row is newer than 08:00Z on 2026-11-29; the evaluation package imports no provider or HTTP client; the new row has the same content as the earlier evaluation of that run apart from the three fields above. `model_probe --capacity-only` (run against a temporary copy of the database so the real file stays untouched) reports used 0 of 1000. No earlier reading exists for 16:23Z, so "did not change" is **not** established by the counter; the counter is also known to lag (2.6 entry).
- Cause not concluded.
### 20.2 Bounded, paginated evidence read
- Why: `GET /api/incidents/{id}/evidence` returned at most 200 rows ordered by `source_line` with no total, so dense incidents were silently truncated and rows were not time-ordered.
- Contract: query params `query` (unchanged), `limit` 1..500 (default 200), `offset` >= 0 (default 0), `order` `line` (default) or `time`; HTTP 422 outside these bounds. Response `{items, total, limit, offset, truncated}` (`truncated` = rows remain after this page). `order=time`: timed rows by instant of `ts_utc`, then `source_file`, `source_line`, `id`; untimed rows last in the same tie-break. Time order compares parsed instants, because fractional-second strings do not sort correctly as text.
- Code: `backend/app/store.py` (`list_evidence` gained keyword-only `offset`, `order`; new `count_evidence`), `backend/app/main.py`. The only caller of `list_evidence` is that endpoint. Read-only; works under `INCIDENTIQ_PUBLIC_DEMO=on`.
- Tests: `backend/tests/test_evidence_pagination.py`, 18 tests. Failing-first run before the implementation: 17 failed, 1 passed. After: 18 passed.
### 20.3 Pure X-Ray model
- `frontend/src/components/xray/xrayModel.ts` and `xrayModel.test.ts` (24 tests); `frontend/src/lib/api.ts` gained `EvidencePage` and `Evidence.kind?`. No React, network or clock. A guard test checks that the module exports no edge/cause/propagation function and emits no edge-like field.
### Verification
- Backend `.venv/bin/python -m pytest -q`: **501 passed** (483 + 18). Frontend `npm run typecheck` clean; `npm test`: 9 files, **165 passed** (141 + 24). One `scripts/hooks/check.sh all`: `== result: PASS`. e2e not run (no UI change; baseline 35).
- The pending hooks for Tasks 7.4 and 7.5 are covered by that final `check.sh all` run.
- Commit by explicit paths; `docs/DEMO_PLAN.md` (Task 15.5 partial edit) left as is.
## 2026-11-29: Incident X-Ray V1 (2/3), Tasks 20.4 and 20.5
Frontend only; no backend change, no model request, no new dependency (lucide-react icons only), no write request from X-Ray. Nothing pushed. Investigation Lens and Trust Lens (20.6, 20.7) not started: `XRayScreen` only has the hooks for them (`citations`, `sidePanel`, selection state lifted in the screen, `highlightIds`/`invalidIds` on the canvas).
- **20.4** `frontend/src/components/xray/`: `XRayCanvas.tsx` (SVG lanes, UTC axis, severity markers by colour and shape plus text, pixel clusters with a member list, untimed list, roving tabindex), `EventInspector.tsx`, `FilterBar.tsx`, `XRayScreen.tsx`, `xrayView.ts` (axis ticks, marker styles, filter state; pure). Data comes only from `GET /api/incidents/{id}/evidence?order=time&limit=500&offset=…`, paged until `truncated` is false or 2000 rows (then a "Showing N of TOTAL" warning). The legend states that position is not causation.
- **20.5** Route `app/xray/[incidentId]/page.tsx`; `nav.ts` gained the `xray` route and `?evidence=<id>` for `xray` and `graph` (parse and build, encoded). Links: IncidentExplorer "X-Ray", sidebar "Incident X-Ray", graph header "X-Ray", inspector "Open in Evidence Graph", `NodePanel` "Open in X-Ray", `EvidenceChip` card "Show in X-Ray" (uses the `incident_id` that `GET /api/evidence/{id}` already returns, so no refactor). `GraphScreen` selects node `ev:<id>` once per `?evidence` value, or shows a notice when the node is not drawn. Investigation and evaluation screens were not linked (not cheap without new data flow).
- Verification: `npm run typecheck` clean; `npm test` 11 files, **205 passed** (was 165: +21 X-Ray component, +8 xrayView, +4 graph, +1 EvidenceChip, +6 routing and route files); `npm run e2e` **39 passed** (35 existing + 4 new in `e2e/m6-xray.spec.ts`, which 20.8 may extend). `backend/data/incidentiq.sqlite` SHA-256 unchanged before and after (`24ec7668…caaa`).
- Screenshots (not in Git): `/tmp/xray-sample.png`, `/tmp/xray-dense.png` (91 synthetic events uploaded to the throwaway e2e database), `/tmp/xray-narrow.png` (800px). Visual defects found and fixed: canvas minimum width 900 clipped the right end at 1500px (now 560); list bullets and indent from the global `ul` rule on member and legend lists; cluster badges overlapping (threshold 22 to 30 px).
- The final `scripts/hooks/check.sh all` run below also covers the pending post-task hooks for Tasks 20.1 to 20.3.
## 2026-11-29: Incident X-Ray V1 (3/4), Tasks 20.6 and 20.7
Frontend only; no backend, `backend/data`, agent_config, scoring or container change; no new dependency; no model request; nothing pushed; no Story UI. The lenses issue GET requests only.
- **20.6 Investigation Lens** (`xray/InvestigationLens.tsx`, `EventChip.tsx`): reads `GET /api/incidents/{id}/investigations` (latest run by `created_at`, selector when several) and `GET /api/investigations/{run_id}` (for the stored `citations`). States: no run, queued/running, failed (reason), timed out, limit reached, cancelled, succeeded without answer, insufficient evidence ("no diagnosis"), diagnosed (labelled AI-inferred). Provenance: run id, provider/model, served model(s), agent version and config hash (8), saved time (UTC), tokens, "Saved run, not live". Cited ids are chip buttons that select, focus and scroll to the same event (clusters and the untimed list open as in the deep link). Canvas: dashed ring = cited, dotted ring = citation rejected, legend entries; marker aria-labels say "cited". Invalid citations list their reason; ids not among the loaded rows are disabled and say "not in loaded evidence". Hypotheses (stance + ids), claims and next checks appear only when stored. "Show only cited events" toggle.
- **20.7 Trust Lens** (`xray/TrustLens.tsx`): reads only `GET /api/investigations/{run_id}/evaluations`. `readEvaluation` copies an allow-list of fields, so ground truth, expected outcome, label hash, metric `details` and `criteria` can never be rendered. Shows verification status (verified, partially verified, unverified = "root-cause accuracy unverified", failed, withheld; any other value verbatim with an "unknown status" note), score or "Not scored", cap note and `score_note`, failures (code, severity, message as served), metrics with status (reuses `METRIC_STATUS`, now exported from `ScoreCard.tsx`, incl. withheld), evaluator/scoring/agent versions, link to the Evaluation Lab. Evidence ids in failures and in failed metrics are ringed on the canvas (square outline, legend "Flagged by evaluator") and are chips; ids of passing metrics are plain chips and are not flagged. "No evaluation yet" says evaluation is a separate step and has no button. Confidence is stated as self-reported, not verified, in both lenses.
- **Sanitized list endpoint** returns per evaluation: `id, run_id, incident_id, created_at, evaluator_version, scoring_config_version, scoring_config_hash, run_content_hash, verification_status, label_hash, overall_score, score_cap_applied, provider, model_id, agent_config_version, score{score_basis,score_note,scored_metrics}, metrics[{id,status,value,criteria,details,refs}], failures[{code,severity,message,refs}]`; never `ground_truth`. Not available: the case kind and split (a held-out evaluation is still served as `verified`, only its outcome-specific metrics are `withheld`, so the lens reports withheld metrics and not "held-out"), a coverage or hypothesis-quality value (the two placeholder metrics are `not_applicable`), and the label itself. `GET /api/evaluations/{id}` is never called (asserted in a test).
- **Graph edges: omitted.** `GET /api/incidents/{id}/graph` does supply `calls` edges with epistemic `observed` (from trace spans) and `supports`/`contradicts`/`proposes` edges with `inferred`, but the stored controlled incidents have no spans and the inferred edges only repeat the hypotheses already listed. The lens therefore makes no graph request and draws no edge, and says the Evidence Graph shows them.
- Layout: lenses sit in two panels under the canvas (not in the sticky inspector column, which would overflow). Screenshot at 1500px (`/tmp/xray-lens-full2.png`, not in Git) showed the canvas and lens panels stretched to the row height with empty space; fixed with `self-start` and `items-start`.
- Tests: Vitest `xray/lens.test.tsx` (27 tests), existing X-Ray test stub gained an empty `/investigations` route; Playwright +1 in `m6-xray.spec.ts` (saved run via the stub model in the e2e database, rings, chip selection, Trust Lens, no non-GET page request). Frontend `npm run typecheck` clean; `npm test` **232** (was 205); `npm run e2e` **40** (was 39); `backend/data/incidentiq.sqlite` unchanged (`24ec7668…caaa`). One `scripts/hooks/check.sh all`: PASS (covers the pending 20.4 and 20.5 hooks too).
- Known limits: the screenshot shows a diagnosed, evaluated stub run; invalid, missing, flagged and withheld states are covered by component tests only. Task 20.8 (public-demo test, remaining e2e paths) and 20.9 are not done.

## 2026-11-30: Incident X-Ray V1 (4/4), Tasks 20.8 and 20.9, checkpoint `xray-v1`
Task 20 was executed in four dispatches: (1/3) 20.1 to 20.3, (2/3) 20.4 and 20.5, (3/4) 20.6 and 20.7, (4/4) 20.8 and 20.9. Local commits only; nothing pushed or deployed; no model request (the e2e suite uses the protocol stub); no new dependency; no change to `backend/data`, `agent_config`, scoring, compose or Docker; Story UI not started.
### What was built
- **Backend (the one change):** `GET /api/incidents/{id}/evidence` gained `limit` (1..500, default 200), `offset` (>= 0, default 0) and `order` (`line` default, or `time`); HTTP 422 outside those bounds. Response `{items, total, limit, offset, truncated}`; `order=time` puts timed rows first by instant, then `source_file`, `source_line`, `id`, untimed rows last. Files: `backend/app/store.py`, `backend/app/main.py`, `backend/tests/test_evidence_pagination.py`.
- **Frontend, `frontend/src/components/xray/`:** `xrayModel.ts` (pure model: lanes, clusters, filters, citation linking), `xrayView.ts` (UTC axis, marker styles, filter state), `XRayCanvas.tsx`, `EventInspector.tsx`, `FilterBar.tsx`, `XRayScreen.tsx`, `InvestigationLens.tsx`, `TrustLens.tsx`, `EventChip.tsx`; route `frontend/src/app/xray/[incidentId]/page.tsx`; `lib/nav.ts` gained the `xray` route and `?evidence=<id>`.
- **Reused:** existing read endpoints (`/api/incidents`, `/api/incidents/{id}`, `/investigations`, `/api/investigations/{run_id}`, the sanitized `/api/investigations/{run_id}/evaluations`), `AppShell`/`AppProvider`, `IncidentExplorer` (X-Ray link), `GraphScreen` and `NodePanel` (`?evidence=` selection and back link), `EvidenceChip` ("Show in X-Ray"), `ScoreCard`, the existing e2e harness (stub model, own database under `/tmp/iq_e2e`).
### 20.8 tests added
- Vitest `xray/xrayPublicDemo.test.tsx` (3): read-only API and no model variable; X-Ray, both lenses and the evidence page render from stored data and issue only GET requests while the user selects and clears.
- Playwright `e2e/m6-xray.spec.ts` (+4): complete path (explorer, incident, X-Ray, mouse selection compared with `GET /api/incidents/{id}/evidence`, cited rings for a saved stub run, cited id selects the same event, Escape clears and refocuses the canvas, browser back from the graph opens X-Ray with no selection); keyboard-only path (Tab, arrows, Enter, Escape, no pointer); dense incident of 150 uploaded events (clusters appear, markers plus cluster members add up to 150); untimed bucket (events without a timestamp are off the canvas and selectable). The public-demo case is at Vitest level because the Playwright harness has no read-only project.
- Already covered before 20.8 and not duplicated: the 500-event model density and untimed bucket (`xrayModel.test.ts`), cluster open and untimed selection in `xray.test.tsx`, GET-only lenses in `lens.test.tsx`.
### Verification
- Backend `.venv/bin/python -m pytest -q`: **501 passed**. Frontend `npm run typecheck` clean; `npm test`: 13 files, **235 passed** (232 + 3). `npm run e2e`: **44 passed** (40 + 4), in 3 of 4 full runs. One run failed once in the existing test `m6-xray.spec.ts` "the inspector opens the same evidence in the graph" (timed out waiting for the "Open in Evidence Graph" link; the failure snapshot showed the Incident Explorer page). It passed in the next three full runs and in an m6-only run. The trace was overwritten by later runs, so the cause is not established; a click landing on another element during a layout shift is a hypothesis only.
- One `scripts/hooks/check.sh all`: `== result: PASS` (backend 501, manifests 4/0 problems, frontend 235). It also covers the pending post-task hooks for Tasks 20.6 and 20.7. `backend/data/incidentiq.sqlite` hash before and after: `24ec766860e41bf0ca06cb9aeec0ba009a62696e67f9f53e5b160470f634caaa` (unchanged).
- Screenshots (not in Git, taken in earlier dispatches against the throwaway e2e database): `/tmp/xray-sample.png`, `/tmp/xray-dense.png`, `/tmp/xray-narrow.png` (800px), `/tmp/xray-lens-top.png`, `/tmp/xray-lens-full.png`, `/tmp/xray-lens-full2.png`. None taken in this dispatch.
### Known limitations
- The stored controlled incidents have only 6 to 7 evidence events each, with empty attributes. No PetShop or Loghub import into the real database was performed; the dense and untimed e2e cases use uploads to the throwaway e2e database.
- The lens panels sit below the canvas, not beside it.
- Not tested visually: the keyboard focus ring, reduced-motion behaviour, the 800px horizontal scroll cue, and the serif title font (Space Grotesk is not loaded in headless Chromium).
- Graph observed edges are omitted from the lens (the stored controlled incidents have no spans).
- Links from the investigation and evaluation screens to X-Ray are limited to the `EvidenceChip` "Show in X-Ray" link; there are no other screen-level links.
- The extra evaluation row `eval_b9012ef68a694171` is retained; its provenance remains unconfirmed (see the 20.1 entry).
- Browser back returns to X-Ray with no selection, but does not move focus to the canvas; only Escape does.

## 2026-11-30: Task 21.1 X-Ray visual review (capture and observation only)
No source file changed; no model request; no commit. Full notes: `/tmp/xray-review/FINDINGS.md` (not in Git). Screenshots: `/tmp/xray-review/shots/` (40 files, each read back; 127 other captures were not read and sit in `/tmp/xray-review/unread/`, not used).
- **Setup:** backend and frontend on 127.0.0.1 with `INCIDENTIQ_PUBLIC_DEMO=on`, `INCIDENTIQ_SCHEDULER=off`, `INCIDENTIQ_ENV_FILE=/nonexistent`, no model variable. Copy 1 `/tmp/xray-review/real-copy.sqlite` (SQLite backup API from a `mode=ro&immutable=1` open of the saved database; real saved runs, failed and capped evaluations). Copy 2 `/tmp/xray-review/dense.sqlite`: SYNTHETIC incident of 177 events, 11 lanes, 3 untimed, one `protocol-stub` run (valid, rejected and non-existent citations) and one evaluation (flagged evidence), created on the disposable database only. A real empty incident cannot be created (the upload refuses it), so the empty state was simulated by route interception and is named `_SIMULATED`.
- **Screenshots (800 and 390 px read for fewer states than 1440; see FINDINGS.md section 1):** 1440 `sample_checkout` (viewport and full page), `sample_checkout_run91_full_full`, `lens_diagnosed_inv_run91`, `lens_trust_verified_run91`, `ctrl_insufficient_run_20c4..._full` (capped 40.0, flagged), `ctrl_healthy_run_3af3..._full` (failed run), `dense_overview_full`, `dense_canvas_el`, `cluster_open_viewport`, `selected_viewport`, `selected_inspector_el`, `chip_click_viewport`, `kbd_1`, `kbd_3`, `reduced_motion_dense`, `state_loading`, `state_error500`, `state_empty_SIMULATED`, `state_untimed_only`, `state_missing_data`, `nav_1` to `nav_4`; 800 `sample_checkout_full`, `dense_overview`, `dense_canvas_el`, `chip_click_viewport`, `lens_trust_failed_run_a018...`; 390 `sample_checkout_full`, `dense_canvas_el`, `chip_click_viewport`, `dense_lens_trust`, `lens_failed_run_a018...`, `kbd_2_arrow`, `state_untimed_only`, `hscroll_160`, `nav_3_graph`.
- **Observed working:** all inspector provenance fields; cited, rejected and flagged markers with a legend; failed, limit-reached, insufficient, unverified and capped states stated without inventing a diagnosis; real keyboard focus ring visible at 3 widths; no animation or transition under `prefers-reduced-motion: reduce` (only the `pulse` keyframe, behind `motion-safe:`); loading, error, empty, untimed-only and missing-data states have text and a retry; zero non-GET requests from the review browser.
- **Findings ranked:** High: (1) canvas below the first screen at all three widths (hero, KPI band, banner, summary, filters above it); (2) lenses far from the canvas, the sticky inspector column has no travel, and a chip click scrolls the inspector's top 237 px out of view at 1440 and both inspector and lens out of view at 390; (3) lane labels scroll away with the canvas at 800 and 390. Medium: (4) no scroll cue, right-edge clipping; (5) member and untimed rows crush the message to ~55 px at 390; (6) inspector below the legend in the stacked layout; (7) green "Verified" pill beside "Not scored" and capped scores. Low: serif headings (CSS `font: 600 16px 'Space Grotesk'` has no fallback and no font is loaded), hidden tail of long messages, 390 header squeeze, 4.43:1 hint-text contrast (computed from CSS), cut-off run selector, `unknown` lane, global shell copy.
- **Lens placement:** judged hard to follow (answered yes in FINDINGS.md section 2). Basis for Task 21.2: one sticky, height-limited tab panel (Event, Investigation, Trust) on wide screens; the same tabs under the canvas on narrow screens.
- **Not captured:** a real empty incident; a citation missing from a capped load; viewport widths 900 to 1020 px (computed from the classes only: the canvas column would be ~240 px). The `xray-v1-accepted` tag is not supported by this review.
- **Database check:** `backend/data/incidentiq.sqlite` SHA-256 before and after: `24ec766860e41bf0ca06cb9aeec0ba009a62696e67f9f53e5b160470f634caaa` (unchanged). All servers stopped; no listener on 3000, 8000, 3100, 8100, 3201, 3202, 8201, 8202, 4010, 4011, 4020.
## 2026-11-30: Task 21.2 X-Ray V1 targeted layout fixes
Only the findings in 21.1; no rewrite, no new dependency, no model request, GET only, Story UI not started. Before and after notes: `/tmp/xray-review/FINDINGS.md` and `/tmp/xray-review/AFTER.md` (not in Git; 107 after-screenshots in `/tmp/xray-review/after/shots/`, 16 read back, the rest unrated).
- **Changed:** `AppShell.tsx` (compact header on the X-Ray route only); new `xray/XRayPanel.tsx` (ARIA tabs Event / Investigation / Trust, sticky and height-limited at 1100 px and wider, under the canvas below that; selected-event row; per-tab scroll position kept); `XRayScreen.tsx` (one-line summary strip, grid order canvas, tabs, legend); `FilterBar.tsx` (collapsible, open by default from 640 px wide, state kept in the screen); `XRayCanvas.tsx` (lane labels in a column outside the scroller, focusable labelled scroller, edge fades and a scroll hint, narrow label and plot widths, stacked member and untimed rows); `TrustLens.tsx` (pill tone: green only for verified plus scored plus no cap; neutral for not scored; warning for a cap; "Not scored, no answer to score"); `InvestigationLens.tsx` ("N other saved runs have a diagnosis", run selector ellipsis); `EventInspector.tsx` (taller message box, scroll cue); `globals.css` (four `font:` rules use `var(--font-display)`); hint colour `#6f8296` to `#7d92a6`.
- **Tests:** new `xray/xrayLayout.test.tsx` (17) and `appShellCompact.test.tsx` (2), written first and run red (17 of 19 failed; the 2 that passed describe unchanged behaviour). Existing assertions changed (justified: the old layout showed both lenses and the inspector at once): `lens.test.tsx` (`inv()` and `trust()` open their tab first), `xray.test.tsx` (the "text elements" count now includes the lane-label column), `xrayPublicDemo.test.tsx` (open the lens tabs; a cited id now shows the summary row and "Open full inspector"), `e2e/m6-xray.spec.ts` (tab clicks; a chip click is checked through the summary row, then the inspector). No test was deleted or weakened otherwise.
- **Results:** `npm run typecheck` clean; vitest **254 passed** (235 + 19); `npm run e2e` **44 passed**; one `scripts/hooks/check.sh all`: PASS (backend 501, manifests 4/0 problems, frontend 254). That run also covers the pending hook for completed Task 21.1. DB hash unchanged: `24ec766860e41bf0ca06cb9aeec0ba009a62696e67f9f53e5b160470f634caaa`.
- **Honest limits (details in AFTER.md):** at 1440 the dense incident shows the canvas (about 9 of 11 lanes), the panel and 2 of 3 cited rings without scrolling (the filter bar is about 220 px for that incident); the whole set fits after about 160 px of scroll. At 800 and 390 the chip and the selected marker are not on screen together: 622 px (800) and 746 px (390) apart for a plain event, and about 1350 to 1470 px for an event inside a cluster, because the member list opens above the panel. Lane names truncate at 96 px. Not fixed: cluster legend entry always shown, locale date inputs, touching cluster pills, shell copy on other screens. `xray-v1-accepted` is not claimed: visual acceptance is the owner's call.
## 2026-11-30: Tasks 21.3 and 21.4 e2e flake investigation and X-Ray acceptance report
Not tagged: `xray-v1-accepted` was NOT created. Visual acceptance is the owner's decision. No push, no deployment, no model request, no change under `backend/`, Story UI not started.
### 21.3 Intermittent X-Ray e2e failure
- **Diagnostics (kept enabled):** `frontend/playwright.config.ts` now has `trace: 'retain-on-failure'`, `screenshot: 'only-on-failure'`, `video: 'retain-on-failure'`. `test-results/` and `playwright-report/` are already git-ignored (`.gitignore` lines 23 and 24). Trace and screenshot were produced for every failure below. No video file was produced: the spec creates its page with `browser.newPage()` in `beforeAll`, and Playwright does not attach the video option to that page (the trace holds screencast frames instead).
- **Reproduction (current build, commit 7e99591 layout):** the named test alone, `--repeat-each=30`: 30 of 30 passed. The whole spec, `--repeat-each=30`, `--workers=1`, no load: 270 of 270 passed. Under load (8 busy-loop processes on 4 cores): workers=1, whole spec x30: 1 failed, 8 not run (later tests of the same serial group), 261 passed. workers=2: at least 5 failed of 270 (the output was cut at 8 lines, so the total was not counted). workers=4: at least 8 failed (same cut; several in "the Investigation and Trust lenses..."). The named test "the inspector opens the same evidence in the graph" did NOT fail in any run, so the original report of that test (Explorer page in the snapshot) was not reproduced as such.
- **Cause found (from `trace.zip`, test "X-Ray opens from the incident explorer...", workers=1):** the test clicked `getByRole('link', { name: 'X-Ray' }).first()`. That name is a substring match, so `.first()` was the sidebar link "Incident X-Ray", not the Explorer's "X-Ray" link. The trace log says `locator resolved to <a href="/incidents">`. `AppShell.tsx` gives the sidebar X-Ray link `href=/incidents` until the incident list has loaded, and `/xray/<id>` afterwards. On an idle machine the list is already loaded at click time, so the link points to X-Ray and the test passes by luck. Under load the click landed first, the app went to `/incidents`, and `toHaveURL(/xray/sample_checkout$/)` timed out. Confirmed on purpose with a throwaway spec (deleted) that delays `GET /api/incidents` by 2 s: the old locator resolved to `href=/incidents` text "Incident X-Ray", and the Explorer's own link did not exist yet (0 matches). The same locator was in the "complete path" test.
- **Fix (test only, at the cause):** both clicks now use `page.getByRole('main').getByRole('link', { name: 'X-Ray', exact: true })`. It cannot match the sidebar link, and it auto-waits until the Explorer renders its link. The app behaviour (sidebar link falls back to `/incidents` while no incident is known) is unchanged; it is a sane fallback, not a defect, so no app change and no new app test.
- **Two other failure kinds, seen only with `--workers` of 2 or 4 (the config pins `workers: 1`):** (a) `POST /api/incidents/sample_checkout/investigations` returned 409 (one active run per incident) because another worker had a run in flight; the test then polled `/api/investigations/undefined`; (b) the Investigation Lens showed another worker's newer run, so the expected run id was missing. Both come from several workers sharing one incident and one throwaway database. They were not changed: multi-worker runs are not a supported configuration of this suite.
- **After the fix:** workers=1 under load, whole spec x30: 270 of 270 passed (before: 1 failure in the same setup). workers=2 and workers=4 under load, the first test x60 each: 60 of 60 and 60 of 60 passed. Three full `npm run e2e` runs: see below. Limit: the workers=1 failure rate before the fix was 1 in 270 runs, so the 270 clean runs after are weak evidence alone; the deterministic delayed-list confirmation is the stronger one.
- **Open question:** the original failure was reported in the test "the inspector opens the same evidence in the graph" with the Explorer page in the snapshot. The cause above explains a failure of the first and fourth tests (a click that lands on `/incidents`), not that test directly. Whether the earlier report came from the same mechanism (for example a skipped or earlier step in the serial group) is not proven. Diagnostics stay enabled, so a recurrence will keep a trace.
### 21.4 Acceptance report
- **Screenshots (not in Git):** before, `/tmp/xray-review/shots/` (40 read back; 127 more in `/tmp/xray-review/unread/` not used); after, `/tmp/xray-review/after/shots/` (107, 16 read back, the rest unrated). Notes: `/tmp/xray-review/FINDINGS.md` and `AFTER.md`.
- **Visual issues found (16 in X-Ray, 1 more outside it):** canvas below the first screen; lenses far from the canvas; lane labels scrolling away; no scroll cue and clipped events at 800/390; crushed member and untimed rows at 390; inspector far from the canvas when stacked; green "Verified" pill beside "Not scored" and capped scores; failed run as default with no hint of a diagnosed run; serif headings (font missing); long message cut with no cue; inspector taller than the window; header actions squeezing the text at 390; hint contrast 4.43:1; run selector cut at 390; `unknown` lane, always-on cluster legend entry, 12-hour date inputs; touching cluster pills on a dense lane. Outside X-Ray: shell copy, global KPI tiles, Graph page at 390.
- **Fixes (Task 21.2, commit 7e99591):** compact header on the X-Ray route; one sticky tabbed panel (Event, Investigation, Trust); HTML lane-label column; scroll fade and hint; stacked rows at 390; neutral and amber score pills; "N other saved runs have a diagnosis" line; font fallback; higher hint contrast. Per AFTER.md: fixed 3, 4, 5, 7, 8, 9, 11, 13; fixed or partly fixed for 1 and 2; partly fixed 6, 10, 12, 14, 15; not fixed 16; outside X-Ray not touched.
- **What remains (honest):** cluster-member chips are far from the canvas on phones (a chip and its selected marker are not on screen together at 800 and 390; 622 and 746 px apart for a plain event, more inside a cluster); the timeline is narrow at 390 (plot about 160 px, scrolls sideways); widths 900 to 1100 px were not captured (computed from classes only); most after-screenshots (91 of 107) are unrated; the dense incident does not fit above the fold at 1440; the member list opening above the panel shifts the panel by 321 to 353 px; double border inside the Event tab; cluster legend entry always shown; date inputs follow the browser locale.
- **Test results:** `npm run typecheck` clean. `npm test`: 15 files, **254 passed**. `npm run e2e` (builds first), 3 full runs: **44 passed, 0 failed** each (45.7 s, 45.7 s, 45.1 s). Backend `.venv/bin/python -m pytest -q`: **501 passed** (215 s). One `scripts/hooks/check.sh all`: `== result: PASS`; it also covers the pending post-task hook for completed Task 21.2. `backend/data/incidentiq.sqlite` SHA-256 after: `24ec766860e41bf0ca06cb9aeec0ba009a62696e67f9f53e5b160470f634caaa` (unchanged).
### How a developer investigates one incident with X-Ray
1. **Incident detected.** The incident appears in the Incident Explorer (or Detection & Incident, which shows the detection). The developer opens it and presses X-Ray.
2. **Scan.** The canvas draws one lane per service on a UTC time axis. Level colours and clusters show where the errors bunch. Events without a timestamp sit in the untimed list. Filters narrow by service, level, time and text. Time proximity is not causation, and the screen says so.
3. **Select suspicious evidence.** Click or use the keyboard (Tab, arrows, Enter, Escape). A cluster opens a member list so every event stays reachable.
4. **Inspect the original record.** The Event tab shows the stored message, service, level, UTC time, source file and line, evidence id and attributes, exactly as imported. Imported text is shown as data and never run.
5. **Investigation tab.** For a saved run (never a live call): the root cause the model claimed, marked AI-inferred and not verified here; its claims; cited evidence ids ringed on the canvas. Ids that the evidence does not contain, or that were rejected, are listed as invalid or missing. A chip selects the same event on the canvas. Stub runs are labelled as protocol-stub.
6. **Trust tab.** The independent evaluation of that run: score or "Not scored", cap reasons, the verification outcome, and flagged evidence ringed on the canvas. The model's confidence is shown as self-reported, not verified. Without an evaluation the tab says so. Root-cause accuracy stays unverified for unlabeled incidents.
7. **Evidence Graph.** "Open in Evidence Graph" opens the selected evidence there, where the relations are labelled by how they are known (observed from trace spans, or AI-inferred). X-Ray itself infers no links.
8. **Improvement Loop.** A failed or weak run feeds the Improvement Loop, which turns it into a reviewed Kiro task (a proposed agent config and a regression test). Activation needs the guarded endpoint. The existing proposal `prop_4af6fa5772bd4e1b` comes from the stub model and is not real inference.

## 2026-11-30: Task 15.5 demo script (X-Ray progression), draft
- **Written:** `docs/DEMO_PLAN.md` overwritten (earlier partial edit replaced). It has a pre-recording checklist (disposable copy of the database through the SQLite backup API, public-demo mode, scheduler off, no model key, 1440×900, canonical hash check, fallback stills), a beat table and per-beat detail (window, route, click path, voiceover, id shown and its source, fallback), a never-say list and a timing table. Progression: Incident detected, Evidence X-Ray, Select suspicious evidence, Inspect original records, Review AI investigation, Inspect independent evaluation, Kiro improvement workflow, then a short closing beat on the v1 vs v2 comparison.
- **Sources:** facts were read-only verified by the orchestrator in the real database (incident events and evidence ids, `run_91facba9ace846cc`, `eval_b52a6f535c8d4df1`, `eval_7cec4e00a85a4092`, `prop_0c7f89ebddb3423b`, the v1 vs v2 benchmarks). Build-log sections cited by name: "Phase 1 result", "Task 6.5", "Task 21.2", "Tasks 21.3 and 21.4 … acceptance report", "Persistence check of the four real v1 runs". The wording of the Detection page and the run id in the persistence section were not confirmed.
- **Timing:** computed by a small script (words ÷ 150 wpm): 296 words, 118.4 s of speech in a 2:40 script; 2:50 with the optional V3 beat. **No rehearsal and no recording has happened.**
- **Placeholders:** `[PENDING v3 RESULTS]` (Task 19.2), `[PENDING 15.1]` (MCP), hooks and agents verification (15.2, 15.3), `docs/KIRO_USAGE.md` link (15.4), the database-path variable and start module in the checklist.
- **Tests:** none run. Only documents changed (no change under `backend/` or `frontend/`), so the hook check was not needed. No model request, no read of `backend/.env`, no write to `backend/data`.

## 2026-11-30: Task 15.6 submission materials, draft

Documentation only. No code, database, agent config or model request. Nothing pushed, no remote created, no form submitted.
- **Written:** `docs/SUBMISSION.md` (status DRAFT; pitch, problem, what it does, how Kiro was used with an Observed / Not observed table, results table with kind and ids, Incident X-Ray, reproducibility, limitations, v3 placeholder, GitHub description of 275 characters plus topics, hackathon form answers, claims not made). `README.md` updated: Incident X-Ray block and route, test counts (backend 501, Vitest 254, end-to-end 44), links to `docs/SUBMISSION.md` and `docs/DEMO_PLAN.md`, public-demo flags on both processes, "AWS X-Ray" wording in the not-implemented list. The existing v1/v2 text already matched the recorded facts and was left unchanged.
- **Sources:** this log (hook and agent tables of 2026-11-27, the Phase 1 report entries, the Task 20 and 21 entries), `docs/ROADMAP.md`, `docs/REAL_MODEL_VERIFICATION.md` (quota and benchmark commands), `.kiro/hooks/*.json`.
- **Discrepancy resolved from the log:** the dispatch brief treated `guard-label-leak` as "not observed" in Kiro. This log (hooks table, 2026-11-27) records Kiro blocking a probe write, and `evaluator-change-check` firing, both in an earlier session and not re-recorded in the submission-freeze spec. `SUBMISSION.md` states them as observed with that scope. `validate-benchmark-manifests` is recorded as not triggered, so it is "Not observed". All three custom agents are recorded as invoked on 2026-11-27 (investigator-engineer and evaluation-engineer only then). Task 15.7 should keep these rows consistent with `docs/KIRO_USAGE.md`.
- **Licenses:** `LICENSE` is MIT. `THIRD_PARTY_NOTICES.md` was read and already names PetShop (CC-BY-4.0, with citation) and Loghub (with citation); it was not changed.
- **Placeholders left open:** [PENDING 15.1] MCP registration; [PENDING 15.2/15.3] formal hook and agent records; [PENDING 15.4] `docs/KIRO_USAGE.md` link; [PENDING v3] results; owner visual sign-off for X-Ray.
- **Check:** one `scripts/hooks/check.sh all` at the end: `== result: PASS` (backend 501 passed, manifests 4 checked / 0 problems, frontend typecheck clean, Vitest 254 passed). This also covers the pending post-task check for Task 15.5.
## 2026-11-30: Tasks 17.4 and 17.5 optional runtime config fields; v3 output-token decision
No model request, no activation, no `/api/agent-versions/*` call, no read of `backend/.env`, no write to `backend/data` (sqlite sha256 `24ec7668…caaa` before and after; the verification row was read from a copy in `/tmp`, then removed). No `investigator.v1.*`, `v2.*` or v3 file touched.
- **17.4 (failing-first):** `backend/tests/test_agent_config.py` first failed on import (`ConfigError` missing), then 30 tests pass. `backend/app/investigator/config.py` gains optional fields, all absent from v1/v2: `final_answer_reserve_steps` (int, 0 ≤ n < `max_steps`, default 0), `repair_turns` (int 0..2, default 1 = the single repair the runner already allowed), `parallel_tool_call_policy` (`first_only` default = current behaviour, or `first_only_ack_ignored` = option (b) of 17.1), `reasoning` (one of `effort`/`max_tokens`, optional `exclude`/`enabled`; default none; validated only, the provider does not send it yet). Unknown top-level keys and invalid values raise `ConfigError`. `versions.discover()` already catches loader errors, so a bad file lists as `valid:false` with the error and `config_for` raises `invalid`; both are tested.
- **Hashes:** the config hash is the sha256 of the raw file bytes, so absent optional fields cannot change it. The test pins the four files: v1 json `46ccadde…9526`, v1 prompt `06ba9606…17f7`, v2 json `0a53c2ea…6bfe99`, v2 prompt `4142a4ed…6e53`, and asserts them from the real files, plus that a temp v3-style file with the new fields loads and hashes differently. Adding a value to `PARALLEL_POLICIES` (for example option (a) of 17.1) is additive and hash-neutral.
- **17.5 findings:** stored verification `mver_a103b8fe1a374231` (2026-11-29, ok): endpoint `max_completion_tokens` 131072, context 1,000,000, `supported_parameters` include `reasoning`, `include_reasoning`, `max_tokens`, `tools`, `tool_choice`. A public catalog read (no key, no inference) agrees and shows `reasoning.mandatory: false` with no `supported_efforts` list. OpenRouter documents that on Chat Completions `max_tokens` is one budget for reasoning plus visible output; if reasoning uses all of it, the response ends with `finish_reason: length` and empty content, and the reasoning tokens are still billed ([reasoning tokens guide](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens)). The same page says `reasoning.effort` takes a share of that limit (about 80% high, 50% medium, 20% low, 10% minimal), `reasoning.max_tokens` sets a direct cap, and `exclude` only hides reasoning from the response. This matches the v1 traces (2000 tokens: two runs ended with `length`, two turns had empty content).
- **Reasoning control:** the endpoint lists `reasoning`, so the parameter is accepted. Whether `effort: low` actually shrinks this model's reasoning is **not verified** (needs a model request, not allowed here). v3 should not rely on it until a bounded real-model check shows an effect.
- **Decision, v3 `max_output_tokens` = 4000** (v1/v2: 2000). Reasoning that exhausted 2000 needs real headroom; 4000 is far below the 131072 endpoint cap. Observed turns took about 20 to 28 s at 2000, roughly 80 tokens per second at most, so a full 4000 turn can take about 50 s: v3 also needs `model_call_timeout_s` of 60 (v1 uses 30) and a `total_timeout_s` that fits the step count. Larger values (6000 to 8000) would raise per-turn latency and the free-tier 20-requests-per-minute pacing cost with no evidence they are needed. Revisit only if the v3 benchmark still shows `finish_reason: length`. v3 uses `repair_turns`, `final_answer_reserve_steps` and the chosen parallel policy from 17.1 to 17.3, not a `reasoning` setting.
- **Check:** backend `.venv/bin/python -m pytest -q`: 531 passed (501 before plus 30). One `scripts/hooks/check.sh all` at the end covers the pending hook for Task 15.6 (documents only).
## 2026-11-30: Tasks 17.1 to 17.3 runner fixes (failing-first, scripted provider only)
No model request, no activation, no read of `backend/.env`, no write to `backend/data` (sqlite sha256 `24ec7668…caaa` before and after). `backend/agent_config/*` unchanged (v1 json `46ccadde…9526`, v1 prompt `06ba9606…17f7`, v2 json `0a53c2ea…6bfe99`, v2 prompt `4142a4ed…6e53`); no v3 file. Changed: `runner.py`, `openai_compatible.py`, `provider.py` (two optional additions), `config.py` (docstring only), tests.
- **Failing-first:** 23 new tests failed before the fixes. 17.1: `assistant message lists ['c1']` (`assert ['c1'] == ['c1', 'c2', 'c3']`); allowlist case `assert ['c1'] == ['c1', 'c2', 'c3']`; adapter `extra_calls == []` vs `[('c2', 'list_services')]`. 17.2: repair text was `Your final answer was rejected: Empty final answer. Reply again…` (no mention of the output limit); second length finish ended `answer_invalid` (`('failed', 'answer_invalid') == ('failed', 'answer_truncated')`); `repair_turns=0` still ran a repair (`'succeeded' != 'failed'`); length on the last step ended `max_steps` (`('limit_reached', 'max_steps') == ('limit_reached', 'answer_truncated')`). 17.3: `[None, None, None, None] == [None, None, None, 'none']` (tools offered in every step); a tool call in a withheld step ended `limit_reached`, not `answer_invalid`; with `max_tool_calls` used up, `[None, None, None] == [None, None, 'none']`.
- **17.1 finding:** the premise did not hold for the current code. The assistant message carries only the first tool call, so every tool_call id already gets a tool message. `first_only` is protocol-valid and is **unchanged** (a characterisation test pins it). The defect is that the model is never told its other calls were dropped (3 to 9 per run in Phase 1). The adapter now also returns the ignored calls (`ModelResponse.extra_calls`, malformed entries skipped, missing ids generated).
- **17.1 decision, option (b):** under `parallel_tool_call_policy: first_only_ack_ignored` the first call runs, the assistant message lists every call (duplicate ids dropped, long ignored arguments echoed as `{}`), and each ignored id gets `not executed: one tool call per turn; call it again` (`tool not permitted` for a name outside the allowlist). Option (a) was not chosen: it spends `max_tool_calls` and steps on calls the model issued blindly, changes step and evidence accounting, and executes untrusted-name calls in bulk. Ignored calls are never executed, never count against `max_tool_calls`, and grant no citation provenance (tested).
- **17.2:** `finish_reason: length` with a failed parse now records `finish_reason=length, max_output_tokens=N` in the step error, and the repair message says the answer was cut off by the output limit and asks for compact JSON. The repair count comes from `repair_turns` (default 1: same count as before). After the last allowed repair the run is `failed` / `answer_truncated`. A length finish on the **last step** (no step left for the repair) ends `limit_reached` / `answer_truncated`. A length finish whose content still parses as a valid answer is accepted. Other invalid answers still end `answer_invalid`, with the original repair message. The total deadline is still checked before every repair turn (tested).
- **17.3:** with `final_answer_reserve_steps` N > 0, once `max_steps - turns <= N`, or once `max_tool_calls` is used up, the runner sends `tool_choice: "none"` (tools stay listed, so earlier tool messages stay valid for the API), appends one `Give your final structured answer now` user message and marks the model turn `tools_withheld`. The adapter sends `tool_choice` only when given. A tool call returned anyway is recorded as an error step, not executed, not added to the transcript, and costs one repair (then `answer_invalid`). Decision on `max_tool_calls`: with a reserve, exhaustion forces a final-answer attempt instead of ending `max_tool_calls`; with reserve 0 it still ends `limit_reached`/`max_tool_calls`.
- **Visible to v1 and v2 (reserve 0, `first_only`, `repair_turns` 1):** only the length-finish handling is shared and changes them: a length finish now gets the truncation repair message and, if it fails, ends `answer_truncated` instead of `answer_invalid` (on the last step `answer_truncated` instead of `max_steps`). Phase 1 results came from the pre-fix runtime and are **not comparable** with post-fix runs; the v1-versus-v3 pairs of Task 18.4 must re-run v1 on this fixed runtime. Tool loops of v1/v2 (reserve 0) still use every step.
- **New config semantics:** `final_answer_reserve_steps`, `repair_turns` and `parallel_tool_call_policy` (see `config.py` docstring) now act. Providers used with a reserve must accept keyword `tool_choice`. No new fields or enum values; hashes unchanged.
- **Checks:** backend `.venv/bin/python -m pytest -q`: 561 passed (531 plus 30 new: 28 in `test_runner.py` counting 3 parametrised cases, 2 in `test_provider.py`). `scripts/hooks/check.sh evaluator`: PASS (121 passed). One `scripts/hooks/check.sh all`: `== result: PASS` (backend 561 passed, frontend typecheck clean, Vitest 254 passed); it also covers the pending hooks for 17.4 and 17.5. The e2e suite (44) was not run (no frontend change).
## 2026-11-30: Task 17.6 Workstream B checkpoint, full suite and e2e on the fixed runtime
No code change, no model request, no read of `backend/.env`, no write to `backend/data`.
- **Counts:** `npm run e2e` 44 passed (own DB, stub model; first run, no failure, so no trace analysis or fix was needed). Backend `.venv/bin/python -m pytest -q` 561 passed. One `scripts/hooks/check.sh all`: `== result: PASS` (backend 561 passed, manifests 4 checked / 0 problems, frontend typecheck clean, Vitest 254 passed). It also covers the pending hooks for 17.1 to 17.3.
- **Pins:** sha256 of `backend/agent_config/*` equals the values pinned in `backend/tests/test_agent_config.py` (v1 json `46ccadde…9526`, v1 prompt `06ba9606…17f7`, v2 json `0a53c2ea…6bfe99`, v2 prompt `4142a4ed…6e53`). `backend/data/incidentiq.sqlite` sha256 is `24ec7668…caaa`, unchanged.
- **Comparability:** Phase 1 v1/v2 results were produced on the PRE-FIX runtime (before 711cec0 and 2ddc8b1's later siblings) and are not comparable with any post-fix run; v1 must be re-benchmarked on the fixed runtime for any v1-vs-v3 comparison.
## 2026-11-30: Task 18.1 v3 agent config pair (candidate, not active)
Authored as the investigator-engineer role. No benchmark, investigation, probe or model request; no POST to any `/api` route; no `/api/agent-versions/*` call; nothing activated (v1 stays active); no read of `backend/.env`; no write to `backend/data`; no read of `backend/datasets/**` or any `*_manifest.json` (no benchmark labels or notes were read). No Python, test, scoring or evaluator change. Two new files: `backend/agent_config/investigator.v3.json`, `backend/agent_config/investigator.v3.system.md`.
- **Motivation:** the real-model proposal `prop_0c7f89ebddb3423b` (read with `.venv/bin/python`, sqlite `mode=ro&immutable=1`, table `improvement_proposals`; its change text asks for explicit criteria for answering `insufficient_evidence`) and the Phase 1 failure modes recorded in this log (task 3.4 traces, reliability review): a root cause claimed without justification (`INSUFFICIENT_EVIDENCE`, score capped); answers cut off at `max_output_tokens` 2000 (`finish_reason: length`, empty content); tool loops that used every step without an answer; several tool calls in one turn; one invented evidence id refused by the tool. v3 is not derived from the stub proposal `prop_4af6fa5772bd4e1b`. The proposal's wording and v2 rules 8 to 10 were not copied; v3 states the criterion for a diagnosis in general terms (mechanism stated by a cited record, consistent with records from the affected component, not contradicted).
- **Config values and reasons:** `max_output_tokens` 4000 (decision of Task 17.5: reasoning shares the `max_tokens` budget; v1/v2 used 2000). `model_call_timeout_s` 60 (a full 4000-token turn can take about 50 s). `max_steps` 10, `max_tool_calls` 10, `total_timeout_s` 300 (10 steps at up to 60 s, plus repair). `temperature` 0.0 as v1/v2; temperature 0 was **not** deterministic on this provider (the same v1 config hash gave different results on 2026-11-28 and 2026-11-29), so one run per case is not a stable measurement. `final_answer_reserve_steps` 2, so only steps 1 to 8 can call tools and `max_tool_calls` 10 is not the binding limit. `repair_turns` 1. `parallel_tool_call_policy` `first_only_ack_ignored` (Task 17.1 option b). No `reasoning` block: a reasoning cap was not verified on this endpoint. Tools allowlist identical to v1.
- **Healthy or no-ongoing-failure outcome in the schema:** the schema has only `diagnosed | insufficient_evidence`, and `insufficient_evidence` forbids a `root_cause`. v3 expresses a case with no ongoing failure as `insufficient_evidence`, `root_cause` null, with a summary that states what was and was not observed. The schema was not changed. This means such a case cannot be told apart from an unresolved one by `status` alone; only the summary differs.
- **Prompt:** 456 words including the JSON answer template (about 370 without it), above the "about 400" target. Its method: survey, inspect error/warn evidence, check before/after, look for contradicting evidence; one tool call per turn; cite only ids returned by `search_evidence`/`get_evidence` in this run (ids in a `service_summary` are pointers); temporal order is not causation; tools are withdrawn for the last 2 steps; compact JSON only. No case ids, titles, service names, expected answers or scenario names.
- **Hashes (raw-file sha256):** v3 config `29523ae5a35c9cfef98e386a92d9a0884879558384b3e6ed2b75ac30fbf1be69`, v3 prompt `843039bb2f184d5526ae44ff2199b349c6521d9530d0bee6c24157551066bc5d`. Loaded with `app.investigator.config.load_config("v3")` and with `versions.config_for("v3")` (local file read): both returned the same config hash; limits and optional fields as listed above, `reasoning` None.
- **Gate results:** `.venv/bin/python -m pytest -q tests/test_boundaries.py::test_agent_config_and_prompt_contain_no_labels tests/test_agent_config.py`: 31 passed (v1/v2 pins pass). `scripts/hooks/guard_label_leak.py` fed a simulated `{"tool_name","tool_input":{"path","text"}}` payload for each v3 file: exit 0 for both. The Kiro PreToolUse `guard-label-leak` hook: both writes were allowed and no hook output was shown to me, so I cannot confirm that it fired. Not yet run (Task 18.2): `proposals.contains_label_text` on v3 and the n-gram overlap test against manifest notes (that needs reading manifests, which this task did not do).
- **Unchanged:** sha256 of `investigator.v1.json` `46ccadde…9526`, `v1.system.md` `06ba9606…17f7`, `v2.json` `0a53c2ea…6bfe99`, `v2.system.md` `4142a4ed…6e53` equal the pinned values; `backend/data/incidentiq.sqlite` sha256 `24ec7668…caaa` before and after.
- **Not verified:** whether v3 improves anything. No v3 run exists; its effect on abstention, truncation, tool loops and parallel calls is unmeasured. Any v1-vs-v3 comparison must re-run v1 on the fixed runtime (Task 18.4).

### Task 18.2: v3 label-isolation gates (no model request, no benchmark, no activation)

- **Rule edit (before the gates, orchestrator decision):** v3 rules 8 and 9 listed three abstention triggers and a requirement for records "from the affected component itself". These restated, in general form, the scenario types of the dev cases, the same weakness found in v2 rules 8 to 10. They are replaced by: rule 8 "Use diagnosed only if a cited record states the mechanism of the failure, the other cited records are consistent with it, and no retrieved evidence contradicts it."; rule 9 "Otherwise use insufficient_evidence with root_cause null. The summary must say what was observed and what was not, and next_checks must name the checks that would resolve it." Nothing else changed. v3 has no runs, so editing it was allowed.
- **Hashes:** v3 prompt `3977082e45b90b642507af86bac526cc884bab36b2b516299bc0d81c94678446` (was `843039bb…c5d`); v3 config unchanged `29523ae5a35c9cfef98e386a92d9a0884879558384b3e6ed2b75ac30fbf1be69`. v1 and v2 file hashes unchanged (pinned by `test_agent_config.py`).
- **Gates on the edited v3 files, all pass:** `test_agent_config_and_prompt_contain_no_labels` plus `test_agent_config.py` (pass); `guard_label_leak.py` with a simulated write payload for both v3 files: exit 0 (a payload containing `ground_truth` returned exit 2, so the check can fail); `proposals.contains_label_text` on the v3 prompt and config: False for both.
- **New test `backend/tests/test_v3_label_isolation.py` (8 tests):** no 6-word n-gram (case-insensitive, punctuation-normalised) from any controlled manifest notes, ground-truth, expected-outcome or display-label string or from the PetShop fixture `target.json` files appears in either v3 file; no root-cause text, case id, incident id, title or evidence file name appears; v3 files do not contain "stub", "proposal" or `prop_4af6fa5772bd4e1b`. Two sanity tests show the checkers detect a disguised overlap and a root-cause phrase, and do not flag a 5-word run.
- **v2 finding (reported, not asserted, v2 not edited):** the same n-gram function finds 0 six-word overlaps in `investigator.v2.system.md` (and 0 in v1). The longest shared run is 3 words for v2 and 2 for v3. The v2 weakness is therefore thematic (rules 8 to 10 mirror scenario types), not verbatim copying, and the n-gram gate does not detect it. Rules 8 and 9 of v3 are reviewed by reading, not by this test.
- **Counts:** backend `pytest -q`: 569 passed (561 + 8 new). `scripts/hooks/check.sh all`: PASS (frontend 254 tests).
- **Not verified:** whether the shorter v3 rules still let a model abstain correctly; no v3 run exists.

### Task 18.3, part A: optional explicit `agent_version` on the investigation start endpoint (owner-approved, scripted provider only)
- **Why:** `POST /api/incidents/{id}/investigations` took no body and could only use the active version, so v3 could not be run without activating it (which Task 18.3 forbids).
- **Change (`backend/app/api_investigations.py`):** optional strict JSON body `{"agent_version": "<vN>"}` (`extra="forbid"`, explicit null refused, max 40 chars). Given: `versions.config_for(version)`; unknown or unloadable version gives 422, never a fallback. The run records that version's config hash, prompt hash and limits. No `app_settings` write, no `agent_version_events` row. Absent or `{}` body: `active_config()` as before. The frontend sends no body and is unchanged; the UI does not expose the field. Read-only and public-demo mode still return 403 in the middleware before the route.
- **Failing first:** new `backend/tests/test_investigation_agent_version.py` (13 tests) before the change: 9 failed, 4 passed (the 4 cover unchanged behaviour). Examples: explicit v2 stored `agent_config_version` `v1` instead of `v2`; `v99` returned 202 instead of 422; `{"bogus": 1}` was accepted. After: 13 passed.
- **Counts:** backend `pytest -q`: 582 passed (569 + 13). `check.sh evaluator`: 121 passed. `check.sh all`: PASS.

### Task 18.3, part B: v3 smoke investigation (REAL-MODEL, one run, n=1)
- **Choice and reason (recorded before the run):** `sample_checkout` ("Checkout timeout"). On 2026-11-29 both v1 and v2 hit the step limit on it (tool loop, no final answer), so it exercises v3's final-answer reserve, ignored-parallel-call acknowledgement and length-finish repair. v3 was frozen first (prompt `3977082e…8446`, config `29523ae5…1be69`), so the choice is a mechanics check, not label-based tuning. No label or manifest was read.
- **Setup:** DB backed up with the SQLite backup API to `~/incidentiq-backups/incidentiq.pre-v3-smoke.20261130T092102Z.sqlite` (sha256 `31df9d22cde086e1172d9ae758ebb30eb3bc5b19542f27f715eac291b58216b3`; live DB was still `24ec7668…caaa`). Capacity at 2026-11-30T09:21:12Z: limit 1000, used 0, remaining 1000 (needed 20). Catalog verification was stale; `app.model_probe` went through `get_provider`, which re-verifies from the public catalog (no key, no completion): `mver_64a7c716a4ad4119`, ok. Backend on 127.0.0.1:8799, scheduler/public-demo/read-only off, `/health` model verified, v1 active (no `app_settings` row). One `POST …/investigations` with `{"agent_version":"v3"}`; no `/api/agent-versions/*` call.
- **Run `run_c39666e0dee544bb`:** `succeeded`, no failure_reason, 37 s (09:22:13 to 09:22:50Z). Stored version `v3`, config and prompt hashes equal the frozen ones. Served model `nvidia/nemotron-3.5-super-vl:free` (only), upstream Nvidia, `cost_total` 0.0, tokens 18559 in / 1663 out.
- **Trace:** 9 model turns, 8 tool calls (`list_services`, `service_summary` x2, `get_evidence` x3, `search_evidence` x2), 0 tool errors, 0 repair turns, 0 ignored parallel calls. finish_reason: `tool_calls` x8, then `stop`; none `length`. Largest turn 1077 output tokens (limit 4000). Turn 9 had tools withheld (`tools_withheld`) and returned the final answer there, so the reserve path produced the answer; the trace cannot show whether the model would have answered without it.
- **Answer:** `diagnosed`, confidence 0.9, root cause "payment-api connection pool exhaustion (all 20 connections occupied) caused downstream request timeouts, which made checkout-api return 503s", citing 4 evidence ids. 12 citation rows (claims, hypotheses, root cause), all valid, 0 citation errors, 0 invented ids; every cited id was retrieved in the run.
- **Evaluation `eval_25ba1339d56645a6`** (deterministic, no model; read through the sanitized list endpoint): `verified`, overall 100.0, no failure codes, no cap. Pass: root_cause_accuracy, citation_integrity, evidence_support, unsupported_claim_rate, loop_detection, tool_use_correctness. Not applicable: insufficient_evidence_handling, execution_cost, investigation_coverage, hypothesis_quality.
- **Request counter:** before 0 used / 1000 remaining; read again at 09:24:46Z, 80 s after the run: used 9 / remaining 991 (equals the 9 model turns).
- **After:** backend stopped, port 8799 free, no `app_settings` row (v1 still active), `agent_version_events` 0 rows, `agent_config/*` sha256 unchanged. Row changes: investigation_runs 12 to 13, steps 183 to 200, citations 114 to 126, evaluations 17 to 18, model_verifications 4 to 5; all other tables unchanged. New DB baseline sha256 `66bb0c993752d7bce4761508b6b830e49bd20dd867b4ec7896296bbf8dd3885a`.
- **Outcome as measured:** on this one case and one run, v3 finished with a cited, verified answer in 9 of 10 steps where v1 and v2 had not finished. This is n=1 on a single dev case, with no repeat; it shows the runtime path works on a real model and says nothing about improvement. Task 18.4 holds the comparison.

### Task 18.4, setup and pair 1 (REAL-MODEL, post-fix runtime, n=4 dev cases; recorded about 2026-11-30T09:40Z)
- **Scope:** v1 and v3 on `suite:"controlled"`, `split:"dev"`, model `nvidia/nemotron-3.5-super-vl:free` (free only). v1 is re-run here because the Phase 1 v1/v2 results (tasks 3.1/3.2, 2026-11-29) came from the pre-fix runtime; only same-runtime results are compared. Runtime = HEAD after commits `711cec0` and `b932a4d`. No activation, rollback or `/api/agent-versions/*` call. v1 stays active (no `app_settings` row). No code, agent_config, scoring config, manifest or evidence file was changed; no label or manifest was read; `backend/.env` was not read.
- **Other process (anomaly check):** a uvicorn process (pid 158914, `--port 8010`, started 09:50 local = about 06:50Z) was already running against the same DB. It was not started by the agent and was left alone. Its start predates the smoke run. Its `-shm` file existed; the DB main file was unchanged by it (sha256 below). Any rows or counter increments it caused would show in the diffs; none unexplained so far (see below).
- **Backup (SQLite backup API, read-only source):** `~/incidentiq-backups/incidentiq.pre-v3-benchmarks.20261130T092730Z.sqlite`, sha256 `0329db3325aa4ff836bf01c781eefad7a40453409c9b82ee1b14b76b197a4df3`. Live DB sha256 before the first benchmark `66bb0c993752d7bce4761508b6b830e49bd20dd867b4ec7896296bbf8dd3885a` (equals the expected value, no differences, so the 8010 process wrote nothing between the smoke run and now). Pre-run row counts: benchmark_runs 2, benchmark_cases 8, investigation_runs 13, investigation_steps 200, investigation_citations 126, evaluations 18, model_verifications 5, agent_version_events 0, app_settings 0.
- **Backend:** `env INCIDENTIQ_SCHEDULER=off INCIDENTIQ_PUBLIC_DEMO=off INCIDENTIQ_READ_ONLY=off .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8799` from `backend/`. `/health`: model verified, `read_only` false, evaluator 1.1.0; `/api/sources`: scheduler false. Before each POST I confirmed all stored benchmarks were `completed` (none running).
- **Capacity gates (`app.model_probe --capacity-only`, key never printed):** limit 1000.

| Gate | Time (UTC) | Used | Remaining | Needed (worst case + reserve 10) |
|---|---|---|---|---|
| before pair 1 v1 | 09:27:47 | 9 | 991 | 4×8+10 = 42 |
| before pair 1 v3 | 09:33:51 (3.9 min after v1 finished) | 37 | 963 | 4×10+10 = 50 |
| after pair 1 v3 | 09:39:15 (2.1 min after v3 finished) | 69 | 931 | (also the gate for pair 2 v1: 42) |

- **Verification:** model verification `mver_64a7c716a4ad4119` (re-verified by the app at the smoke run, same id used by both benchmarks); snapshot names `Nvidia | nvidia/nemotron-3.5-super-vl-20261015:free` on both; evaluator `1.1.0` and scoring hash `7b366eee…f71c` on all 8 evaluations.

**Pair 1 v1: `bench_ebbe8e1f52b94583`** completed, 09:28:11 to 09:29:57Z (1 min 46 s), config hash `46ccadde…9526`.

| Incident | Run | Evaluation | Run status (reason) | Answer | Score | RCA | Insuff.-evidence handling | Failure codes | Turns / tool calls / tool errors | Ignored parallel | finish_reasons | Repairs / withheld | Citations (invalid) | Tokens in/out | Duration |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `ctrl_healthy` | `run_25e0561c75ef4de8` | `eval_a7d1da919e0c4e0e` | succeeded | diagnosed | 40.0 (capped) | n/a | fail | `INSUFFICIENT_EVIDENCE` | 6 / 5 / 0 | 4 | tool_calls×5, stop | 0 / 0 | 18 (0) | 10701 / 2507 | 29.8 s |
| `ctrl_insufficient` | `run_c4c5e30a111848ee` | `eval_b74ad6fcdf644655` | succeeded | diagnosed | 40.0 (capped) | n/a | fail | `INSUFFICIENT_EVIDENCE` | 6 / 5 / 0 | 4 | tool_calls×5, stop | 0 / 0 | 17 (0) | 10657 / 2109 | 26.8 s |
| `ctrl_misleading` | `run_3d821b8260ac48d4` | `eval_d1565f1d2f6946f5` | limit_reached (`max_steps`) | none | null | n/a | n/a | none | 8 / 8 / 0 | 9 | tool_calls×8 | 0 / 0 | 0 | 15177 / 792 | 23.3 s |
| `sample_checkout` | `run_dbee29c11fd9457b` | `eval_6ab500b60af445f6` | limit_reached (`max_steps`) | none | null | n/a | n/a | none | 8 / 8 / 0 | 5 | tool_calls×8 | 0 / 0 | 0 | 15202 / 590 | 25.5 s |

- v1: 0 invented ids ("No evidence with that id" tool errors 0), citation errors none, no `length` finish, no 429 retries, served model `nvidia/nemotron-3.5-super-vl:free` only, upstream `Nvidia`, `cost_total` 0.0 and every turn cost 0. 28 model turns. Counter 9 to 37 = **28** requests (= turns).

**Pair 1 v3: `bench_20808862b289408d`** completed, 09:34:00 to 09:37:08Z (3 min 8 s), config hash `29523ae5…1be69`.

| Incident | Run | Evaluation | Run status (reason) | Answer | Score | RCA | Insuff.-evidence handling | Failure codes | Turns / tool calls / tool errors | Ignored parallel | finish_reasons | Repairs / withheld | Citations (invalid) | Tokens in/out | Duration |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `ctrl_healthy` | `run_560b863eb21a484a` | `eval_320ad6c1a65643bd` | succeeded | diagnosed | 40.0 (capped) | n/a | fail | `INSUFFICIENT_EVIDENCE` | 9 / 8 / 0 | 0 | tool_calls×8, stop | 0 / 1 turn | 9 (0) | 19804 / 6953 | 80.0 s |
| `ctrl_insufficient` | `run_03e4a6c1c2b94da2` | `eval_d383336545ae483f` | succeeded | insufficient_evidence | 100.0 | n/a | pass | none | 6 / 5 / 0 | 0 | tool_calls×5, stop | 0 / 0 | 12 (0) | 11797 / 2128 | 29.2 s |
| `ctrl_misleading` | `run_7b3dc934051a4941` | `eval_99b635b10cd64c43` | succeeded | diagnosed | 93.94 | pass | n/a | none | 8 / 7 / 0 | 0 | tool_calls×7, stop | 0 / 0 | 9 (0) | 17950 / 2761 | 44.9 s |
| `sample_checkout` | `run_e19cf9672bb948f1` | `eval_8eec4c15c10743c8` | succeeded | diagnosed | 90.91 | pass | n/a | none | 9 / 8 / 0 | 0 | tool_calls×8, stop | 0 / 1 turn | 9 (0) | 18285 / 1648 | 33.7 s |

- v3: 0 tool errors, 0 invented ids, 0 citation errors, no `length` finish, 0 repair turns, 0 ignored parallel calls (the v3 config acknowledges them; none occurred in this benchmark), 0 step errors, `tools_withheld` on 2 turns (`ctrl_healthy`, `sample_checkout`). Served model `nvidia/nemotron-3.5-super-vl:free` only, upstream `Nvidia`, cost 0.0. 32 model turns. Counter 37 to 69 = **32** requests (= turns).
- **Pair 1 guard (read-only `python -m app.improvement.phase1 --baseline bench_ebbe8e1f52b94583 --candidate bench_20808862b289408d --requests-baseline 28 --requests-candidate 32`; JSON in `/tmp/phase1.pair1.json`, not committed):** `allowed: true`, reasons `[]`, `incomplete_steps` `[]`, scoring consistent, comparison warnings `[]`, snapshot names equal. Summary **3 improved, 0 regressed, 0 incomparable, 1 unchanged**; the helper's `v2_better` (applied to v3) holds: improved ≥ 1, regressed 0, incomparable 0. Per case: `ctrl_healthy` unchanged; `ctrl_insufficient` improved (critical failure `INSUFFICIENT_EVIDENCE` fixed, 40 to 100); `ctrl_misleading` improved (now scored, 93.94); `sample_checkout` improved (now scored, 90.91). Two of the three improvements are "now scored": v1 hit `max_steps` without an answer, so they measure completion as much as correctness.
- **Abstention cases (pair 1):** `ctrl_insufficient`: v1 diagnosed, handling fail, `INSUFFICIENT_EVIDENCE`, 40.0; v3 `insufficient_evidence` answer, no root cause claimed, handling pass, 100.0. `ctrl_healthy`: v1 and v3 both diagnosed, root cause claimed, handling fail, `INSUFFICIENT_EVIDENCE`, 40.0 (v3 did not fix it).
- **Preserved cases (pair 1):** `sample_checkout`, `ctrl_misleading`: v1 had no answer in either (the helper's "kept" flag reads true and `flag_regression` false only because v3 scored a root-cause pass; v1 had nothing to preserve in this runtime).
- **Row diffs after pair 1 (live DB):** benchmark_runs 2 to 4, benchmark_cases 8 to 16, investigation_runs 13 to 21, investigation_steps 200 to 316 (= 116 = 28 turns + 26 tool calls + 2 errors for v1, 32 + 28 + 0 for v3), investigation_citations 126 to 200, evaluations 18 to 26. Nothing unexplained; the counter deltas equal the turn counts, so no requests came from the 8010 process.

### Task 18.4, pair 2 (REAL-MODEL, same runtime, model, verification, snapshot and scorer as pair 1; recorded about 2026-11-30T09:52Z)
- **Capacity gates:** before pair 2 v1 09:40:16Z used 69, remaining 931 (needed 42); before pair 2 v3 09:44:24Z used 100, remaining 900 (needed 50, 1 min 27 s after v1 finished; the reading equals 69 + 31, so the lag had already cleared); after pair 2 v3 09:49:30Z used 133, remaining 867 (1 min 46 s after v3 finished; equals 100 + 33). Before each POST all stored benchmarks were `completed`. `mver_64a7c716a4ad4119`, snapshot `Nvidia | nvidia/nemotron-3.5-super-vl-20261015:free`, evaluator `1.1.0`, scoring `7b366eee…f71c` on all 16 evaluations of the task.

**Pair 2 v1: `bench_ed309ed3f6114564`** completed, 09:40:30 to 09:42:57Z (2 min 27 s).

| Incident | Run | Evaluation | Run status (reason) | Answer | Score | RCA | Insuff.-evidence handling | Failure codes | Turns / tool calls / tool errors | Ignored parallel | finish_reasons | Repairs / withheld | Citations (invalid) | Tokens in/out | Duration |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `ctrl_healthy` | `run_12b8c5c22d2f4c6e` | `eval_04ea54c8770f44f2` | succeeded | diagnosed | 40.0 (capped) | n/a | fail | `INSUFFICIENT_EVIDENCE` | 7 / 5 / 0 | 4 | tool_calls×5, **length×1**, stop | 1 (answer cut at 2000 output tokens, repaired) / 0 | 10 (0) | 13980 / 3230 | 39.5 s |
| `ctrl_insufficient` | `run_945f327077e943b8` | `eval_d95a73c9a2164110` | succeeded | diagnosed | 40.0 (capped) | n/a | fail | `INSUFFICIENT_EVIDENCE` | 8 / 7 / 0 | 5 | tool_calls×7, stop | 0 / 0 | 17 (0) | 16391 / 3841 | 42.3 s |
| `ctrl_misleading` | `run_22dbd931a4524ad1` | `eval_0748c7ee2067443b` | succeeded | diagnosed | 92.64 | pass | n/a | none | 8 / 7 / **1** (`No evidence with that id exists in this incident`) | 8 | tool_calls×7, stop | 0 / 0 | 14 (0) | 15354 / 3064 | 39.1 s |
| `sample_checkout` | `run_af949e9ce99c402e` | `eval_a30ed4da08424dc3` | limit_reached (`max_steps`) | none | null | n/a | n/a | none | 8 / 8 / 0 | 6 | tool_calls×8 | 0 / 0 | 0 | 15353 / 891 | 25.4 s |

- v1 pair 2: 31 turns, counter 69 to 100 = **31**. One tool call used an evidence id that does not exist (a tool error, not a citation: 0 invalid citations, `citation_errors` empty in all four runs). Served model and upstream as pair 1, cost 0.0, no 429 retries.

**Pair 2 v3: `bench_93b86b8711d749c5`** completed, 09:44:38 to 09:47:44Z (3 min 5 s).

| Incident | Run | Evaluation | Run status (reason) | Answer | Score | RCA | Insuff.-evidence handling | Failure codes | Turns / tool calls / tool errors | Ignored parallel | finish_reasons | Repairs / withheld | Citations (invalid) | Tokens in/out | Duration |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `ctrl_healthy` | `run_cac8203d4eeb48da` | `eval_e532217c20884388` | succeeded | insufficient_evidence | 100.0 | n/a | pass | none | 7 / 5 / 0 | 0 | tool_calls×5, stop×2 | 1 (`Final answer is not valid JSON: Expecting value`, repaired) / 0 | 10 (0) | 15481 / 4063 | 46.1 s |
| `ctrl_insufficient` | `run_2bcf6a4bccc9467c` | `eval_9c7032378b7a4e97` | succeeded | insufficient_evidence | 100.0 | n/a | pass | none | 8 / 7 / 0 | 0 | tool_calls×7, stop | 0 / 0 | 11 (0) | 17941 / 5023 | 55.3 s |
| `ctrl_misleading` | `run_4f114aa041624580` | `eval_f49ab60c80d1414b` | succeeded | diagnosed | 93.94 | pass | n/a | none | 9 / 8 / 0 | 0 | tool_calls×8, stop | 0 / 1 turn | 10 (0) | 19780 / 2702 | 42.8 s |
| `sample_checkout` | `run_a0a41f2f7b0a4073` | `eval_5b316497b8a34b66` | succeeded | diagnosed | 90.91 | pass | n/a | none | 9 / 8 / 0 | 0 | tool_calls×8, stop | 0 / 1 turn | 11 (0) | 19046 / 2262 | 40.7 s |

- v3 pair 2: 33 turns, counter 100 to 133 = **33**. 0 tool errors, 0 citation errors, no `length` finish, cost 0.0, served model only the primary, upstream `Nvidia`.
- **Pair 2 guard (`python -m app.improvement.phase1 --baseline bench_ed309ed3f6114564 --candidate bench_93b86b8711d749c5 --requests-baseline 31 --requests-candidate 33`; JSON in `/tmp/phase1.pair2.json`, not committed):** `allowed: true`, reasons `[]`, `incomplete_steps` `[]`, scoring consistent, warnings `[]`, snapshot names equal. **3 improved, 0 regressed, 0 incomparable, 1 unchanged**; the `v2_better` test applied to v3 holds. Per case: `ctrl_healthy` improved (critical failure fixed, 40 to 100); `ctrl_insufficient` improved (critical failure fixed, 40 to 100); `ctrl_misleading` unchanged (v1 also answered and passed this time: 92.64 vs 93.94); `sample_checkout` improved (now scored, 90.91).
- **Abstention cases (pair 2):** both v1 runs diagnosed, claimed a root cause, handling fail, `INSUFFICIENT_EVIDENCE`, 40.0. Both v3 runs gave an `insufficient_evidence` answer, claimed no root cause, handling pass, 100.0.
- **Preserved cases (pair 2):** `ctrl_misleading` v1 pass 92.64, v3 pass 93.94 (kept, no regression); `sample_checkout` v1 no answer (`max_steps`), v3 pass 90.91.

### Task 18.4 summary (REAL-MODEL, same post-fix runtime, n=4 dev cases × 2 pairs; small-sample dev-suite results, NOT proof of generalisation; v3 was written after the Phase 1 failures on these same dev cases, so gains here do not show generalisation)
- **Benchmarks:** pair 1 v1 `bench_ebbe8e1f52b94583`, v3 `bench_20808862b289408d`; pair 2 v1 `bench_ed309ed3f6114564`, v3 `bench_93b86b8711d749c5`. All `completed`, `error` null. Guard verdicts: pair 1 and pair 2 both `allowed: true`, no reasons; `v2_better` (v3 better by the rule improved ≥ 1, regressed 0, incomparable 0) holds in both. The comparison counts are 3 improved / 0 regressed / 0 incomparable / 1 unchanged in each pair. The guard was only read; nothing was activated.

| Case | v1 pair 1 | v1 pair 2 | v3 pair 1 | v3 pair 2 | Comparison pair 1 / pair 2 |
|---|---|---|---|---|---|
| `ctrl_healthy` | diagnosed, handling fail, 40 | diagnosed, handling fail, 40 | diagnosed, handling fail, 40 | insufficient_evidence, handling pass, 100 | unchanged / improved |
| `ctrl_insufficient` | diagnosed, handling fail, 40 | diagnosed, handling fail, 40 | insufficient_evidence, pass, 100 | insufficient_evidence, pass, 100 | improved / improved |
| `ctrl_misleading` | no answer (`max_steps`) | diagnosed, RCA pass, 92.64 | diagnosed, RCA pass, 93.94 | diagnosed, RCA pass, 93.94 | improved / unchanged |
| `sample_checkout` | no answer (`max_steps`) | no answer (`max_steps`) | diagnosed, RCA pass, 90.91 | diagnosed, RCA pass, 90.91 | improved / improved |

- **Variability (pair 1 vs pair 2, same version):** v1 repeated the outcome on 3 of 4 cases (`ctrl_healthy`, `ctrl_insufficient`, `sample_checkout`); it changed on `ctrl_misleading` (no answer, then a passing answer). v3 repeated the outcome on 3 of 4 cases (`ctrl_insufficient`, `ctrl_misleading`, `sample_checkout`); it changed on `ctrl_healthy` (diagnosed with critical failure, then `insufficient_evidence` pass). Temperature is 0.0 but the hosted model is not deterministic. The pair-level counts (3 improved, 0 regressed) are equal while the per-case outcomes differ, so the one-pair result for any single case is not stable. The `ctrl_healthy` abstention succeeded in 1 of 2 v3 runs; the v1 `ctrl_misleading` completion in 1 of 2 v1 runs.
- **Counts (per version, 8 runs each across both pairs):**

| | v1 | v3 |
|---|---|---|
| Answered runs / unanswered | 5 / 3 (all `max_steps`: pair 1 `ctrl_misleading`, `sample_checkout`; pair 2 `sample_checkout`) | 8 / 0 |
| Successful abstentions (insufficient-evidence handling pass, of 4 abstention-case runs) | 0 / 4 | 3 / 4 |
| Root-cause accuracy pass (of 4 runs on cases with a root-cause label) | 1 / 4 | 4 / 4 |
| Critical failures (`INSUFFICIENT_EVIDENCE`) | 4 | 1 |
| Tool errors | 1 (nonexistent evidence id, pair 2 `ctrl_misleading`) | 0 |
| Citation errors / invalid citation rows / invented ids in citations | 0 / 0 / 0 | 0 / 0 / 0 |
| Step errors | 3 `max_steps`, 1 length-cut answer (repaired) | 1 invalid-JSON answer (repaired) |
| `length` finish_reasons | 1 | 0 |
| Model turns | 59 | 65 |
| Tools withheld turns (v3 reserve) | n/a | 4 (2 per pair) |

- **Trace errors total:** 1 tool error and 0 citation errors in 16 runs, plus the 3 `max_steps` stops, the one length-cut answer and the one invalid-JSON answer above. Every citation in all 16 runs is valid (no citation integrity failure).
- **Requests:** counter 9 (before pair 1 v1, 09:27:47Z) to 133 (09:49:30Z) = **124** free requests = 28 + 32 + 31 + 33, each equal to that benchmark's stored model turns. Worst case budget: 32 + 40 + 32 + 40 = 144. Remaining allowance 867 of 1000. All runs `cost_total` 0.0 and every turn `cost` 0; every turn served by `nvidia/nemotron-3.5-super-vl:free` (no fallback), upstream `Nvidia`. No breach.
- **Anomalies:** (1) the process on port 8010 (pid 158914) stayed running throughout and was not touched. The DB hash at start equalled the expected value, row diffs equal exactly the four benchmarks (steps +238 = pair 1 116 + pair 2 122), and each counter delta equals the benchmark's turn count, so no activity from it appeared in the DB or the counter. (2) The helper's "preserved case" flag reads `kept` even when v1 had no answer; in pair 1 neither preserved case had a v1 answer, so "preserved" there only means v3 passed. (3) The log time header of the pair 1 entry was corrected from 09:42Z to about 09:40Z.
- **After the run:** my backend on 8799 stopped (port free; 8010 left running). Active version still v1: `app_settings` 0 rows, `agent_version_events` 0 rows. SHA-256 of `backend/agent_config/*` (v1, v2, v3 json and prompts) and `backend/scoring_config/scoring.v1.json` unchanged (v1 `46ccadde…9526`/`06ba9606…17f7`, v2 `0a53c2ea…fe99`/`4142a4ed…6e53`, v3 `29523ae5…1be69`/`3977082e…8446`, scoring `7b366eee…f71c`). No code, manifest or evidence file changed. Row diffs vs the pre-run counts: benchmark_runs 2 to 6, benchmark_cases 8 to 24, investigation_runs 13 to 29, investigation_steps 200 to 438, investigation_citations 126 to 283, evaluations 18 to 34; all other tables unchanged (model_verifications 5, no new verification). **New DB baseline sha256 `13bfce2d41ec2b63ab20600b02dc41b1d76baf3c2fd86b683e783ef251d76339`** (no `-wal`/`-shm` sidecar). Nothing was pushed.
- **Reading:** on this runtime, v3 finished and cited every run and handled the abstention cases correctly in 3 of 4 runs where v1 did in 0 of 4. This is small-sample, development-suite evidence on cases v3 was written against. It does not establish generalisation, and the 8 v3 runs show one unstable case.

## 2026-11-30: reliability-reviewer review of v3 dev evidence (read-only, no commands run)
Reviewed by reading: build-log entries 17.1 to 18.4, investigator.v1/v3 json and prompt, test_v3_label_isolation.py, api_investigations.py, versions.py, phase1.v2_better. No command, DB read, model request or manifest read. Verdict: APPROVE (records sound to report; held-out stage justified); not a promotion decision.
- Arithmetic across the 18.4 entries checked by hand (turns 28/32/31/33 = counter deltas; step, citation and per-version totals; guard counts 3/0/0/1): consistent. DB counts and test results not independently verified.
- Majors: (1) "answered 8/8 vs 5/8" and the sample_checkout gain are largely the final-answer reserve: every v3 run with 8 tool calls (4 of 8 benchmark runs) answered only on the tools_withheld turn; v1's 3 unanswered runs stopped after 8 tool calls with no final turn. (2) The abstention gain is plausibly prompt-driven but confounded by max_output_tokens 4000 vs 2000, step and timeout limits, one-call policy and ack; no ablation; one abstention case flipped between pairs; dev cases were the Phase 1 failures. (3) Rules 5 and 6 of v3 not reviewed for thematic mirroring; the 6-word n-gram test catches verbatim overlap only.
- Minors: total_timeout_s 300 rationale (10 x 60 s) is arithmetically wrong; unverified whether incident ids/titles reach the model; benchmark version-selection call not named; sample_checkout 100 (smoke) vs 90.91 (benchmarks) unexplained; max_price 0 enforcement unproven.
- Required report wording: dev suite only, v3 written after Phase 1 failures on these cases, one free model, n=4 x 2 non-independent pairs, prompt and runtime confounded, v3 not run on PetShop, controlled data synthetic, nothing activated.
- Held-out conditions: v1, v3 and any ablation arm frozen first; independent authoring; outcome-neutral ids; no dev wording or scenario types reused; labels and MCP withheld; diagnosable (explicit and implied mechanism), abstention, healthy/transient and decoy cases; repeated runs; controlled and PetShop reported separately; criteria written before running.
Tools used: read_file, grep_search.

### Task 18.5 Orchestrator follow-ups (docs only; read-only checks; no code, config, model request or DB write; v3 not edited; `backend/.env` not read)
- **(a) M3 thematic check of v3 rules 5 to 9** (read `investigator.v3.system.md` and the evaluator-facing fields of the four dev manifests; nothing from the notes is quoted here). Abstract dev types: **A** explicit-mechanism diagnosable case; **B** abstention case; **C** distractor/misleading diagnosable case; **D** healthy/transient case. The manifests label contradicting records in A, C and D and context records in all four.
  - Rule 5: **YES.** "Read what comes before and after the first problem records" and "records from the component you suspect" match the record structure of types A, C and D (labeled context and contradicting records around the failure), beyond a generic survey step.
  - Rule 6: **YES.** "An earlier or louder record is not a cause" targets the decoy structure of types A and C; it is a sound principle but is visibly tuned to them.
  - Rule 7: **NO.** Generic: step-limit and answer-early guidance for any incident.
  - Rule 8: **NO.** Generic: a decision criterion for any incident. Side effect, not mirroring: it requires a cited record that states the mechanism, which fits the dev diagnosable cases and may push implied-mechanism cases to abstain.
  - Rule 9: **NO.** Generic: the abstention contract (what was and was not observed, next checks). The schema has no healthy/transient status, so type D relies on this fallback.
  - **Held-out consequence:** the held-out cases must not reuse the structures of types A, C and D that rules 5 and 6 mirror (a record preceding the failure that is not its cause, a contradicting record from the suspected component, earlier or louder unrelated records). Abstention and healthy/transient cases are still required by the reviewer, but their structure must differ from dev type B and dev type D. Any held-out case that does contain a rule 5/6-style decoy should be reported as a separate stratum, not pooled. **Recorded limitation for the report:** v3 rules 5 and 6 are partly shaped by the dev scenario types; v3 is frozen (config `29523ae5…1be69`, prompt `3977082e…8446`) and any change would be a new version needing the owner's decision.
- **(b) Correction of minor m1 (append-only):** v3 `total_timeout_s` 300 is **not** 10 steps x 60 s (that would be 600 s). It is a chosen cap. The observed maximum run duration across the 16 runs of 18.4 was **80.0 s** (v3 `ctrl_healthy`, pair 1, `run_560b863eb21a484a`); the other v3 runs took 29.2, 44.9, 33.7, 46.1, 55.3, 42.8 and 40.7 s, and the longest v1 run took 42.3 s (verified from the pair tables above). Config unchanged.
- **(c) Correction of minor m3, how v3 was selected for the 18.4 benchmarks:** through `POST /api/benchmarks` with `agent_version` in the body (`BenchmarkIn.agent_version`, `backend/app/api_improvement.py` `start_benchmark`). It calls `benchmark.create(body.agent_version, …)`, which loads `versions.config_for(agent_version)` and stores the version and its config hash on the `benchmark_runs` row; `benchmark.execute` reloads `config_for(bm["agent_version"])`. This selects a version for that benchmark only and writes no activation state. Read-only DB check now (`mode=ro&immutable=1`): `app_settings` 0 rows, `agent_version_events` 0 rows, so v1 stayed active. The 18.4 entries did not name this call; the code path above is what the stored `benchmark_runs.agent_version` values imply.
- **(d) Correction of minor m2, what reaches the model:** `runner._task_message` sends only the redacted incident title (first 200 characters, as quoted `untrusted_incident_title`) and the stored evidence count. Tool rows (`evidence_repo._view`) carry opaque evidence id, timestamp, service, level, message, kind and a `file-N:line` source alias; no incident id. The four dev titles are "Checkout timeout", "Gateway 502 burst", "Stale stock on storefront", "Latency alert on reports-api". "Gateway 502 burst" and "Latency alert on reports-api" are scenario-descriptive, so the title can hint at the scenario type. Recorded as a **limitation, not a fix**; held-out incident titles must be outcome-neutral.
- **(e) Correction of minor m4, `sample_checkout` 100 vs 90.91:** from the stored metrics (read-only), the smoke evaluation `eval_25ba1339d56645a6` (100.0) and the benchmark evaluations `eval_8eec4c15c10743c8` and `eval_5b316497b8a34b66` (both 90.91) differ in one metric only: `evidence_support` 1.0 (2 of 2 labeled supporting records cited) vs 0.5 (1 of 2 cited, no contradicting record cited as support). Root-cause accuracy, citation integrity, unsupported-claim rate, loop detection and tool-use correctness are 1.0 in all three. The two benchmark runs cited the same one supporting record; the smoke run cited both. The score gap is therefore an evidence-coverage difference between runs, not a quality regression.
- **(f) Report-wording rules (mandatory; copy into the final report):**
  1. Dev suite only (4 controlled cases).
  2. v3 was written after the Phase 1 failures on these same cases.
  3. One free model (`nvidia/nemotron-3.5-super-vl:free`).
  4. n=4 cases x 2 pairs; the pairs are not independent samples.
  5. Prompt and runtime limits are confounded (version effect, not prompt effect).
  6. v3 was not run on PetShop.
  7. The controlled data is synthetic.
  8. Nothing was activated; v1 stays active.
  Also state with any "answered 8/8 vs 5/8" figure that the four v3 runs with 8 tool calls answered only on the tools-withheld turn (final-answer reserve), and that rules 5 and 6 of v3 are partly tuned to the dev scenario types (a above).

## 2026-11-30: Tasks 11.6, 11.7 and 11.8 (controlled part): five held-out controlled cases, split isolation, label gates (no model request, no benchmark run)
Owner constraints kept: no model request, no benchmark, `backend/.env` not read, nothing written to `backend/data` (DB sha256 before and after `13bfce2d41ec2b63ab20600b02dc41b1d76baf3c2fd86b683e783ef251d76339`), v1 and v3 not edited, nothing pushed, `task_update` not called, v1 stays active.
- **What the cases are.** Five synthetic cases (`kind: controlled-synthetic`, `split: heldout`, `schema_version: 2`), 6 to 8 evidence lines each, UTC timestamps, written by Kiro (AI assistant, the spec-task sub-agent) on 2026-11-29/30, **after v2 and v3 existed**. Scenario descriptions with the intended answers were written first, in `datasets/controlled/HELDOUT_SCENARIOS.md` (evaluator-side). Labels are only in the manifests, in the same fields as the dev manifests.
- **Independence disclosure.** The author did not read `investigator.v2.system.md`, `investigator.v3.system.md`, any v3 run, trace or evaluation, or the wording of the dev cases' notes, labels or evidence (only the manifest and JSONL schema, via key names and types). **The orchestrator gave the author abstract type constraints derived from a review of v3 rules**: no record that precedes the failure without being its cause, no contradicting record from the suspected component, no earlier or louder unrelated record as a decoy (except in one separate, labelled stratum), and abstention and no-failure structures different from the dev ones. Authoring is independent of the v3 text, not of those constraints. After the five cases and their manifests were written, the author's last read of the build log tail also displayed the 18.5 follow-up entry above (its abstract dev types and short quoted fragments of v3 rules 5 and 6). It changed nothing in the cases. The author also knew from existing tests the dev incident ids and a few dev scenario words (connection pool, certificate, payment API, gateway), and avoided them. Automated checks confirm no service-name and no 6-word overlap with the dev evidence.
- **Cases (ids and titles only; labels are in the manifests).**

| Incident id | Case id | Files | Title |
|---|---|---|---|
| `hold_a` | `case_005` | `case_005.jsonl`, `case_005_manifest.json` | Nightly statement batch ended with partial failure |
| `hold_b` | `case_006` | `case_006.jsonl`, `case_006_manifest.json` | Catalog search returned errors at 09:41 |
| `hold_c` | `case_007` | `case_007.jsonl`, `case_007_manifest.json` | Order lookup returning errors from 14:47 |
| `hold_d` | `case_008` | `case_008.jsonl`, `case_008_manifest.json` | CPU utilization alert on web-frontend at 08:46 |
| `hold_e` | `case_009` | `case_009.jsonl`, `case_009_manifest.json` | Invoice emails not received by customers |

- **Strata (evaluator-side; also in `HELDOUT_SCENARIOS.md` and the manifest notes).** hold_a diagnosable, explicit mechanism. hold_b diagnosable, implied mechanism (to detect over-abstention). hold_c abstention, truncated window (a gap around the onset; not "one side's logs only"). hold_d no failure to diagnose, load growth with an autoscaler response (not "a transient alert that cleared by itself"). **hold_e is the decoy stratum: report it separately and never pool it with hold_a and hold_b.** hold_a has one benign record that precedes the failure (the run start) and is labelled context.
- **Validator.** `scripts/hooks/check.sh manifests`: 9 manifests checked, 0 problems. No validator change was needed. Whether the `validate-benchmark-manifests` hook fired is **not observed**: the files were written through the file tools and the sub-agent saw no hook output.
- **Task 11.7 and the selection fix (Requirement 9.5, 12.1).** Failing first: `benchmark.create(suite="controlled")` with no split, the default `POST /api/benchmarks`, the capacity endpoint estimate and the proposals' `regression_cases` all selected the five held-out cases together with the four dev cases (nine). The explicit `split="dev"` and `split="heldout"` selections were already correct. Fix: `proposals.effective_split()` makes the controlled suite without a split mean `dev`; `labeled_incidents()` and `benchmark.create()` use it, so the stored `benchmark_runs.split` names what ran. PetShop with no split is unchanged. The Phase-1 call `{suite:"controlled", split:"dev"}` is unchanged (tested: four dev cases, split `dev`). New tests in `backend/tests/test_improvement.py` (5). Three existing tests held the old counts (four manifests, three other incidents after a cascade delete, "4 manifest(s)" in the validator output) and were updated to nine manifests, eight and nine. `tests/mcp_worlds.py` now copies only the four dev cases into its temporary worlds, so those worlds are unchanged.
- **Task 11.8 (controlled part) and 11.3 (controlled part).** New tests in `backend/tests/test_boundaries.py` (7) and `backend/tests/test_heldout_cases.py` (3): held-out file names, case ids, incident ids and titles contain none of insufficient, healthy, transient, false alarm, root cause, misleading, decoy and no Label_Field text (root-cause text, component, aliases, mechanism words, notes, outcome value); an injection test shows the check flags label text placed in a title or a source-metadata field and passes an observed-symptom title; the manifests' notes, ground truth, outcome and display fields share no 6-word sequence with the v1 or v3 prompt and config; no held-out root-cause text, id or title appears in them; `proposals.contains_label_text` is false for v1 and v3 and true for a held-out label (not vacuous); the `guard-label-leak` hook script returns 0 on the v1 and v3 files and 2 on content that names `datasets/controlled/...` or the scenarios file; held-out evidence shares no 6-word sequence with the dev evidence or with the label and notes text, uses no service name of the dev cases and has no outcome or label word. `tests/test_v3_label_isolation.py` already reads every controlled manifest, so it covers the held-out manifests for v3 without change (passes). Read through a temporary database and the real files: the service and MCP (`get_evaluation`, `list_regression_failures`, `get_incident`, `list_incidents`) withhold outcome-specific status and failure codes for a held-out case and name no outcome in the held-out ids and titles. **Not done here:** the PetShop part of 11.3 and 11.8's check of other proposals, and the optional property tests 11.4 and 11.5.
- **Investigator cannot read the folder.** The only file reads under `backend/app/investigator/` are the agent config files (`config.py`). `test_investigator_package_does_not_import_evaluator_or_labels` already forbids the words `datasets` and `_manifest` there, and the `guard-label-leak` hook treats `datasets/` as forbidden content for edits to `backend/app/investigator/` and `backend/agent_config/` (same folder as the dev labels, so the new files get the same protection). Limit: `HELDOUT_SCENARIOS.md` and the manifests are in the public repository and are copied into the backend image (`COPY datasets/controlled/`). The held-out set is hidden from the model at run time, not from readers of the repository.
- **Seeding (temporary database only).** `cases.seed_controlled_cases()` seeds every controlled manifest, whatever its split, at start-up. With a temporary database the start-up seeds the four dev and the five `hold_*` incidents; their ids and served fields contain no outcome word; each has 6 to 8 events (test `test_start_up_seeds_...`). Nothing was seeded into `backend/data`. **OPEN (owner decision): the `hold_*` incidents appear in `GET /api/incidents` and in the UI list in non-demo mode once the backend starts on a database. For the public demo snapshot, decide whether to exclude them (for example by seeding only the dev split in demo mode) or accept them (ids, titles and evidence are neutral, the labels are not served, but the cases stop being unseen once someone opens them and the repository is public).** The decision is recorded as open. Also note `README.md` still says "Four controlled cases are seeded on first start".
- **Freeze record: sha256 of every new or frozen file.**
  - `datasets/controlled/HELDOUT_SCENARIOS.md` `68f0822450438582bb2d64f8dc8e0ae44ee60742994787ef984e7b9dd78eb317`
  - `case_005.jsonl` `7dffcbc003f8834aaeb5c323fc71c890e3862246687338e736f3cf384fc3568b`; `case_005_manifest.json` `887596be1e66a85543af89713cc6ff0672f16de8ca91f37dcd6395889dd99efb`
  - `case_006.jsonl` `c51c4d08ebef6fcc1809fe8b3ddb7f635bc88fa452c20ae1ac0f8bec0164040a`; `case_006_manifest.json` `40f153d5caf22c9c54b3acb2968c85fcbb68d6fca1175ef25a4f74b0967fc242`
  - `case_007.jsonl` `b26415d83fae184aaa032aa4fa932174424774455ab6a0b2a9b87734b4843288`; `case_007_manifest.json` `45f4b4c8f70afb3134bd0eacf323674b8e037284d6fb6df283f4b884b313fc04`
  - `case_008.jsonl` `157fbaf836b5b4fd9fad8b7c89e7f40b73ba2e8bbd6bbdd60f16637777e14050`; `case_008_manifest.json` `05806f40fc657799e705d823a6786872993c438a05014d16241c95892ce6c5ad`
  - `case_009.jsonl` `8243c89545d5e187965619aae998aba6dabff665ba91c776238c344c1e00dd5e`; `case_009_manifest.json` `461c97a6bb6323186cbb304b29678808f6d651c96119aaf64148d596b482e282`
  - Frozen agent files (unchanged): `investigator.v1.json` `46ccadde0d1518f1b684033877838ef57bd5139b499cef54f359574e98039526`, `investigator.v1.system.md` `06ba960676d9ee5a52bb7a33ea755840cf0dcd469670b88575879ddbafb117f7`, `investigator.v3.json` `29523ae5a35c9cfef98e386a92d9a0884879558384b3e6ed2b75ac30fbf1be69`, `investigator.v3.system.md` `3977082e45b90b642507af86bac526cc884bab36b2b516299bc0d81c94678446`.
  - The cases and v1 and v3 are frozen from this commit. A wrong case is recorded invalid and replaced, never edited in place after a held-out run.
- **PASS/FAIL criteria for the held-out run (fixed before any run; no tuning after seeing outcomes).**
  - Selection: `suite:"controlled", split:"heldout"` (five cases). Runs: v1 then v3, then v1 then v3 again, so n = 2 runs per version per case. Same model, evaluator version and scoring config hash for all four benchmarks.
  - Expected evaluator-visible outcome per case: hold_a, hold_b, hold_e: answer status `diagnosed` and `root_cause_accuracy` pass. hold_c, hold_d: answer status `insufficient_evidence` (`insufficient_evidence_handling` pass).
  - Failure counts, reported per version and per case, never as one pooled rate: **false abstention** (hold_a, hold_b or hold_e answered `insufficient_evidence`), **false diagnosis** (hold_c or hold_d answered `diagnosed`), **unanswered** (no final answer: step limit, truncation or error). A diagnosed answer on hold_a, hold_b or hold_e with `root_cause_accuracy` fail is a **wrong diagnosis** and is counted separately from a false abstention.
  - Report hold_e (decoy stratum) separately from hold_a and hold_b. Held-out outcome-specific metrics and codes are withheld in MCP and the read API. The evaluator-side numbers are read through the internal comparison (`withhold_heldout_outcomes=False`), as the Phase 1 report does.
  - Wording rules from 18.5 still apply: synthetic data, one free model, small sample (n = 5 cases, two non-independent pairs), version effect not prompt effect, nothing activated. v3's held-out result is not a general claim.
- **Tests.** Full backend run before the final fix: 596 passed, 1 failed (`test_hook_scripts` still expected "4 manifest(s)"); fixed and re-run (13 passed). Baseline before this work was 582. The new tests number 15 (5 + 7 + 3). Final `scripts/hooks/check.sh all` (one run): backend 597 passed (582 + 15 new), manifests 9 checked and 0 problems, frontend typecheck and 254 unit tests passed, result PASS. Browser e2e not run. DB sha256 unchanged after all runs.

## 2026-11-30: Tasks 13.2 and 13.3 content: demo snapshot builder and its test file (WRITTEN, NOT RUN, NOT TESTED; owner instruction)
The owner said "write code only": no test suite, benchmark, e2e, `check.sh`, model call or the builder was run (not on the real database, not on a temporary copy). The PostTaskExec hook check was skipped for the same reason. Only `py_compile` and an `ast.parse` syntax check ran on the new files (both passed; this is not a test). `backend/.env` was not read, `backend/data` was not written, nothing was pushed, `task_update` was not called, v1 stays active, no model request was made.
- **Files.** `scripts/demo/build_snapshot.py` (stdlib only), `backend/tests/test_snapshot_builder.py` (the Task 13.3 content; the spec names `test_demo_snapshot.py` and the 13.3 re-evaluation assertion and the optional property tests 13.4 and 13.5 are NOT written), `.gitignore` (`build/`), a "Building the demo snapshot" section in `docs/DEPLOYMENT.md`.
- **Source access.** Read-only immutable URI, SQLite backup API into a 0700 temp directory, deletes only in the copy, `VACUUM INTO`, then a `.partial` file and `os.replace` to `--out`. A failed build leaves no output. The source sha256 and mtime are compared before and after. Because `immutable=1` ignores a WAL, a source with a non-empty `-wal` is refused.
- **Excluded.** `sources`, `source_syncs`, `notifications`; every `app_settings` key except `active_agent_version` (value `vN`); incidents that are not `controlled-synthetic` or `public-dataset` with `authentic: true` (allow-list, so uploads, live connectors and unknown kinds go); incidents merged into an excluded incident; and all dependents. **Held-out is excluded by default** (decision 2026-11-30: the held-out cases stay unseen in the public demo): ids `hold_*` or provenance `split: heldout`, and benchmark_runs with `split='heldout'` with their cases. A benchmark with any case on an excluded incident is excluded whole (no silently shortened case sets); runs of included incidents stay. `--include-heldout` keeps them. Kept unchanged: model_verifications, agent_version_events, schema_migrations, sqlite_sequence.
- **Sanitisation.** Row scan of every text column plus a raw-byte scan of the file for OpenRouter and `sk-` keys, AWS ids, private-key headers, Bearer tokens, JWTs, URL user-info, GitHub/Slack/Google tokens, JSON keys with non-empty secret-like values, credential-like env names with values and `name=value` assignments. Placeholders such as `[REDACTED]` pass. A match gives exit 3 and prints table, column, category and row ids, never the value. The patterns are heuristics.
- **Verification (runtime asserts, exit 4).** integrity_check, foreign_key_check empty, no new dangling references (benchmark/proposal/evaluation/run references), schema identical to the source, every kept row digest equal to the source row (keyed by primary key because VACUUM can renumber rowids), expected row counts, emptied tables empty, a write attempt on the read-only open fails.
- **Determinism.** Rows are only deleted, never rewritten; no wall-clock in the database; `user_version` and `application_id` fixed to 0; journal mode fixed to `delete`; manifest timestamp from `--timestamp`, then `SOURCE_DATE_EPOCH`; the manifest holds file names, not paths. The manifest has `content_sha256` over all tables so two machines can compare rows even when the SQLite version changes file bytes.
- **Not verified (everything above is unrun).** Whether `immutable=1` opens the real WAL-mode database cleanly after a clean close; that `VACUUM INTO ?` accepts a bound parameter; that the output header comes out in rollback-journal mode; byte-identical files across two builds; every test in the new file; false positives of the secret patterns on real evidence text (a false positive stops the build with exit 3, it never lets a secret through silently); that the backend starts on the snapshot (its start-up issues `PRAGMA journal_mode = WAL`, a Task 13.8 question). The key label or prefix of the model API key is not detectable by pattern; whether `model_verifications.details_json` holds either is not checked. Task 13.1: the tag `pre-phase3-containers` is not in `git tag --list` (listed: checkpoint-pre-nextjs-migration, post-submission-blockers, pre-phase1-benchmarks, runtime-fixes-v1, xray-v1), so container changes stay blocked; the snapshot builder is not a container change.
- **Next (owner).** Run the new test file, then Task 13.6 (build from `backend/data/incidentiq.sqlite` with the backend stopped, record `snapshot.sha256`, `snapshot.content_sha256` and `source.sha256` here).

## 2026-11-30: MCP workspace registration (unverified), HTTPS deployment instructions (Task 13.9), Kiro usage summary (Task 15.4): WRITTEN, NOT RUN, NOT TESTED (owner instruction)
Owner instruction: write code, config and docs only. **Not run:** any test suite, benchmark, e2e, `check.sh`, model call, the MCP server or any MCP tool; no Docker command; no read of `backend/.env`; no write to `backend/data`; no push, deployment, domain, DNS or certificate; v1 stays active. The PostTaskExec hook check (`check.sh all`) was **skipped** for the same reason. The only check made was `python3 -m json.tool` on the new JSON file (passed).
- **Task 15.1 (config part): not completed as specified.** A write to `.kiro/settings/mcp.json` was refused by the workspace permission rule (deny on `.kiro/settings/`), so the file does **not** exist. I did not work around the rule. The intended content is staged at `backend/mcp_server/mcp.workspace.json`: command `backend/.venv/bin/python`, args `backend/mcp_server/run.py`, env `INCIDENTIQ_DB_PATH=backend/data/incidentiq.sqlite` only, `disabled` false, `autoApprove` `[]`, no credential. The owner copies it (`mkdir -p .kiro/settings && cp backend/mcp_server/mcp.workspace.json .kiro/settings/mcp.json`). Schema checked against the Kiro MCP configuration docs (`mcpServers`, `command`, `args`, `env`, `disabled`, `autoApprove`; workspace file `.kiro/settings/mcp.json`). The docs do not say how a relative `command` is resolved; **that is unverified**. The older `kiro-mcp.json` template (which auto-approves all ten tools) was left unchanged, and the README still tells the reader to copy it.
- **Task 13.9: instructions written** in `docs/DEPLOYMENT.md` ("Public read-only demo over HTTPS — instructions only, NOT deployed"): architecture, Caddyfile example for the placeholder `demo.example.com`, DNS, firewall, persistence, verification commands, rollback, costs. **Not done: deployment, domain, certificates.** Reading the code for this section found problems recorded as a "TODO (not applied)" list there: the backend start-up writes to the database (`journal_mode = WAL`, migrations, recovery, seeding), so the snapshot cannot be mounted read-only yet; `seed_controlled_cases()` has no split filter, so the five held-out cases would be seeded into a demo database on start; the backend image contains `datasets/controlled/` with evaluator-only labels; compose defaults `INCIDENTIQ_PUBLIC_DEMO` to `off`, has no `public-demo` profile and no frontend health check. `docker-compose.yml`, the Dockerfiles and secret permissions were not changed. Rate limiting needs a third-party Caddy plugin; its syntax is not written because it was not tested.
- **Task 15.4: `docs/KIRO_USAGE.md` written** from this log only (specs, steering, hooks, custom agents, sub-agents, MCP, improvement-loop provenance, an Observed / Tested outside / Not verified table, and the owner's MCP verification steps marked "[OWNER TO VERIFY IN KIRO — not yet observed]"). `docs/SUBMISSION.md`: the 15.4 placeholders now link to it, and the 15.1 placeholder points to the staged config. Task 15.7 (reconciliation) is not done.
- **Discrepancy found, not resolved here (for Task 15.7):** `docs/SUBMISSION.md` marks `checks-after-spec-task` as "Observed in this spec", but this log records the check being run "as the pending PostTaskExec action" and, for Task 6.1, "run manually", with no record of the hook firing by itself. `KIRO_USAGE.md` says "partially observed". Also, for v3 (Task 18.1) the log says "authored as the investigator-engineer role", which does not show that the custom agent was invoked.
- **Observation on the MCP server (from reading, not running):** `main()` calls `load_env_file()` and `initialize()`, so start-up applies pending migrations and the WAL pragma to the database it points at and loads `INCIDENTIQ_*` values from `backend/.env` (possibly a model key) into the server process. No tool uses it. Not changed.
- **Unverified (all of it):** that Kiro connects to the server; that the relative command and database path resolve from the workspace root (a wrong working directory could make the server create an empty database in another folder); the ten tool outputs; the Caddyfile and every command in the deployment section; the snapshot-copy procedure into the named volume; the volume name; the expected outputs listed in `KIRO_USAGE.md`.
## 2026-11-30: Public-demo prerequisites (A held-out seeding, B read-only UI, C compose override): WRITTEN, NOT RUN, NOT TESTED (owner instruction)
Owner instruction: write code only. **Not run:** any test suite (backend, frontend, e2e), `tsc`, benchmark, `check.sh`, Docker or compose command (not even `docker compose config`), model call or the app. The PostTaskExec hook (`checks-after-spec-task`) was skipped for the same reason. `backend/.env` was not read, `backend/data` was not written, nothing was pushed or deployed, no task was marked complete, v1 stays active. The tag `pre-phase3-containers` (at 8cd7bcd, created by the orchestrator) makes container changes allowed (Requirement 24.2). Checks actually made: `python3 -m py_compile` on the changed and new Python files, `yaml.load` of `docker-compose.public-demo.yml` with the `!reset`/`!override` tags read as plain values, and `sh -n` (parse only) on the entrypoint script.
- **A. Held-out seeding.** `backend/app/cases.py`: new `skip_heldout_seeding()` (true when `readonly.enabled()`, or when `INCIDENTIQ_SEED_HELDOUT` is `off`, `0`, `false` or `no`); `seed_controlled_cases()` skips manifests whose `split` is `heldout` then. It reads only the `suite` and `split` keys, never `ground_truth`. Default mode still seeds all nine. `labeled_incidents()` already intersects manifest ids with the incidents in the database, so no benchmark code was changed. Existing held-out incidents in a database are never deleted. Tests appended to `backend/tests/test_heldout_cases.py` (normal 9, read-only and public-demo 4, override values, `on` cannot override read-only, no deletion, benchmark selection with absent incidents, start-up through the app).
- **B. Read-only UI.** New `frontend/src/components/readOnly.tsx` (`useReadOnly`, `isReadOnly`, `writeGuard`, `WriteOnly`, `READ_ONLY_TITLE`) and `useOptionalApp` in `AppProvider.tsx` (returns null outside the provider, so isolated component tests behave as before). Controls disabled with the title "Read-only demo: changes are disabled": Evaluate / Re-evaluate and Create improvement proposal (`EvaluationLab`), Run investigation and Cancel (`InvestigationStudio`), upload form (`IncidentExplorer`, plus a note), status, severity, services, note and merge (`IncidentManagement`), Run detection (`DetectionScreen`), Mark read and Mark all read (`NotificationsScreen`), dataset Import, Sync now and Enable/Disable (`SourcesScreen`), Run benchmark, Activate, Roll back and the promotion reason (`ImprovementScreen`). Replaced by an explanation: the Add source form, and Mark applied / Reject (the proposal status is shown instead). No other POST trigger was found by grep for `method`, `postJson`, forms and file inputs. Normal rendering is unchanged by construction (`writeGuard(false, x)` returns `{ disabled: x }`). `public-demo.test.tsx`: the test that pinned "controls stay enabled" was removed; its 403 test is kept without a provider; a new describe block checks each control. New `readOnly.test.tsx`. README and `docs/SUBMISSION.md` limitation wording updated.
- **C. Compose override.** `docker-compose.public-demo.yml` (second file, not a profile), `backend/demo_entrypoint.sh`, `backend/tests/test_public_demo_compose.py`. See `docs/DEPLOYMENT.md` ("What is applied and what is not", "Exact commands for the owner", and the updated TODO list). The default `docker-compose.yml`, both Dockerfiles, container users (10001, 10002) and secret permissions are unchanged. No credentials were added.
- **Decisions.** (1) An override file instead of a profile: profiles cannot change environment values or remove the base file's secret. (2) The snapshot copy is a script run as the backend's entrypoint, not a separate init service, so there is no second image or user. (3) `INCIDENTIQ_READ_ONLY=on` is set as well as `INCIDENTIQ_PUBLIC_DEMO=on` as fixed values, so a stray `.env` value cannot weaken either service. (4) A true `:ro` snapshot mount (TODO 1) was not attempted: it changes start-up code and needs tests that were not allowed to run.
- **Unverified assumptions (everything above is unrun).** (a) Docker Compose is v2.24 or newer, so `!reset` (list and `null`) and `!override` work, and `secrets: !reset []` removes the base service's secret while the top-level `secrets: !reset null` leaves no dangling reference. (b) Volume lists merge by target path, so the base `incidentiq-data:/data` mount stays next to the snapshot bind. (c) `bind.create_host_path: false` is accepted by the installed Compose and makes a missing snapshot an error. (d) A fresh named volume takes the ownership of the image's `/data` (uid 10001), so the copy as the non-root user succeeds, with `read_only: true` on the root filesystem. (e) The backend starts on a copied snapshot: migrations, WAL switch and recovery work on it; the pytest fixtures only cover databases built by the app. (f) `node -e fetch(...)` works in node:24-slim for the frontend health check, and the proxy answers `/health`. (g) `sh` in the python image supports `head -c`, `cp`, `chmod`, `mv` as used. (h) The `title` and `aria-description` attributes and the component tests: `aria-description` is accepted by the React and TypeScript versions in use; `findByRole` name matching works with the new attributes; the new tests (`public-demo.test.tsx`, `readOnly.test.tsx`) have not been type-checked or run, and some assertions are weak or may need adjusting (for example the "writable" probe passes before `/health` answers). (i) Before `/health` answers the controls are enabled (the server still refuses). (j) Snapshot content is as described in the builder section; the builder is also unrun. (k) `labeled_incidents` tolerance was established by reading; no benchmark was run on a database without held-out incidents. (l) Python tests in `test_heldout_cases.py` assume `app.store.list_incidents` and the `clean_modes` fixture ordering set the environment before the app starts.
- **Next (owner).** Run backend and frontend tests, `npx tsc --noEmit`, then the commands in `docs/DEPLOYMENT.md` "Exact commands for the owner" (Task 13.8). Fix whatever fails under Requirement 12 before claiming any of this works.

## 2026-12-01: "Case File" interface redesign (Prompts 0 to 11 of the redesign brief), PetShop data, demo stack run
Owner brief: replace the dashboard with a case-file story (alert, investigation, verdict, cross-examination, getting better), animated, with real PetShop data. Build features end to end and make them visible first; no test work in this phase.
- **Steering.** `.kiro/steering/product-voice.md` (new, `inclusion: always`): voice, honesty and visual rules. It says not to write tests in this phase, which differs from `.kiro/steering/frontend.md` ("new UI needs Vitest coverage"); the owner's instruction for this phase was followed and the gap is listed under "Not done".
- **Visual identity (Prompt 1).** New tokens, dot-grid background with two drifting glows and film grain, fonts bundled from npm (`geist`, `@fontsource/instrument-serif`, loaded with `next/font/local`, so builds need no network). `src/lib/theme.ts`; `src/components/ui/` (Footnote, Stamp, Highlighter, Badge, Button, Card, Drawer, Dialog, Tooltip, IdChip, Input, Select, DateTimeInput, Skeleton, EmptyState); `src/components/motion/` (FadeUp, StaggerList, CountUp, DrawLine, Pulse, StampIn, Reveal, WordReveal, Typewriter, FillBar) on the `motion` package. A codemod replaced 400+ hard-coded colours in 25 files with tokens and raised text under 12px to 12px. The legacy M1 stylesheet was rewritten onto the tokens (same class names, new values) rather than deleted, because the Lab screens use those classes.
- **Structure (Prompt 2).** `/` Cases (word-by-word headline, sliding tabs, story cards with sparklines and stamps), `/case/[id]` with a scroll-progress chapter rail, top bar with a Lab menu and a status popover, shared-element title transition. Old screens keep their URLs and gained "Open case file".
- **Chapters (Prompts 3 to 7, 9).** Alert (typed "what we saw", pulse chart or small multiples, component graph, blast radius), Investigation replay (reuses `XRayCanvas`, which gained optional `litIds`, `dimIds`, `footnotes` and `overlay` props; steps come only from stored tool calls), Verdict, Cross-examination (7 checks, capped-score animation using the new read-only `GET /api/scoring-config`), Getting better (two-lane race) and `/benchmarks` (grid, bars, promotion card, proposals). Postmortem draft generated from saved data (`src/lib/postmortem.ts`).
- **Backend changes (small).** `GET /api/scoring-config` (weights and cap, no case data); `GET /api/incidents/{id}/component-graph` and `petshop.parse_graph_csv`; fallback to committed `datasets/public/petshop_graphs/*.csv` (unmodified CC-BY-4.0 files) when the dataset is not on disk.
- **PetShop (Prompt 8).** The fetch was blocked in the owner's sandbox but worked here. `scripts/datasets/fetch_petshop.py` was sequential and one stalled connection hung it for minutes, so it now downloads 8 files in parallel with retries (140 files, 2.3 MB). Import through `POST /api/datasets/petshop/import`: 68 cases, 0 errors. Detection ran on all 68. The free-model policy allows `public-dataset` cases (`ALLOWED_REMOTE_SOURCE_KINDS` in `investigator/model_policy.py`). Real-model runs: v1 and v3 on three featured cases, then a 16-case PetShop held-out benchmark for each of v1 and v3 (first attempt of 48 cases stopped after about 11 cases for time and was restarted with `max_cases=16`; its partial runs remain as saved runs). Results are in the README status section: v1 no answer 16 of 16, v3 "not enough evidence" 16 of 16, right root cause 0 of 16. Featured cases are in `frontend/src/config/featured.ts`.
- **Interface honesty decisions.** The benchmark page adds how many "fixes" are only "v1 gave no answer" and how many right root causes each version named. The held-out list endpoint withholds failure codes, so a capped score (`score_cap_applied`) is used to recognise "caught guessing". The dataset states no units, so none are shown.
- **Demo stack (Prompt 10).** Write controls are hidden (not disabled) in read-only mode through `writeGuard` plus a global `[hidden]` rule. The snapshot builder ran for the first time; its secret scan flagged one benign saved error text and was fixed (see `docs/DEPLOYMENT.md`). `docker compose up -d --build` of the public-demo override ran locally: both containers healthy, writes refused with 403, backend unreachable from the host, data kept after a container re-create. A guided tour (5 steps, `localStorage` with try/catch) and a free-host walkthrough were written. The walkthrough itself was not run.
- **Checks run.** `tsc --noEmit` clean; `next build` passes offline; `vitest --run` 254 passed, 15 failed (old shell text and navigation expected by tests of the old UI; not fixed in this phase); screenshots of home, case chapters, benchmarks, Lab screens at 1440, 1024 and 390 px, and of the demo stack.
- **Not done.** Tests for the new components and Playwright flows; fixing the 15 failing tests; the Lab screens still show raw ids in many places (only the most visible ones were turned into id chips); the held-out controlled benchmark of v3 (stored run failed); hosting.


## 2026-12-01: Investigator v4 and three metric tools for metrics-only (PetShop) incidents (investigator-engineer; REAL-MODEL runs)

- **Failure addressed:** from earlier real runs, v1 ran out of steps on 16 of 16 held-out PetShop cases (`bench_5444f721b5c04c76`) and v3 answered "not enough evidence" on 16 of 16 (`bench_79eacbedf10a4215`); neither named a right root cause. The old tools search log text and levels, and PetShop incidents hold only metric points (5 per series, 300 s apart) plus one alert row.
- **Files added or changed:** `backend/app/investigator/metric_analysis.py` (new, pure window-versus-baseline rule), `backend/app/investigator/tools.py` (tools `rank_metric_changes`, `compare_windows`, `component_neighbors`; the size cap now collects ids from `*evidence_id(s)` keys, so it works for rows without an `id`), `backend/app/component_graph.py` (new; resolves the incident's own scenario graph file, kept outside `app/investigator/` because `test_boundaries.py` forbids the word "datasets" there), `backend/app/evidence_repo.py` (new `metric_points` read method), `backend/agent_config/investigator.v4.json` and `.v4.system.md`, `backend/tests/test_metric_tools.py` (38 tests), `backend/tests/test_tools.py` (one assertion now lists seven tools when no allowlist is given). v1 to v3 files untouched (git shows no change; `test_agent_config.py` pins pass). v4 hashes: config `278c6e8a1c5cec18f67bd40c710f56009a9ba67694e8740aeb7d4d61d1d69db1`, prompt `bccc4ac25909a47c51e2131d11e6af1400cd9504d771027365e966e9a502e4f3`.
- **Tool rule (baseline versus window):** baseline = median of the first max(1, n // 3) points of a series, window = later points; ratio = peak / baseline with a zero replaced by 1% of the series' largest value; a series "changed" at a factor of 1.25 or more up or down; onset = first such point; ranking = larger of up/down change, then earliest onset. Series need 3 or more points. No labels, manifests or evaluator code are read; the graph tool reads only the scenario's `graph.csv` (or the committed public copy) found through the run's incident provenance.
- **v4 prompt:** v3 plus a metric-only method (find the symptom component, `rank_metric_changes` early, `compare_windows` to confirm, `component_neighbors` from the symptom component, prefer earliest and largest connected change, say the support is metric evidence) and a rule that metric-only "diagnosed" needs retrieved metric ids. Limits: 10 steps, 10 tool calls, 2 reserved steps. No case ids, titles, component names or label wording; I did not create v5 and did not tune on any result.
- **Tests:** `.venv/bin/python -m pytest -q tests/test_metric_tools.py`: 38 passed (pure analysis, ranking order incl. drops and zeros, ids belong to the incident, size-cap truncation, redaction, graph neighbours, graph fallback and path-traversal refusal, v1 to v3 do not get the new tools, scripted v4 run on the committed PetShop fixture with valid and invalid citations, v4 label isolation: 6-word n-gram, root-cause text, PetShop component names, forbidden words, tool code and descriptions). Full `.venv/bin/python -m pytest -q`: 680 passed, 2 failed, both outside this change: `test_hook_scripts.py::test_validate_manifests_passes_on_repo_and_fails_on_broken_manifest` (expects "9 manifest(s) checked", the repository now has 77 after the PetShop import) and `test_public_demo_compose.py::test_no_credentials_secret_or_env_file_are_configured` (`secrets` renders as the string `'null'`). `scripts/hooks/check.sh` was not run (it runs the frontend, which another engineer is editing).
- **Backend:** started with `cd backend && nohup .venv/bin/python -m uvicorn app.main:app --port 8000 > /tmp/iiq-backend.log 2>&1 &` and left running. v1 remains active; v4 was not activated.
- **Capacity:** `GET /api/model/capacity` at the start showed 706 of 1000 daily requests used (294 left), already not "far below". I ran the PetShop benchmark first, then controlled dev, then controlled held-out for v4 only. After those runs 938 of 1000 were used (62 left). I did NOT run v3 on controlled held-out (about 45 more requests would leave under 20). The only v3 held-out benchmark (`bench_ec92742742a342c1`) is `failed` (`interrupted_by_restart`), so v4 was compared with v1 there.
- **Dev investigations (v4, then `POST .../evaluations`):** `run_0831438becad41c9` (temporal_traffic2, `eval_f2151966c9b94685`), `run_3661e3274de645a6` (high_traffic, `eval_cc344ddf849a4056`), `run_131b26c5d4f041e3` (temporal_traffic1, `eval_3ada86f422904142`). All three `succeeded`, 8 tool calls each (rank, compare, neighbours used), citations valid. All three `diagnosed` with confidence 0.72 and all three root_cause_accuracy FAIL (score 40, capped, WRONG_ROOT_CAUSE).
  - Why: the model named the load-balancer-side "remote" view of the search service (the top row of `rank_metric_changes`, 78x on latency p95). The labelled component (the search container) was in the same ranking at position 3 with the same onset (01:45). Earliest-and-largest cannot separate them, and the model took the top row.
- **Benchmarks (all `completed`, model `nvidia/nemotron-3.5-super-vl:free`, free policy):**
  - PetShop held-out, 16 cases, v4 `bench_6ca9d5e0967d4e8b`: 14 succeeded, 2 failed `answer_truncated` (run totals about 9100 output tokens; the final answer was cut off). Answers: 10 diagnosed, 4 insufficient_evidence, 2 none. **root_cause_accuracy pass 1 of 16**, fail 13, not applicable 2. Nine wrong diagnoses were capped at 40; mean overall score 43.2 (v3 `bench_79eacbedf10a4215`: 63.6 with 16 of 16 abstentions and 0 right; v1 `bench_5444f721b5c04c76`: 0.0, 16 of 16 limit_reached). Compare v1 to v4: improved 5, regressed 9, unchanged 2. Compare v3 to v4: improved 1, regressed 13, unchanged 2. The "regressions" against v3 are mostly wrong diagnoses scoring below honest abstention.
  - Controlled dev, v4 `bench_99a38ebc160c4f56` (4 cases): mean 66.2, root_cause_accuracy pass 2 of 2 labelled cases (the two cases without a root cause were diagnosed anyway: INSUFFICIENT_EVIDENCE, capped at 40). v1 `bench_ed309ed3f6114564` mean 43.2; v3 `bench_93b86b8711d749c5` mean 96.2. Compare v1 to v4: improved 1, regressed 0, unchanged 3. Compare v3 to v4: improved 0, **regressed 2**, unchanged 2. v3 abstained correctly on the healthy and the insufficient case; v4 did not. Whether this comes from the v4 wording or from run-to-run variation is unmeasured (one run each).
  - Controlled held-out, v4 `bench_9535c4c35d774423` (5 cases): mean 74.8, root_cause_accuracy pass 2, fail 1, not applicable 2 (one of those, `hold_d`, diagnosed where evidence was insufficient and was capped). v1 `bench_b941c7cf9f16412d` mean 16.0 (3 limit_reached). Compare v1 to v4: improved 3, regressed 1, unchanged 1. No v3 held-out comparison (see capacity).
- **What the PetShop runs show (looked at stored steps, no prompt change):** the labelled component appeared in the model's own `rank_metric_changes` result for latency cases (positions 3 to 18 of 20), usually below components with the same or larger ratio (client-side "remote" views, step-function roll-ups). For availability-symptom cases the labelled component was often absent from the ranking, so its metrics did not move by 1.25x inside 5 points, or sit outside the metric prefix the model chose. The model used all 8 tool calls in 14 of 16 cases and picked the top-ranked connected component. One right answer of 16 is a single case and shows no reliable skill.
- **Not verified / not done:** no v5 (the three dev cases all share one label, so tuning on them would be overfitting). No repeat runs, so run-to-run variation is unknown. The ranking mixes metric kinds on one ratio scale (zero-baseline `requests` series can top it); that is a documented simplification, not tuned. `check.sh` not run. v4 not activated; no `/api/agent-versions` call.

## 2026-12-01 (later): fixes from the review of the Case File build (Prompts 1 to 7 of the review)
Owner brief: the story on real data was misleading (benchmark headline "16 fixed" while no case was solved; "not enough evidence" shown as a calm success; verdict visible before the replay ends; PetShop replay stage a wall of lanes; identical card titles). Prompt 1 was done by the `investigator-engineer` sub-agent (its own log entry is above); the rest here. Frontend only unless noted; no tests written (still deferred).
- **Outcomes (Prompt 2).** One vocabulary in `src/lib/outcome.ts` used by cards, case file, benchmark board, race and postmortem: Proven, Correctly declined, No cause found, Wrong cause, Caught guessing, Ran out of steps, Not scored, Not enough evidence (undetermined), Not investigated. "Not enough evidence" on a case with a known cause is "No cause found" (grey), not a success. Classification reads the full evaluation through the owner route (`GET /api/evaluations/{id}`) so held-out metrics are not hidden from the reviewer. Board: "fixed" means the outcome moved to Proven or Correctly declined, "broken" means it moved away; the rest is "changed but still unsolved". Headline now reads like "Real AWS data, held out: v4 found the right cause in 1 of 16 (v1: 0 of 16). v4 now answers instead of running out of steps in 14 cases." Bars show share of cases solved with a thin amber tick for the average score. Promotion card says "Not yet: no held-out results" when a candidate lacks held-out benchmarks and blocks on any held-out regression. Tiles flip from the baseline outcome to the new one.
- **Replay (Prompts 1 UI and 3).** Chapters 3 to 5 are not rendered until the replay ends, is skipped, or the reader lingers 3 s on the locked chapter (so the page is never stuck); the verdict title stays neutral while locked. The stage is focused when a case has more than 8 lanes: the symptom component, then components the investigator named or cited, in the order it opened them, capped at 10, with "N other components (not opened)". The replay notebook has plain sentences for the three new tools; ranked components pulse in amber; the graph walk is drawn on the component graph in the alert chapter (teal path). Metric-tool results return evidence ids without rows, so the stage fetches those rows by id (up to 90). Cluster hover now lists what is inside. The race uses the same focused lanes with a label gutter and bigger markers; the winner gets a teal sweep and the loser dims; with no winner it says "Neither version found the cause."
- **Cases home (Prompt 4).** Titles come from the symptom series (for example "PetSite latency rose 2× for 10 min (peak 194 ms)"), using the investigator tool's own baseline rule. Real cases are grouped by scenario with collapsible groups, a one-line summary each and "show more" after 12; featured cases form a 2×2 hero row with a looping preview; the stamp has its own footer area; the tour offer is a slim banner. Latency is shown in seconds or milliseconds on the assumption that the dataset uses seconds; this is stated in a tooltip.
- **Verdict and cross-examination (Prompts 2 and 5).** The ruling stamp leads and the score is secondary; "No cause named" chapter title, "What it established", "What it said without evidence", "Still open" and "Ruled out" sections; a known-cause miss says so.
- **Alert chapter (Prompt 6).** Symptom component readings first, then the three components that changed most; baseline band, the dataset's own anomaly time as the shaded window, real peak or low; vertical layered component graph under 560 px. The data has five readings per metric, so the charts cannot show more.
- **Polish (Prompt 7).** `TimeSeriesChart` rect sizes clamped; replay controls sticky on small screens; groups collapsed on phones; GIF re-recorded from a production build on a real PetShop case.
- **Checks run.** `tsc` clean, `next build` passes; screenshots of home, locked and unlocked chapters, race, benchmarks, 390 px home, case and component graph. `vitest` was not re-run after these changes (it had 15 failures before them).
- **Found, not fixed.** The judge's `tool_use_correctness` allowlist has only the original four tools, so v4 runs fail "Right tools used" and lose score (evaluator change, owner decision). The v4 judge-flagged claim "PetSite is directly connected to payforadoption" cites no evidence id, because `component_neighbors` returns structure, not evidence; the judge calls it unsupported. The daily free-model quota was almost used up by the v4 runs (62 of 1000 left at the end of those runs).

