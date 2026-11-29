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
