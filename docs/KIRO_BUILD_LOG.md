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
