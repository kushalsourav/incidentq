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
