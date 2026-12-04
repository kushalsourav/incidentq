# Implementation Plan: Submission Freeze Readiness

## Overview

This plan carries out the `submission-freeze-readiness` design on the existing IncidentIQ codebase (Python/FastAPI backend in `backend/app/`, Next.js/TypeScript frontend in `frontend/`, SQLite store). It adds no product module and no framework. Backend tests use `pytest` plus Hypothesis; frontend tests use Vitest plus fast-check.

The submission deadline is **Friday 4 December 2026**. Work runs in this order:

1. Audit verification limited to findings that affect benchmark and investigator reliability, then Phase 1: the real-model v1/v2 paired controlled benchmark with `nvidia/nemotron-3.5-super-vl:free`.
2. A **mandatory stop-and-report gate**. No activation, rollback, forced activation or versioned investigator config change happens without an explicit User decision.
3. Submission blockers: label-leak fixes in MCP and the read API, public-demo read-only verification, the Docker secret fix, and README/ROADMAP/DEMO_PLAN correction.
4. Phase 2: held-out robustness.
5. The rest of Phase 3: demo snapshot, container verification and HTTPS instructions. No deployment happens without approval.
6. Phase 4: Kiro proof and submission materials.

While a benchmark waits for the 00:00 UTC free-request reset, work continues on submission-blocker tasks that need no model requests (Requirement 26.3).

**Revised 2026-11-29, after the Phase 1 report.** The owner decisions in Notes ("Owner decisions of 2026-11-29") change scope and order: v2 promotion was rejected, v3 candidate development is authorized, Task 8 is deferred, Tasks 15.5 and 15.6 move ahead of optional Phase 2, and new Tasks 17 to 19 (runtime repair, v3, v3 benchmarks) run before Task 11. Where the numbered list above disagrees with Notes ("Execution order"), Notes governs.

## Tasks

- [x] 1. Verify the independent audit and set up test tooling
  - [x] 1.1 Record the baseline state in the Audit_Verification_Record
    - Append an "Audit_Verification_Record" section to `docs/KIRO_BUILD_LOG.md` with `git rev-parse HEAD`, a `git status` summary, and whether `docs/CODE_AUDIT_2026-11-29.md` is tracked or untracked
    - Run `.venv/bin/python -m pytest -q` in `backend/`, plus `npm run typecheck` and `npm test` in `frontend/`. Record the actual counts next to the audit's stated counts
    - _Requirements: 1.1, 1.3_

  - [x] 1.2 Classify every audit finding
    - Classify each numbered P0, P1 and P2 finding as confirmed, refuted, partially confirmed or not checkable. Cite a file and line, command output or commit for each one
    - Mark each finding as in scope (it blocks the submission or affects its accuracy) or as a Deferred_Finding with the reason for deferral. Leave code unchanged for refuted and deferred findings
    - Keep the P0 findings 1 to 6 as the order of work unless a finding is refuted. Prioritise the findings that affect benchmark and investigator reliability
    - _Requirements: 1.2, 1.5, 1.6, 1.9, 1.10_

  - [x] 1.3 Write the failing-first deadline test for audit finding P1-8
    - In `backend/tests/test_runner.py`, add a test that drives `runner.execute_run` through `openai_compatible.complete` with a synthetic clock and scripted 429 responses. It asserts that total wall-clock time, including `_pace` and `_retry_wait` sleeps, does not exceed `limits.total_timeout_s`
    - Record in the Audit_Verification_Record whether the test fails (finding confirmed) or passes (finding refuted). Change `runner.py` or `openai_compatible.py` only if the test fails as expected, and keep the change to the smallest fix that makes the test pass
    - The P0 order of work continues while this test is pending
    - _Requirements: 1.4, 1.5, 1.8, 12.1, 12.2_

  - [x] 1.4 Commit the audit report
    - Commit `docs/CODE_AUDIT_2026-11-29.md` with a commit message identifying it as an independent audit not written by Kiro
    - _Requirements: 1.7_

  - [x] 1.5 Add the property-based testing libraries
    - Add `hypothesis` to `backend/requirements.txt` and install it into `backend/.venv`
    - Add `fast-check` as a dev dependency in `frontend/package.json`
    - Confirm that the existing backend and frontend suites still pass
    - _Requirements: 24.1, 24.7_

- [x] 2. Run the Phase 1 pre-benchmark checks and add the read-only report helper
  - [x] 2.1 Back up the database and tag the pre-benchmark commit
    - Copy `backend/data/incidentiq.sqlite` to a timestamped backup outside Git using `sqlite3.Connection.backup`. Record the backup path and checksum in `docs/KIRO_BUILD_LOG.md`
    - Create the Git tag for the commit before the Phase 1 benchmarks (for example `pre-phase1-benchmarks`)
    - _Requirements: 3.4, 24.2_

  - [x] 2.2 Verify the four prior real runs and eight evaluations
    - Through the Backend read API, read `run_91facba9ace846cc`, `run_20c4dcca202346b1`, `run_075f00f749944826` and `run_b87a7666b55f48df`. Record status, model id, served models, agent version and step count for each
    - Read `eval_b52a6f535c8d4df1`, `eval_9b71e0d0efa64973`, `eval_19eee61b225e4c44`, `eval_b90fecb615914b6c`, `eval_b7ef4b6f82b044ff`, `eval_4cc339c0824d480b`, `eval_1c3c8de31cc04457` and `eval_5c4960599a0e4ad2`. Compare overall scores, failure codes and stored hashes with the Build_Log entry of 2026-11-28
    - Report any missing or differing row to the User and leave stored rows unchanged
    - _Requirements: 3.1, 3.2, 3.3_

  - [x] 2.3 Report the Controlled_Dev_Suite id hint to the User
    - Before any Phase 1 benchmark, tell the User that the incident ids `ctrl_insufficient` and `ctrl_healthy` name their expected outcomes and are visible through the MCP_Server and the read API
    - State the default (keep the ids and disclose the hint) and keep stored incident, run and evaluation rows unchanged
    - _Requirements: 10.21, 10.22_

  - [x] 2.4 Check the free-request capacity and compute the Request_Budget
    - Run `.venv/bin/python -m app.model_probe --capacity-only` in `backend/`. Record the `free_model_daily_requests` limit, used and remaining values in `docs/KIRO_BUILD_LOG.md`
    - Report credentials only as variable names and value lengths. Never print, log, commit or pass the key value, key label or key prefix
    - Compute and record the Request_Budget: probe and catalog requests, plus each benchmark's worst case (cases × `limits.max_steps` read from `versions.config_for(version)`), plus `reserve_requests()`. Keep `INCIDENTIQ_FREE_REQUEST_RESERVE` at 10 or more
    - Treat the earlier 50-requests-per-day limit as historical context only. If the remaining allowance is below the day's budget, compute a day-by-day schedule up to 4 December 2026 and report it to the User
    - _Requirements: 2.1, 2.2, 2.8, 2.9, 2.10, 2.13, 4.3, 26.1_

  - [x] 2.5 Run the catalog verification for the Primary_Model
    - Run `model_policy.verify_model` for `nvidia/nemotron-3.5-super-vl:free`. Confirm the model is listed, every model and endpoint price is 0, and `tools` is supported
    - Record the new `model_verifications` id and the endpoint snapshot names
    - If any check fails, stop Phase 1, report the failed checks and leave the configured model unchanged
    - _Requirements: 2.3, 2.4_

  - [x] 2.6 Run the full model probe once
    - Run `.venv/bin/python -m app.model_probe` once. Record the requested model, served model, finish reasons, token counts, cost, retries, latency, and the counter before and after
    - If the served model differs from the Primary_Model or the cost is above 0, stop Phase 1 and report the policy breach
    - Use only the Primary_Model for Phase 1
    - _Requirements: 2.5, 2.6, 2.7_

  - [x] 2.7 Implement the read-only Phase 1 report helper
    - Create `backend/app/improvement/phase1.py` with three functions:
      - `guard_verdict(baseline_bid, candidate_bid)`: loads both stored benchmarks and their comparison, then calls `versions.check_promotion` directly
      - `v2_better(summary)`: true only when the summary reports at least one improved case and zero regressed and zero incomparable cases
      - `build_report(...)`: assembles the Phase1_Report fields (benchmark, run and evaluation ids, per-case outcomes, Abstention_Case and Preserved_Case results, guard reasons, requests used, model id, snapshot names, Evaluator version, scoring config hash, and the known id-hint Indirect_Leak)
    - The module must not import or call `versions.activate` or `versions.rollback`, must write no rows and must not touch `backend/agent_config/`
    - Add a `python -m app.improvement.phase1 --baseline <bid> --candidate <bid>` entry point that prints the report as JSON
    - _Requirements: 5.7, 6.2, 6.3, 6.4, 6.5, 6.9, 6.10, 6.11, 10.22_

  - [ ]* 2.8 Write a property test for the capacity gate
    - **Property 1: Capacity gate boundary and request-estimate monotonicity**
    - In `backend/tests/test_improvement.py`, patch `provider.capacity` and drive `benchmark._check_capacity`. Assert that it starts if and only if `r ≥ estimate_requests(n, s) + k`, fails closed when capacity is unavailable, and that `estimate_requests` is non-decreasing in `n` and `s`. Use at least 100 examples
    - **Validates: Requirements 2.12, 4.2**

  - [ ]* 2.9 Write a property test for the stop-and-report gate
    - **Property 2: The stop-and-report gate takes no activation action before a User decision**
    - In `backend/tests/test_improvement.py`, spy on `versions.activate` and `versions.rollback`. Generate benchmark and comparison states (missing, failed, incomparable, improved, regressed) and run `phase1.guard_verdict` and `phase1.build_report` on each
    - Assert: neither spied function is called, no `agent_version_events` row is written, `active_version` is unchanged (v1 by default), and the `backend/agent_config/` listing and file hashes are unchanged
    - **Validates: Requirements 6.1, 6.4, 6.7, 6.9, 6.10, 6.11, 6.12**

  - [ ]* 2.10 Write a property test for the promotion-guard verdict
    - **Property 3: Promotion-guard verdict invariants**
    - In `backend/tests/test_improvement.py`, generate active/candidate versions, benchmark dicts, comparisons and reasons. Assert `["already_active"]` when candidate equals active; a non-empty reason list for stub model ids, regressed or incomparable cases, and forced or no-improvement conditions without a reason; and an empty list only for two completed, same-model, same-snapshot, same-case-set, consistently scored benchmarks with at least one improved case and no regressed case
    - **Validates: Requirements 5.7, 6.5**

  - [ ]* 2.11 Write a property test for the "v2 is better" wording predicate
    - **Property 4: "v2 is better" wording predicate**
    - In `backend/tests/test_improvement.py`, generate comparison summaries. Assert that `phase1.v2_better` is true if and only if improved ≥ 1, regressed = 0 and incomparable = 0
    - **Validates: Requirements 6.3**

- [x] 3. Run the Phase 1 paired controlled benchmark and inspect the results
  - [x] 3.1 Run the v1 controlled benchmark
    - Re-run `model_probe --capacity-only` and confirm that the remaining allowance is at least the v1 worst case plus `reserve_requests()`. If it is not, record the remaining and needed requests, report the earliest run time after 00:00 UTC, and wait for the User without retrying
    - `POST /api/benchmarks` with `{agent_version:"v1", suite:"controlled", split:"dev", model_id:"nvidia/nemotron-3.5-super-vl:free"}`. Do not change agent configs, the scoring config, controlled manifests or evidence files while it runs
    - Record the benchmark id, the per-case statuses, and the requests used (counter before and after). If the status is `failed`, record the abort reason and the per-case statuses, report to the User, and start no replacement
    - _Requirements: 2.11, 2.12, 4.1, 4.2, 4.3, 4.4, 4.6, 4.7, 4.9, 24.6_

  - [x] 3.2 Run the v2 controlled benchmark with identical conditions
    - Repeat the capacity re-check, then run the v2 benchmark with the same suite, split, model, four incidents, Evaluator version and scoring config hash
    - Compare the endpoint snapshot names with those of v1. If they differ, report the change and mark the pair not comparable
    - Record the benchmark id, the per-case statuses and the requests used. Handle a `failed` status as in 3.1
    - _Requirements: 2.11, 2.12, 4.1, 4.2, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9_

  - [x] 3.3 Compare every case
    - Fetch `GET /api/benchmarks/compare?baseline=<v1>&candidate=<v2>` and record each case as improved, regressed, unchanged or incomparable
    - For `ctrl_insufficient` and `ctrl_healthy`, record per version the answer status, whether a root cause was claimed, the root-cause accuracy and insufficient-evidence handling results, the critical failure codes and the overall score
    - For `sample_checkout` and `ctrl_misleading`, record whether v2 kept root-cause accuracy at pass. Flag any loss as a regression
    - Describe these as development-suite results: v2 was written after failures on these cases, so a gain here does not show generalization
    - _Requirements: 5.1, 5.2, 5.3, 5.6_

  - [x] 3.4 Inspect the trace of every benchmark run
    - Through `GET /api/investigations/{run_id}`, record per run: tool calls, tool errors, invented or invalid evidence ids requested, citation integrity result, timeouts, failure reason, served model, upstream provider, tokens in and out, duration and reported cost
    - Report any run with a cost above 0 or a served model other than the Primary_Model as a policy breach
    - _Requirements: 5.4, 5.5, 24.6_

  - [x] 3.5 Compute the guard verdict read-only
    - Run `python -m app.improvement.phase1 --baseline <v1_bid> --candidate <v2_bid>` and record the `check_promotion` reasons and the `v2_better` result
    - Do not call `/api/agent-versions/*/activate` or `/api/agent-versions/rollback`
    - _Requirements: 5.7, 6.3, 6.4_

  - [x] 3.6 Get the reliability-reviewer review
    - Invoke the read-only `reliability-reviewer` custom agent on the Phase 1 benchmarks, comparison, traces and guard verdict
    - Record the agent's configured tools, the tools it reported using, the task, and its verdict for the Phase1_Report
    - _Requirements: 19.4, 19.5_

  - [x] 3.7 Write the Phase 1 Build_Log entry
    - Append to `docs/KIRO_BUILD_LOG.md`: the exact benchmark ids, run ids, evaluation ids, per-case scores and failure codes, regressions, guard reasons, requests used, model id, snapshot names, Evaluator version, scoring config hash, commands run, the reviewer verdict and the known `ctrl_*` id-hint Indirect_Leak
    - Mark each result as real-model, Stub_Run or not run. Name every step that did not run and the reason
    - _Requirements: 7.1, 7.2, 7.3, 10.22_

- [x] 4. Phase 1 checkpoint: run the full suite and commit
  - Run backend `.venv/bin/python -m pytest -q`, plus frontend `npm run typecheck`, `npm test` and `npm run e2e`. Record the counts in `docs/KIRO_BUILD_LOG.md`
  - Fix any failure under Requirement 12 before committing. Commit the Build_Log entry and the Phase 1 code and test changes with a message naming Phase 1
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 7.4, 24.2, 24.7, 24.9, 24.10_

- [x] 5. MANDATORY STOP-AND-REPORT GATE: send the Phase1_Report and wait for the User
  - Send the Phase1_Report to the User. It contains the benchmark, run and evaluation ids, per-case outcomes, Abstention_Case and Preserved_Case results, guard reasons, requests used, model id, snapshot names, Evaluator version, scoring config hash and the reliability-reviewer verdict
  - State the outcome as measured, including no change and regressions. Describe v2 as better only when `v2_better` is true
  - If Phase 1 ended without a recorded comparison (capacity refusal, failed benchmark or a pair that is not comparable), list the steps that did not complete
  - Ask the User for the pending decision on the `ctrl_insufficient`/`ctrl_healthy` ids (default: keep the ids and disclose the hint)
  - Until the User gives an explicit decision, do none of the following:
    - activate v2 or call `/api/agent-versions/*/activate`
    - pass `force: true`, or supply a reason only to satisfy `no_improvement_needs_reason`
    - call `/api/agent-versions/rollback`
    - create or modify any `backend/agent_config/investigator.v*.json` or `investigator.v*.system.md` file
    - v1 stays active
  - If the User approves a promotion that the guard allows, activate only through the Activation_Endpoint and record the version event kind in the Build_Log. No later task may skip or replace this gate
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12, 10.21, 10.22, 12.5_

- [x] 6. Submission blocker: fix outcome leaks in MCP, the read API and proposals
  - [x] 6.1 Write failing-first tests for the known outcome-leak strings
    - In `backend/tests/test_evaluator.py`, assert that the `root_cause_accuracy` NA note (`backend/app/evaluation/metrics.py` near line 112) and the `insufficient_evidence_handling` FAIL message and `details.expected|claimed` (near line 239) contain no expected-outcome wording in investigator- or MCP-visible output
    - In the same file, assert that `strip_label_details` (`backend/app/evaluation/service.py`) emits no "expects none" message
    - In `backend/tests/test_mcp_server.py`, assert the same for `_strip_labels`. Also assert that for split `heldout` the `insufficient_evidence_handling` status and the `INSUFFICIENT_EVIDENCE` code are withheld
    - In `backend/tests/test_improvement.py`, assert that the `INSUFFICIENT_EVIDENCE.weakness` template in `proposals.TEMPLATES` does not name the expected outcome
    - Confirm that each new test fails on the current code before any fix
    - _Requirements: 10.4, 10.13, 10.29, 12.1_

  - [x] 6.2 Make the metric text outcome-neutral in `metrics.py`
    - Replace the outcome-naming text in metric `criteria`/`details` with fixed, outcome-neutral strings. Keep metric statuses, scores, weights and evidence refs unchanged, and keep label-derived values only in the ground-truth path
    - Leave `scoring.v1.json` unchanged. Run `scripts/hooks/check.sh evaluator` and confirm that metrics stay deterministic for identical inputs. Stored evaluations stay append-only and unmodified
    - _Requirements: 10.4, 10.13, 12.3, 12.4, 12.6_

  - [x] 6.3 Replace the "expects none" messages and withhold held-out outcome metrics
    - In `backend/app/evaluation/service.py` `strip_label_details` and `backend/mcp_server/server.py` `_strip_labels`, replace the message with fixed code-only text
    - For split `heldout`, withhold the `insufficient_evidence_handling` status and the `INSUFFICIENT_EVIDENCE` code, along with any other status or code that exists for only one expected outcome
    - Keep the MCP tool set read-only
    - _Requirements: 10.4, 10.13, 10.29, 18.4_

  - [x] 6.4 Reword the proposal template
    - In `backend/app/improvement/proposals.py`, reword `TEMPLATES["INSUFFICIENT_EVIDENCE"].weakness` so that it describes the failure code without naming the expected outcome
    - Keep `proposals.contains_label_text` passing and keep the template's link to the Stub_Derived_Proposal provenance intact
    - _Requirements: 10.6, 25.4_

  - [x] 6.5 Create a Real_Model_Proposal from a stored real-model evaluation
    - Create a proposal through the existing proposals endpoint from an evaluation of one of the real-model runs, such as an Abstention_Case. This makes no model request
    - Run the three Gate_Checks (`test_agent_config_and_prompt_contain_no_labels`, the `guard-label-leak` hook and `proposals.contains_label_text`) on it before using it anywhere
    - Record the proposal id, source run id, source evaluation id and model id in `docs/KIRO_BUILD_LOG.md`, kept separate from the Stub_Derived_Proposal `prop_4af6fa5772bd4e1b`
    - _Requirements: 10.6, 10.23, 10.26, 25.3, 25.4_

  - [x] 6.6 Write the required MCP indirect-leak tests
    - In `backend/tests/test_mcp_server.py`, add tests for every tool and every case:
      - no output contains "expects", "expected", "expects none" or "should find no root cause"
      - "healthy", "transient" and "insufficient" appear only inside verbatim evidence content or Investigator answer text
      - every error and failure message equals the fixed text for its code
      - counts and flags (other than metric values and scores) and list ordering are unchanged when Label_Fields are swapped
      - labeled and unlabeled cases return the same set of field names
      - held-out case ids, file names, titles and source metadata contain no expected-outcome word
    - Where the `mcp` package is absent, run the same assertions against `evaluation_service.get_evaluation(..., include_ground_truth=False)`, `strip_label_details` and the `proposals` output
    - _Requirements: 10.13, 10.14, 10.15, 10.16, 10.17, 10.18, 10.19, 10.20, 10.29_

  - [ ]* 6.7 Write a property test for MCP output
    - **Property 7: MCP output carries no indirect leak and is invariant under label replacement**
    - In `backend/tests/test_mcp_server.py`, use Hypothesis to generate Label_Fields and splits, call each tool, and assert phrase absence, fixed messages, invariance under label swap, and the held-out withholding of `insufficient_evidence_handling` and `INSUFFICIENT_EVIDENCE`. Use at least 100 examples. Skip when `mcp` is absent and run the equivalent assertions instead
    - **Validates: Requirements 10.13, 10.14, 10.15, 10.16, 10.17, 10.18, 10.19, 10.20, 10.29**

  - [x] 6.8 Write failing-first tests for read-time sanitization of historical evaluations
    - Stored evaluations are append-only, so rows written before the 6.2 metric-text change keep their outcome-naming text. Sanitization therefore happens on read. Never modify a stored row, and never write to `backend/data/`
    - Read the code that writes and serves evaluations (`backend/app/evaluation/metrics.py`, `backend/app/evaluation/service.py`, `backend/mcp_server/server.py`, `backend/app/improvement/proposals.py`) to derive the exact historical stored shape, as in `eval_7cec4e00a85a4092` and `eval_b52a6f535c8d4df1`: the `root_cause_accuracy` NA note, the `insufficient_evidence_handling` FAIL message with `details.expected` and `details.claimed`, and the "expects none" text. Insert a fixture row of that shape into a temporary database
    - Assert that no outcome-implying phrasing appears for the fixture row when it is served through (a) MCP `get_evaluation`, `list_regression_failures`, `compare_benchmarks` and `get_proposal`, (b) the read API evaluation endpoints when ground truth is not included, and (c) proposals built from the row. Where the `mcp` package is absent, run the same assertions on the functions MCP wraps
    - Assert that the critical failure codes, the score cap (for example the 40 cap where it applies) and the numeric scores stay visible, except for the held-out withholding of 6.3
    - Confirm that each new test fails on the current code before 6.9 starts
    - _Requirements: 10.4, 10.13, 10.14, 10.16, 10.29, 12.1, 12.6_

  - [x] 6.9 Implement read-time sanitization and verify it on the real database read-only
    - Add one shared sanitizing function in the evaluation service and use it from the MCP server, the read API evaluation endpoints (when ground truth is not included) and proposal construction. Keep stored rows, hashes and scores unchanged. Make the 6.8 tests pass
    - Run `scripts/hooks/check.sh evaluator` and confirm that metrics stay deterministic for identical inputs
    - Verify against the real database read-only (open `backend/data/incidentiq.sqlite` with a `mode=ro` URI, or use a copy made with the SQLite backup API): serve all 16 stored evaluations through every sanitized path and scan the output for "expects", "expected", "expects none", "should find no root cause" and for `healthy`, `transient` and `insufficient` outside verbatim evidence and Investigator answer text. Record the count of evaluations scanned and the matches (expected: none) in `docs/KIRO_BUILD_LOG.md`
    - In the same check, confirm that the critical failure codes, the score cap and the numeric scores remain visible, so the evaluation stays useful
    - _Requirements: 10.4, 10.13, 10.16, 12.2, 12.3, 12.6, 18.4_

- [x] 7. Submission blocker: verify public-demo read-only mode in the backend and the frontend
  - [x] 7.1 Write the backend non-GET route enumeration test
    - In `backend/tests/test_readonly.py`, enumerate every route in `app.routes` whose method is not GET, HEAD or OPTIONS. Assert HTTP 403 for each one while `INCIDENTIQ_PUBLIC_DEMO=on`
    - Assert that the monitoring scheduler stays off and that held-out Labels are withheld outside the evaluation report in this mode
    - _Requirements: 14.1, 14.3, 14.6_

  - [x] 7.2 Write the frontend proxy refusal test and search for `NEXT_PUBLIC_` variables
    - In `frontend/src/server/backend-proxy.test.ts`, assert that under public-demo mode `forward` refuses every `/api/*` method other than GET or HEAD before any backend fetch, and that the backend address comes only from `INCIDENTIQ_API_URL`
    - Search `frontend/` for `NEXT_PUBLIC_` and record that no such variable holds a backend address or secret
    - _Requirements: 14.2, 14.7_

  - [x] 7.3 Verify how saved runs display without model credentials
    - Add or extend a frontend test that renders saved incidents, evidence, investigations, evaluations, graphs and benchmarks with no model variables set
    - Assert that each saved real-model run shows its model id and wording that marks it as a saved run, not a live investigation
    - If the label is missing, write the failing test first, then add the label in the existing component
    - _Requirements: 14.4, 14.5, 12.1_

  - [x]* 7.4 Write a backend property test for public-demo route blocking
    - **Property 10: Every non-GET route is blocked in public-demo mode (backend)**
    - In `backend/tests/test_readonly.py`, use Hypothesis to sample registered non-GET routes, methods and path parameters, and assert HTTP 403 under `INCIDENTIQ_PUBLIC_DEMO=on`. Use at least 100 examples
    - **Validates: Requirements 14.1, 14.3**

  - [x]* 7.5 Write a frontend property test for public-demo method blocking
    - **Property 10: Every non-GET `/api/*` request is refused by the Frontend_Proxy**
    - In `frontend/src/server/backend-proxy.test.ts`, use fast-check to generate `/api/*` paths and methods other than GET/HEAD, and assert refusal with no upstream fetch. Use at least 100 runs
    - **Validates: Requirements 14.2**

- [ ] 8. Submission blocker: fix Docker secret access
  - [ ] 8.1 Create the pre-Phase-3 tag and get the User's choice of fix (the tag exists; the fix choice was never asked)
    - **DEFERRED by owner decision (2026-11-29):** the public demo needs no model credentials. Do not ask for the fix choice, change secret-file permissions or change container identity without further authorization. If Phase 3 later resumes, the tag in the first bullet below must exist before 13.1
    - Create the Git tag for the commit before container changes (for example `pre-phase3-containers`). Block every container change until the tag exists
    - Ask the User to choose between aligning the host secret file owner to uid 10001 (`chown 10001 backend/.env.compose`) and running the backend service with `user: "<hostuid>:<hostgid>"`. Do not change secret-file permissions without approval
    - _Requirements: 15.2, 24.2, 24.5, 24.8_

  - [x] 8.2 Test the unreadable-secret fallback
    - Stays active under the owner decision of 2026-11-29: it is a test only and changes no permission, secret file or container identity
    - In `backend/tests/test_env_config.py`, assert that `envfile.load_env_file` given an unreadable file logs only the file name and error type (no content) and that the Backend starts without a model
    - If the test fails on the current code, fix it under Requirement 12
    - _Requirements: 15.3, 12.1_

  - [ ] 8.3 Apply the approved Compose fix
    - **DEFERRED by owner decision (2026-11-29):** do not change `docker-compose.yml`, secret-file permissions or container identity without further authorization
    - Update `docker-compose.yml` according to the User's choice. Keep the host file not readable by group or other users, and keep the container non-root
    - Make the public-demo configuration start with an empty or absent secrets file and no model or connector credentials
    - Update `docs/DEPLOYMENT.md` to replace the recorded secret-access problem with the fix
    - _Requirements: 15.1, 15.2, 15.4_

  - [ ] 8.4 Verify the credentialed container reads its secret
    - **DEFERRED by owner decision (2026-11-29):** depends on 8.3. Leave the checkbox unchecked and do not report Requirements 15.1 and 15.2 as passed
    - Start the backend container with credentials and confirm that it runs as uid 10001 (non-root), reads the mounted secret, and reports the model as configured in `/health`
    - Record the commands and results in `docs/KIRO_BUILD_LOG.md`, reporting variable names only
    - _Requirements: 15.1, 15.2, 2.2_

- [x] 9. Submission blocker: correct the documents and scan for secrets
  - [x] 9.1 Correct `README.md`, `docs/ROADMAP.md` and `docs/DEMO_PLAN.md`
    - Replace the statements that no real-model investigation exists (`README.md` lines 7 and 59, `docs/ROADMAP.md` line 25, `docs/DEMO_PLAN.md` lines 3 and 17) with the fact that four real-model v1 investigations of the Controlled_Dev_Suite were run and evaluated on 2026-11-28
    - Keep real-model runs, Stub_Runs and benchmarks that have not run in separate, labeled statements. State the Phase 1 outcome exactly as the Phase1_Report records it, or state that it has not run
    - Describe `prop_4af6fa5772bd4e1b` as a Stub_Derived_Proposal from the deleted `/tmp/iq_m4demo` database, and v2 as written from it. Keep these statements separate from Real_Model_Proposal statements
    - Keep the recorded limits (live CloudWatch and OpenSearch unverified, no authentication, hosting not done). Keep all twelve modules and milestones M0 to M6 in `docs/ROADMAP.md`
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 25.1, 25.2, 25.4, 25.5_

  - [x] 9.2 Scan Git-tracked files for secrets
    - Scan the output of `git ls-files` for secret patterns (API-key formats, AWS keys, private keys, bearer tokens). Confirm that `backend/.env`, `.env.compose` files and SQLite databases are untracked, and that `.kiro/` is at the repository root and tracked
    - Record the result in `docs/KIRO_BUILD_LOG.md`, naming pattern categories only
    - _Requirements: 23.2, 23.3_

- [x] 10. Submission-blocker checkpoint: run the full suite and commit
  - Run backend `pytest`, plus frontend `npm run typecheck`, `npm test` and `npm run e2e`. Run `scripts/hooks/check.sh evaluator`. Record the counts in `docs/KIRO_BUILD_LOG.md`
  - Record the deferred Task 8 criteria in `docs/KIRO_BUILD_LOG.md` as "not verified, deferred by owner decision of 2026-11-29": Requirements 15.1 and 15.2 (credentialed container reads its secret, secret-file protections), and the Compose change of 8.3. State that 8.1, 8.3 and 8.4 are unchecked. Do not mark any of them passed. Requirement 15.3 is covered by 8.2 only
  - Fix any failure under Requirement 12, then commit with a message naming the submission-blocker milestone
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 12.2, 12.3, 24.2, 24.7, 24.9, 24.10_

- [ ] 11. Phase 2: held-out robustness (all done except 11.2 and the optional tests)
  - [x] 11.1 Define and fetch the Heldout_PetShop_Subset (done: 16 held-out PetShop cases, see the build log)
    - Choose an explicit list of upstream `test`-split issue paths, sized so that one v1 and one v2 benchmark fit one day's measured allowance plus the reserve. Otherwise schedule the two benchmarks on separate days and report the schedule
    - Fetch the issues with `scripts/datasets/fetch_petshop.py` at commit `2e96f937c4c044b8b4aad03217592cd52e66db5d`. Record the SHA-256 of every file in `docs/KIRO_BUILD_LOG.md`
    - _Requirements: 8.1, 8.2_

  - [ ] 11.2 Write the PetShop provenance and label-swap tests (open: `test_datasets.py` has import and provenance tests only, no label-swap test)
    - In `backend/tests/test_datasets.py`, add tests for every committed fixture under `backend/tests/fixtures/petshop/`:
      - the title and source metadata equal values computed only from `target.target` and the dataset identifiers
      - a rebuild with the `root_cause` and `metadata` objects replaced by different values leaves the title, source metadata and evidence identical
      - when the observed node equals the root-cause node, it is classified as Observed_Symptom_Data
      - the imported record count equals the non-empty `metrics.csv` cells plus one symptom record
    - Change `backend/app/datasets/petshop.py` only if a test fails, under Requirement 12. Never rewrite telemetry to pass a test
    - _Requirements: 8.3, 10.2, 10.7, 10.8, 10.9, 10.10, 12.1_

  - [x] 11.3 Write the title, id and injection leak tests (`test_boundaries.py`)
    - In `backend/tests/test_boundaries.py`, assert that no held-out manifest file name, incident id or title contains `insufficient`, `healthy`, `false alarm`, `transient`, `root cause` or text taken from a Label_Field. Text equal to Observed_Symptom_Data passes
    - Add a test that injects Label-derived text into a title, source metadata field or evidence record and asserts that the leak check reports a Label_Leak
    - _Requirements: 10.1, 10.3, 10.12_

  - [ ]* 11.4 Write a property test for PetShop label-swap invariance
    - **Property 5: Investigator-visible PetShop text is invariant under label replacement and names no expected outcome**
    - In `backend/tests/test_datasets.py`, use Hypothesis to generate `root_cause`/`metadata` objects, rebuild each fixture, and assert byte-identical title, source metadata and evidence, with no expected-outcome word unless it comes from the issue's own telemetry. Use at least 100 examples
    - **Validates: Requirements 10.1, 10.2, 10.3, 10.7, 10.8, 10.9, 10.10**

  - [ ]* 11.5 Write a property test for the leak detector
    - **Property 6: The leak detector flags injected label-derived text**
    - In `backend/tests/test_boundaries.py`, use Hypothesis to inject Label-derived strings and Observed_Symptom_Data strings into each field. Assert that the first are flagged and the second are not. Use at least 100 examples
    - **Validates: Requirements 10.12**

  - [x] 11.6 Write the Heldout_Controlled_Cases
    - First record written scenario descriptions (at least one insufficient-evidence scenario and one healthy or transient scenario) in `datasets/controlled/HELDOUT_SCENARIOS.md`. Use services, message wording and failure shapes that differ from `case_002`, `case_004` and `backend/agent_config/investigator.v2.system.md`
    - Then add `datasets/controlled/case_00N.jsonl` and `case_00N_manifest.json` files with `kind:"controlled-synthetic"`, `split:"heldout"` and `schema_version:2`. Use ids, titles and file names that contain no expected-outcome word
    - Run `scripts/hooks/check.sh manifests` and fix every INVALID line. Record whether `validate-benchmark-manifests` fired
    - Record in `docs/KIRO_BUILD_LOG.md` that the cases are synthetic, who wrote them, and that they were written after v2
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 10.1, 19.2_

  - [x] 11.7 Test split isolation for controlled benchmarks
    - In `backend/tests/test_improvement.py`, assert that `benchmark.create(suite="controlled", split="dev")` selects only the four Controlled_Dev_Suite cases after the held-out cases are added, and that `split="heldout"` selects only held-out cases
    - If either assertion fails, fix the case selection under Requirement 12
    - _Requirements: 9.5, 12.1_

  - [x] 11.8 Run the Gate_Checks on every artifact created in this spec
    - Run `test_agent_config_and_prompt_contain_no_labels`, the `guard-label-leak` hook and `proposals.contains_label_text` on every agent config and proposal created in this spec
    - If a check fails, record the failing check, the artifact and the affected run, benchmark and evaluation ids. Mark those results invalid in the Build_Log and in reports only (rows stay unchanged), exclude them from reports, promotion evidence and Submission_Materials, and fix the leak source before any held-out benchmark
    - _Requirements: 10.5, 10.6, 10.23, 10.24, 10.25, 10.26, 10.27, 10.28_

  - [x] 11.9 Import the Heldout_PetShop_Subset (done; the final catalog keeps 3 PetShop issues)
    - Import with `datasets/petshop.import_petshop` (upstream `test` maps to split `heldout`). Record the per-issue metric record counts against the non-empty `metrics.csv` cells
    - If a capacity refusal occurs while the import is incomplete, discard only that import's records and restart from the first issue on the next attempt. Ask the User before deleting any other row
    - _Requirements: 8.3, 8.6, 8.7_

  - [x] 11.10 Run the held-out controlled paired benchmark (run under 19.1 and the v4 work)
    - Re-check capacity before each benchmark, then run v1 and then v2 with `suite:"controlled", split:"heldout"` and the same model, Evaluator version and scoring config hash
    - If capacity is insufficient, record the skipped or blocked benchmark with the remaining allowance, the needed requests and the capacity reason
    - The stop-and-report gate of task 5 still applies: no promotion action follows from these results
    - _Requirements: 2.11, 2.12, 9.6, 9.7, 26.5_

  - [x] 11.11 Run the PetShop held-out paired benchmark (run under 19.1 and the v4 work)
    - Re-check capacity before each benchmark, then run v1 and v2 with `suite:"petshop", split:"heldout"` and the same model, Evaluator version and scoring config hash
    - If capacity is refused, record the refusal and wait for the User
    - Count the cases whose observed node equals the root-cause component
    - _Requirements: 2.11, 2.12, 8.4, 8.5, 10.11, 26.5_

  - [x] 11.12 Report each suite separately (in `docs/KIRO_BUILD_LOG.md`)
    - In `docs/KIRO_BUILD_LOG.md`, write separate tables for controlled dev, controlled held-out and PetShop held-out. Each table names its match policy (`keywords` or `component_only`), its label source and its case count
    - Report root-cause accuracy separately from the overall process score. Give the full metric set and a small-sample caveat for suites with fewer than 10 cases
    - Record benchmarks that did not run, with the capacity reason
    - _Requirements: 10.11, 11.1, 11.2, 11.3, 11.4, 26.5_

- [ ] 12. Phase 2 checkpoint: run the full suite and commit
  - Run backend `pytest`, plus frontend `npm run typecheck`, `npm test` and `npm run e2e`. Run `scripts/hooks/check.sh manifests` and `scripts/hooks/check.sh evaluator`. Record the counts in `docs/KIRO_BUILD_LOG.md`
  - Fix any failure under Requirement 12, then commit with a message naming Phase 2
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 24.2, 24.7, 24.9, 24.10_

- [ ] 13. Phase 3: demo snapshot, containers and HTTPS instructions
  - [x] 13.1 Confirm the pre-Phase-3 tag exists (`pre-phase3-containers`)
    - Check that the tag created in 8.1 exists with `git tag --list`. If it is missing, block every container change until it is created
    - _Requirements: 24.2, 24.8_

  - [x] 13.2 Implement the Snapshot_Builder
    - Create `scripts/demo/build_snapshot.py`. It copies the source database with `sqlite3.Connection.backup`, leaving the source unchanged, then removes the following from the copy:
      - incidents with provenance `user-upload`, `live-cloudwatch` or `live-opensearch`, and their evidence, runs, evaluations and notifications
      - every row of `sources` and `source_syncs`, and every stored credential or connector configuration
    - Keep the selected real-model runs, steps, citations, evaluations, model metadata and hashes byte-identical to the source rows
    - Scan the result for secret patterns and exit non-zero, naming only the pattern category, if any match is found
    - Write a JSON manifest with the included incident, run, evaluation and benchmark ids and the source and snapshot checksums. The output must be deterministic for the same source
    - Add the snapshot output path to `.gitignore`
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.8, 13.9_

  - [x] 13.3 Write the Snapshot_Builder tests (file is `backend/tests/test_snapshot_builder.py`)
    - In a new `backend/tests/test_demo_snapshot.py`, build a source database with mixed provenance, `sources` rows and a planted secret. Assert the exclusions, the failure on the secret, the manifest contents, and that the source is unchanged
    - Assert that re-evaluating an included run on the snapshot yields identical metrics, score and hashes
    - _Requirements: 13.1, 13.3, 13.4, 13.5, 13.6, 13.7_

  - [ ]* 13.4 Write a property test for snapshot determinism and byte-identity
    - **Property 8: Snapshot determinism and included-row byte-identity**
    - In `backend/tests/test_demo_snapshot.py`, use Hypothesis to generate source databases, build twice, and assert identical row content and byte-identical included rows and hashes. Use at least 100 examples
    - **Validates: Requirements 13.2, 13.8**

  - [ ]* 13.5 Write a property test for snapshot exclusion and secret-freedom
    - **Property 9: Snapshot exclusion and secret-freedom**
    - In `backend/tests/test_demo_snapshot.py`, use Hypothesis to generate provenance mixes and secret-bearing content. Assert that excluded incidents and their dependents, `sources`/`source_syncs` rows and credentials are absent, and that the builder fails on any secret match. Use at least 100 examples
    - **Validates: Requirements 13.3, 13.4, 13.5**

  - [ ] 13.6 Build the Demo_Snapshot from the real database
    - Run the builder against `backend/data/incidentiq.sqlite` and keep the output outside Git
    - Start the Backend on the snapshot and confirm the same overall scores, failure codes and hashes for every included evaluation
    - Record the manifest checksums in `docs/KIRO_BUILD_LOG.md`
    - _Requirements: 13.6, 13.7, 13.9_

  - [ ] 13.7 Pin the base images and re-run the dependency audits
    - Pin the base images in `backend/Dockerfile` and `frontend/Dockerfile` by digest
    - Run `npm audit --omit=dev` and `pip-audit -r backend/requirements.txt` and record the results in `docs/KIRO_BUILD_LOG.md`
    - _Requirements: 16.4_

  - [-] 13.8 Verify the public-demo Compose stack
    - With `INCIDENTIQ_PUBLIC_DEMO=on`, the snapshot mounted and an empty or absent secrets file, run `docker compose config`, build and start
    - Confirm that both containers run, that `/health` returns `read_only:true`, and that the incident list loads through the frontend on `127.0.0.1`. Confirm that saved runs show their model ids with no model variables set
    - Confirm that the container environments and the mounted secrets file hold no model or connector credential, reporting variable names only
    - Restart the stack and confirm the same incidents, runs, evaluations and scores
    - Record the commands and results in `docs/DEPLOYMENT.md` and `docs/KIRO_BUILD_LOG.md`
    - _Requirements: 14.4, 14.5, 14.6, 15.4, 15.5, 15.6, 16.1, 16.2, 16.3_

  - [x] 13.9 Write the HTTPS deployment instructions (in `docs/DEPLOYMENT.md`; nothing here proves a deployment)
    - Document in `docs/DEPLOYMENT.md` how to serve the stack behind HTTPS with public-demo mode on: TLS, HSTS, GET/HEAD-only `/api/*`, a 1 MiB body limit and per-IP rate limiting
    - Describe the deployment as prepared and not deployed. Ask the User before any public deployment, cloud resource, domain, paid service or DNS change
    - Only if the User approves and a deployment is made, verify the public URL with the read-only checks of Requirement 14 and record the results
    - _Requirements: 17.1, 17.2, 17.3, 17.4_

- [ ] 14. Phase 3 checkpoint: run the full suite and commit
  - Run backend `pytest`, plus frontend `npm run typecheck`, `npm test` and `npm run e2e`. Record the counts in `docs/KIRO_BUILD_LOG.md`
  - Fix any failure under Requirement 12, then commit with a message naming Phase 3. Confirm that the Demo_Snapshot is not staged
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 13.9, 24.2, 24.7, 24.9, 24.10_

- [ ] 15. Phase 4: Kiro proof and submission materials
  - [ ] 15.1 Register the MCP server and invoke its tools from Kiro
    - Ask the User to create `.kiro/settings/mcp.json` from `backend/mcp_server/kiro-mcp.json`, or to approve the write, because agent writes to `.kiro/settings/` are denied
    - Invoke `list_incidents`, `get_investigation`, `get_evaluation` and `compare_benchmarks` from Kiro against stored real-model records. Record the tool names, arguments and a result summary in `docs/KIRO_BUILD_LOG.md`
    - If the server does not connect, record the error and describe MCP as tested over stdio but not connected in Kiro. Confirm that the tool set is read-only
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 24.5_

  - [x] 15.2 Record the hook observations (in `docs/KIRO_USAGE.md`; two hooks observed once, one not observed, one in part)
    - For each of the four hooks in `.kiro/hooks/` (`validate-benchmark-manifests`, `checks-after-spec-task`, `evaluator-change-check`, `guard-label-leak`), record in `docs/KIRO_BUILD_LOG.md` whether it was observed firing in this spec, with the triggering action and the result. State explicitly which hooks were not observed
    - _Requirements: 19.1, 19.2, 19.3, 19.6_

  - [x] 15.3 Record the custom-agent observations (in `docs/KIRO_USAGE.md`)
    - For each custom agent invoked in this spec (at least `reliability-reviewer`), record the configured tools, the tools it reported using, the task and the outcome. State which agents were not observed working
    - _Requirements: 19.5, 19.6_

  - [x] 15.4 Write the Kiro-usage summary (`docs/KIRO_USAGE.md`)
    - Create `docs/KIRO_USAGE.md` listing the specs, steering files, hooks, custom agents and MCP tools, with links to their files and to the Build_Log entries that show their use
    - State which parts other tools wrote (the ChatGPT-authored scaffold and the independent Audit_Report)
    - Separate features observed working in Kiro from features tested only outside Kiro. List partially observed features under both categories with a scope note
    - _Requirements: 20.1, 20.2, 20.3, 20.4_

  - [x] 15.5 Write the Demo_Script
    - Owner decision of 2026-11-29: execute this task right after Task 10, ahead of Tasks 11 and 12. Draft it now with placeholders only for results that are not yet available (the v3 benchmarks of Tasks 18 and 19). Finalize it after the v3 report. Never fabricate a result, run id or benchmark id
    - Rewrite `docs/DEMO_PLAN.md` as a timed script of at most 2:50 covering detection, an evidence-grounded investigation, independent evaluation, a Kiro improvement task and a version comparison
    - Use the saved real-model runs and name their model and run ids. Take the improvement task from the Real_Model_Proposal of 6.5 and state that v2 was written from the Stub_Derived_Proposal
    - Show the Phase 1 comparison only if both benchmarks completed. Otherwise show only the guard refusing a Stub_Run comparison, with `protocol-stub` visible and narration identifying it as a test double
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5, 22.6, 25.1, 25.2_

  - [x] 15.6 Prepare the GitHub and hackathon submission materials
    - Owner decision of 2026-11-29: execute this task right after Task 10 together with 15.5, ahead of Tasks 11 and 12. Use placeholders only for results not yet available (v3 results). Finalize after the v3 report. Never fabricate a result. Link `docs/KIRO_USAGE.md` only once 15.4 has created it, otherwise leave a marked placeholder
    - Update the `README.md` setup instructions. Confirm `LICENSE`, and confirm that `THIRD_PARTY_NOTICES.md` includes PetShop CC-BY-4.0 and Loghub attribution
    - Write the Devpost text, the Kiro-usage explanation linking `docs/KIRO_USAGE.md`, and the Frankenstein category rationale in `docs/SUBMISSION.md`
    - Keep Stub_Derived_Proposal and Real_Model_Proposal statements separate and labeled. Ask the User before pushing to a remote, making the repository public or submitting any form
    - _Requirements: 23.1, 23.2, 23.4, 25.1, 25.2, 25.4, 25.5_

  - [ ] 15.7 Reconcile the Build_Log with the submission materials and record deferrals
    - Compare the hook and agent observation claims in `docs/KIRO_BUILD_LOG.md`, `docs/KIRO_USAGE.md`, `docs/SUBMISSION.md` and `README.md`. Treat any disagreement as a failure and fix both sides before continuing
    - Confirm that every reported result matches the Phase1_Report. Record as deferred, and report to the User, every task or benchmark that cannot finish before 4 December 2026, with its reason
    - _Requirements: 19.7, 21.3, 26.4, 26.5_

- [ ] 16. Final checkpoint: run the full suite, commit and prepare for submission
  - Run backend `pytest`, plus frontend `npm run typecheck`, `npm test` and `npm run e2e`. Re-run the secret scan of 9.2 on the final tracked files. Record the counts and results in `docs/KIRO_BUILD_LOG.md`
  - Fix any failure under Requirement 12, then commit with a message naming Phase 4. Ask the User before any push or form submission
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 23.3, 23.4, 24.2, 24.7, 24.9, 24.10_


- [x] 17. Workstream B: repair the investigation runtime (failing-first, scripted provider only, no model requests)
  - [x] 17.1 Handle several tool calls in one model turn
    - In `backend/tests/test_runner.py`, add a failing-first test with the scripted provider test double (no network). The scripted model returns two or more tool calls in one assistant message although `parallel_tool_calls` is false. Reproduce that `backend/app/investigator/runner.py` (near line 121) executes only the first call and records `ignored_parallel_tool_calls`, leaving the other tool_call ids without a matching tool message
    - Evaluate and record in `docs/KIRO_BUILD_LOG.md` two options: (a) execute all calls up to a small per-turn cap, answer every tool_call id, and count each call against `max_tool_calls`; (b) execute only the first call and return an explicit tool result for each ignored call id saying it was not executed, so the transcript stays valid for the chat API. Pick the minimal safe behaviour and state why
    - Preserve the tool allowlist, valid tool-call ids, evidence provenance (citations only to retrieved evidence), step limits, `max_tool_calls`, deadline enforcement and the zero-cost model policy. Add assertions for each of these
    - _Requirements: 12.1, 12.2, 24.6, 24.7_

  - [x] 17.2 Handle `finish_reason: length` with a bounded repair turn
    - Reproduce with the scripted provider: (1) empty content with `finish_reason: length`, (2) truncated JSON with `finish_reason: length`. Today both are handled as generic invalid JSON
    - Treat a length finish distinctly from generic invalid JSON. Add a repair path of at most one repair turn that stays inside `max_steps` and the total deadline. The repair message tells the model to answer concisely in compact JSON. No loop is possible beyond that one turn. Read the repair limit from the config field added in 17.4 (`repair_turns`), with a default that leaves v1 and v2 behaviour unchanged
    - Add a test that a second length finish ends the run with a recorded failure reason instead of a further repair
    - _Requirements: 12.1, 12.2, 24.6, 24.7_

  - [x] 17.3 Reserve final-answer steps so the tool loop cannot consume every step
    - Reproduce with a scripted provider that always calls tools: the run uses every step and never gets a chance to give a final structured answer
    - Add a config-driven `final_answer_reserve_steps` (field added in 17.4). When only the reserve remains, withhold tools (`tool_choice: none`, or no tools in the request) and tell the model to give its final answer now
    - Decide whether the reserve default is 0 for v1 and v2 (their behaviour stays as it was) or whether the fix is deliberately applied to all versions. Record the choice and its consequence for benchmark comparability in `docs/KIRO_BUILD_LOG.md`. If applied to all versions, v1 must be re-benchmarked on the same runtime for any comparison
    - Add tests for the reserve at 0 (unchanged behaviour) and at N, and for deadline and `max_tool_calls` enforcement while the reserve is active
    - _Requirements: 12.1, 12.2, 24.6, 24.7_

  - [x] 17.4 Extend the config loader with optional fields and keep the v1 and v2 hashes unchanged
    - Execute this sub-task first within Task 17, because 17.2 and 17.3 read its fields
    - Confirm that `load_config` and `backend/app/improvement/versions.py` accept the new optional fields `final_answer_reserve_steps` and `repair_turns`, and reasoning controls only if the endpoint supports them (see 17.5). Add validation (types, non-negative integers, bounds against `max_steps`) and safe defaults that keep v1 and v2 behaviour unchanged
    - Add a test asserting that the computed config hashes of v1 and v2 equal the recorded values (v1 `46ccadde…9526`, v2 `0a53c2ea…6bfe99`; take the full values from the Phase 1 Build_Log entry) and that `investigator.v1.*` and `investigator.v2.*` are not edited
    - _Requirements: 12.1, 12.2, 12.5, 24.7_

  - [x] 17.5 Verify the endpoint output-token constraint and decide the v3 `max_output_tokens`
    - Read the catalog and endpoint metadata stored for the Primary_Model (the snapshot records `max_completion_tokens` 131072). Look read-only at how OpenRouter counts reasoning tokens for this model (web research is allowed). Record the source links and the finding in `docs/KIRO_BUILD_LOG.md`
    - Decide the v3 `max_output_tokens` from these facts and record the decision. Record whether the endpoint supports any reasoning control before 17.4 or v3 uses one
    - Make no model requests
    - _Requirements: 2.3, 12.5, 24.6_

  - [x] 17.6 Runtime-fix checkpoint: run the full suite and commit
    - Run backend `.venv/bin/python -m pytest -q`, plus frontend `npm run typecheck`, `npm test` and `npm run e2e`. Run `scripts/hooks/check.sh evaluator`. Record the counts in `docs/KIRO_BUILD_LOG.md`
    - Record explicitly that the Phase 1 v1 and v2 results were produced on the pre-fix runtime and are not comparable with any post-fix run
    - Fix any failure under Requirement 12, then commit with a message naming the runtime repair
    - Ensure all tests pass, ask the user if questions arise.
    - _Requirements: 12.2, 12.3, 24.2, 24.7, 24.9, 24.10_

- [x] 18. Workstream C: develop and benchmark the v3 candidate (owner authorized development only, never activation)
  - [x] 18.1 Create the v3 agent config pair
    - Create only `backend/agent_config/investigator.v3.json` and `backend/agent_config/investigator.v3.system.md`. Never edit any `investigator.v1.*` or `investigator.v2.*` file
    - v3 contains no rule tailored to the existing controlled case labels, copies no wording from case manifest `notes`, and does not inherit v2 rules 8 to 10. It states a general investigative method, uses the `max_output_tokens` decided in 17.5, asks for concise valid JSON, and uses the bounded repair and final-answer reserve fields from 17.4
    - Read the answer schema before writing the prompt. Allowed statuses are `diagnosed` and `insufficient_evidence`. Decide and record how a healthy or transient case is expressed in that schema. v3 must allow a genuine `insufficient_evidence` or healthy conclusion when the evidence warrants it. Change the schema only if a test proves it necessary, and record the change
    - Do not describe v3 as derived from the Stub_Derived_Proposal
    - _Requirements: 10.6, 12.5, 25.2, 25.4_

  - [x] 18.2 Run the label-isolation gates on v3 before any use
    - Run `test_agent_config_and_prompt_contain_no_labels`, the `guard-label-leak` hook (`scripts/hooks`) and `proposals.contains_label_text` on v3
    - Add a test that no phrase of 6 or more consecutive words (n-gram overlap) from any controlled or PetShop manifest `notes` or label field appears in the v3 prompt or config, and that no v3 file describes v3 as derived from a stub proposal
    - Record the results in `docs/KIRO_BUILD_LOG.md`. If any gate fails, fix the leak source, and treat any v3 result produced before the fix as invalid
    - _Requirements: 10.6, 10.23, 10.24, 10.25, 10.26, 10.27, 10.28_

  - [x] 18.3 Run one controlled smoke investigation with v3
    - Real-model task. Use only `nvidia/nemotron-3.5-super-vl:free`, stay within the measured free allowance, never print, log, commit or pass the key value, label or prefix, and make no activation call. Pass `agent_version` explicitly; do not activate v3
    - Choose one controlled dev case before running and record the choice and the reason in `docs/KIRO_BUILD_LOG.md`
    - First run `.venv/bin/python -m app.model_probe --capacity-only`, keep the reserve at 10 or more, confirm the remaining allowance covers the case's v3 worst case (`max_steps`) plus the reserve, and confirm the catalog verification is fresh (run `model_policy.verify_model` again if it is not). Confirm zero cost and the served model after the run
    - The local backend runs bound to `127.0.0.1` with the monitoring scheduler off and public-demo mode off. Ask the User to start it manually if a long-running process is needed
    - If the smoke fails for a reason in runtime code, report the failure instead of changing the v3 prompt to reach the case's expected answer
    - _Requirements: 2.1, 2.2, 2.3, 2.6, 2.7, 2.11, 2.12, 6.4, 24.4, 24.6_

  - [x] 18.4 Run two paired controlled benchmark pairs (v1 then v3, twice)
    - Real-model task. Run only if 18.3 succeeded. Use only `nvidia/nemotron-3.5-super-vl:free`, stay within the measured free allowance, never print the key, and make no activation, rollback or forced-activation call
    - For each pair, run v1 and then v3 with `suite:"controlled"`, `split:"dev"`, the same updated runtime, model, endpoint snapshot, scorer and case set. Run `.venv/bin/python -m app.model_probe --capacity-only` before EACH of the four benchmarks. Require remaining allowance of at least the worst case plus the reserve of 10 (v1: cases × v1 `max_steps`; v3: cases × v3 `max_steps`). Record the remaining and needed requests each time. If capacity is short, record it, report the earliest run time after 00:00 UTC and wait. No retries beyond this plan
    - Record per pair: benchmark ids, per-case run and evaluation ids, per-case root-cause accuracy, successful abstentions (`insufficient_evidence_handling` or healthy handling pass), unanswered runs with reasons, trace errors (tool errors, invented ids, citation integrity), request consumption, zero cost and served-model verification, and the variability between the two pairs
    - Compute each pair's guard verdict with the read-only helpers of `backend/app/improvement/phase1.py`. Extend them minimally if needed and keep them read-only: they never call `activate` or `rollback`
    - Describe the results as small-sample, development-suite results
    - _Requirements: 2.11, 2.12, 4.1, 4.2, 4.3, 4.4, 4.5, 4.7, 4.8, 4.9, 5.4, 5.5, 5.6, 5.7, 6.4, 11.3, 24.6_

  - [x] 18.5 Review the v3 evidence with the reliability-reviewer
    - Invoke the read-only `reliability-reviewer` agent on the v3 config, gate results, benchmarks, comparisons, traces and guard verdicts. It makes no edits
    - Record the exact tools it used, its verdict and its findings in `docs/KIRO_BUILD_LOG.md`
    - _Requirements: 19.4, 19.5_

- [x] 19. Held-out stage and final stop-and-report for v3
  - [x] 19.1 Run the held-out paired benchmark (conditional) (done; v1, v3 and v4 on the held-out suites, see the build log)
    - Run only if the 18.4 results justify it and the remaining allowance is at least the worst case plus the reserve. Otherwise record in `docs/KIRO_BUILD_LOG.md` that it was skipped, and whether the reason was capacity or that 18.4 did not justify it
    - Reuse Tasks 11.1 to 11.9 as needed for unseen held-out cases (new insufficient-evidence and healthy or transient scenarios with outcome-neutral ids, split `heldout`, labels isolated, MCP never revealing outcomes). Sub-tasks executed under this task count as executed for the later graph entry
    - Do not tune the v3 prompt after seeing held-out outcomes. If a gate failure or a fix is needed, record it and mark the held-out result invalid for v3
    - Real-model task. Use only `nvidia/nemotron-3.5-super-vl:free`, stay within the measured free allowance, never print the key, and make no activation call. Check capacity before each benchmark
    - Run the paired v1 and v3 held-out benchmark. Report controlled and PetShop results separately, with the match policy, label source and case count of each
    - _Requirements: 2.11, 2.12, 8.4, 9.6, 9.7, 10.5, 10.11, 11.1, 11.2, 11.3, 26.5_

  - [x] 19.2 Final stop-and-report for v3 and wait for the owner (replaced: the owner moved on to v4 and the one-run loop, where activation always needs a person's approval)
    - Compute a NEW read-only promotion-guard verdict for v1 versus v3 for each controlled pair, and for the held-out pair if it ran, with `phase1.guard_verdict(baseline=<v1 benchmark>, candidate=<v3 benchmark>)`
    - Report the benchmark, run and evaluation ids, per-case results, variability between pairs, the guard reasons, the reliability-reviewer findings and the caveats (small sample, development suite, post-fix runtime versus the pre-fix Phase 1 results). Describe v3 as better only when `phase1.v2_better` logic reports it
    - STOP. Make no activation, rollback or forced activation of any version (v1, v2 or v3) and create or edit no versioned config file without a new explicit owner decision made after this verdict. v1 stays active. Tasks 11 to 14, 15.1 to 15.4, 15.7 and 16 follow only after the owner's next decision
    - Ensure all tests pass, ask the user if questions arise.
    - _Requirements: 5.7, 6.1, 6.3, 6.4, 6.5, 6.7, 6.9, 6.10, 6.11, 6.12_

- [x] 20. Incident X-Ray V1: evidence-first investigation workspace (owner priority 2026-11-29; existing data only, no new modules). Replaced in the final build: the X-Ray screen was removed and `/xray/:id` redirects to the incident page. The paginated evidence read (20.2) remains.
  - [x] 20.1 Record provenance and baseline (no code)
    - Append an entry to `docs/KIRO_BUILD_LOG.md` stating that `backend/data/incidentiq.sqlite` changed outside the agent's tasks: hash `e7cd8b4f…6da61` became `24ec7668…caaa`, and the new row is `eval_b9012ef68a694171`, which evaluates `run_3af348dbfb3743e5` and was created at `2026-11-29T16:23:10Z`. State that the cause is UNCONFIRMED, that the row is retained, that the database was neither restored nor deleted, and record the new baseline hash (full value)
    - Verify read-only (open with the `mode=ro&immutable=1` URI, never write) that only that `evaluations` row was added relative to the `e7cd8b4f…` state. Use the pre-6.5 backup and the 6.5 proposal rows to reason about the expected state, and compare the row count of every table. Record the per-table counts
    - Verify that no model request was made for that evaluation: check that the evaluation is a deterministic evaluator row, that no new `runs` or step rows exist, and that the request counter (`model_probe --capacity-only`, read-only) did not change because of it
    - Report the result without drawing conclusions about the cause
    - _Requirements: 12.6, 24.2, 24.6_

  - [x] 20.2 Add a bounded, paginated evidence read (the only backend change)
    - Justification to record in the Build_Log: `GET /api/incidents/{id}/evidence` returns at most 200 rows ordered by `source_line` with no total, so dense incidents are silently truncated and the rows are not time-ordered
    - Write the failing-first tests in `backend/tests` first. They assert: defaults unchanged (200 rows, `source_line` order, existing `items` key); pagination covers all rows exactly once with no duplicates; time order is deterministic including ties and untimed rows; bounds are validated (HTTP 422 for `limit` outside 1..500, negative `offset`, unknown `order`); a GET still works with `INCIDENTIQ_PUBLIC_DEMO=on`; no ground-truth or Label_Field appears in the payload; the endpoint writes nothing
    - In `backend/app/store.py` `list_evidence` and `backend/app/main.py`, add optional query params `limit` (1..500, default 200), `offset` (>=0, default 0) and `order` (`time` or `line`, default `line`). `order=time` sorts timed rows by `ts_utc`, then `source_file`, `source_line`, `id`, with untimed rows last
    - Keep the `items` key and add `total`, `limit`, `offset` and `truncated`. The existing tests must pass unchanged
    - _Requirements: 10.4, 12.1, 12.2, 14.1, 14.3_

  - [x] 20.3 Build the pure X-Ray model with unit tests
    - Create `frontend/src/components/xray/xrayModel.ts` and `xrayModel.test.ts`. No network calls and no new dependency
    - Implement: evidence-to-event mapping (service lane, parsed time from `ts_utc` else `timestamp`, severity from `level` including an `unknown` severity, kind, and a separate untimed bucket that is not drawn on the canvas); deterministic ordering; time scale; filtering by time range, service, severity and evidence kind; clustering of dense events per lane in which every member id stays reachable (no information is hidden)
    - Implement citation linking from a saved run answer (`root_cause_evidence_ids`, claims, hypotheses). Ids in `citation_errors` are `invalid`. Ids not present in the loaded evidence are `missing`. An absent diagnosis or an `insufficient_evidence` answer is represented explicitly
    - Add a guard test that the model never derives a causal or propagation edge from timing
    - Tests cover empty data, missing timestamps, a one-event incident, duplicate timestamps and a 500-event density
    - _Requirements: 10.4, 12.1, 24.7_

  - [x] 20.4 Build the canvas, inspector and filters
    - Create the components in `frontend/src/components/xray/`: `XRayCanvas.tsx` (SVG lanes by a real time axis), `EventInspector.tsx`, `FilterBar.tsx` and `XRayScreen.tsx`. Use Tailwind and the existing styles, and `lucide-react` icons only
    - Markers are severity-aware and use BOTH colour and shape plus a text label. Cluster markers show a count and open a member list. Click, Enter and Space select an event. Navigation uses a roving tabindex (arrow keys move between events and lanes, Escape clears the selection). Focus is visible and ARIA roles and labels are set
    - Layout is desktop-first with a responsive stacked fallback. Empty, loading and error states are implemented
    - The inspector shows the exact stored message, the raw and UTC timestamps, service, source alias, source `file:line`, kind, attributes as pretty JSON (an empty `{}` is handled), the evidence id (copyable) and the validity of any citation
    - Write component tests with Vitest and Testing Library
    - _Requirements: 12.1, 14.4, 24.7_

  - [x] 20.5 Add the route, navigation and graph linking
    - Create the route `frontend/src/app/xray/[incidentId]/page.tsx`. Extend `frontend/src/lib/nav.ts` (`Route` union, `parsePath`, `hrefFor`) and its tests
    - Add an "X-Ray" link in `IncidentExplorer` next to Detection and Investigate, and in the graph screen
    - Implement bidirectional selection: X-Ray to graph (link to `/graph/{id}?evidence=<evidence id>`, which the existing `GraphScreen` must honour by selecting that evidence node, with minimal added support) and graph to X-Ray (link with `?evidence=<id>`, which X-Ray honours on load). Add links from the existing `EvidenceChip`, investigation and evaluation screens to select the same event where this is cheap
    - Preserve all existing navigation and screens, and keep their tests passing
    - _Requirements: 12.1, 14.4, 24.7_

  - [x] 20.6 Add the Investigation Lens (saved data only)
    - For an incident with saved runs, read `GET /api/incidents/{id}/investigations` and `GET /api/investigations/{run_id}`. Default to the latest run and add a run selector when several exist
    - Show the model's root cause, or an explicit state: "no diagnosis", "insufficient evidence" or "run failed (reason)". Show saved-run provenance: run id, model id, agent version, config hash and the wording "saved run, not live"
    - Highlight cited evidence ids on the canvas (ring and legend). Clicking a cited id chip selects the same event on the canvas
    - Show hypotheses with supporting and contradicting evidence ids ONLY where they are stored. Show invalid citations, missing evidence and unsuccessful runs clearly
    - Never draw a causal arrow from temporal proximity. If the existing graph supplies observed dependency edges, show them styled differently from inferred or hypothesised edges, with the labels of the existing epistemic classes. Otherwise omit edges
    - Make no model call and no network call beyond the saved-data GETs. Write component tests
    - _Requirements: 12.1, 14.4, 14.5, 24.6_

  - [x] 20.7 Add the Trust Lens (existing results only)
    - Show the latest evaluation's verification status (verified, unverified, partially_verified, failed or withheld), the score, the score-cap note, the failure codes, and flagged evidence refs where metrics or failures carry real `refs.evidence_ids`
    - Read only the SANITIZED list endpoint `GET /api/investigations/{run_id}/evaluations`. Do not read `GET /api/evaluations/{id}`, which returns ground truth for dev cases by design
    - Never display ground truth, expected outcomes or label text. Held-out data shows "withheld". State that model confidence is self-reported and is not verification. Show no invented coverage or hypothesis-quality metrics. Link to the existing Evaluation Lab screen for details
    - Write component tests, including a test that no label or expected-outcome wording is rendered for a dev case and a held-out case
    - _Requirements: 10.4, 10.13, 12.1, 14.4_

  - [x] 20.8 Complete the tests and the end-to-end test
    - Confirm the unit and component tests of 20.3 to 20.7 are complete. Add a public-demo test that the X-Ray page issues only GET requests and renders with no model key set
    - Add a Playwright test in `frontend/e2e`, following the existing e2e conventions with a stub backend and its own database (never the real database). It covers: open an incident, open X-Ray, select an event, the inspector shows the original stored evidence, cited evidence is highlighted for a saved run, clicking a cited id selects the same event, and Escape or back returns to the canvas. Add a keyboard-only selection path
    - Run frontend `npm run typecheck`, `npm test` and `npm run e2e`, backend `.venv/bin/python -m pytest -q` and `scripts/hooks/check.sh all`
    - Hash `backend/data/incidentiq.sqlite` before and after the runs and expect `24ec7668…caaa` unchanged
    - _Requirements: 12.2, 14.1, 14.2, 14.4, 24.7, 24.9_

  - [x] 20.9 Checkpoint: write the build log entry, commit and tag `xray-v1`
    - Append to `docs/KIRO_BUILD_LOG.md`: what was built, which existing APIs and components were reused, the one backend change, the test counts, and screenshots if a headless browser is available. Record the known limitations: the stored controlled incidents have only 6 to 7 evidence events each with empty attributes, and no PetShop or Loghub import into the real database was performed
    - No deployment and no push. Commit with explicit paths (never `git add -A`) and create the tag `xray-v1`. Do not start the Story UI
    - Ensure all tests pass, ask the user if questions arise.
    - _Requirements: 12.2, 24.2, 24.7, 24.9, 24.10_

- [x] 21. Incident X-Ray visual acceptance pass (owner decision 2026-11-29: X-Ray V1 approved as functional, not yet visually accepted)
  - [x] 21.1 Visual review setup and capture
    - Hash `backend/data/incidentiq.sqlite` before and after the whole task. The expected value is `24ec766860e41bf0ca06cb9aeec0ba009a62696e67f9f53e5b160470f634caaa`. Never modify the canonical file. Make a DISPOSABLE copy with the SQLite backup API into `/tmp` and use only the copy
    - Start the backend against the copy with no model credentials (`INCIDENTIQ_ENV_FILE` pointing to a nonexistent file), the monitoring scheduler off, `INCIDENTIQ_PUBLIC_DEMO=on` (read-only) and bound to `127.0.0.1`. Start the frontend with `INCIDENTIQ_PUBLIC_DEMO=on` and `INCIDENTIQ_API_URL` set to the disposable backend. Run them as background processes and stop them when the task ends
    - Build a SECOND disposable database holding one dense synthetic incident: 100 to 200 events, several services, mixed severities, a few untimed events, a saved run with citations and an evaluation. Create the run and evaluation through the existing e2e stub-model tooling in `frontend/e2e`, never against the real database. Label it synthetic in any screenshot notes
    - Capture screenshots with Playwright Chromium at 1440, 800 and 390 px width of: `/xray/sample_checkout`; the dense incident; a cluster opened; the inspector with a selected event; the Investigation Lens in its diagnosed state and in its failed and no-answer states; the Trust Lens including flagged evidence and an unverified state; the navigation Incident Explorer → X-Ray → Evidence Graph; keyboard focus states (force `:focus-visible`); reduced-motion emulation; and the loading, empty, untimed-only and missing-data states
    - Save the screenshots under `/tmp/xray-review/` (not in Git). Read EVERY screenshot back with the image-reading tool and record observations only for what is actually visible. List any state that could not be captured, with the reason
    - _Requirements: 12.6, 14.4, 24.2, 24.6_

  - [x] 21.2 Make targeted layout fixes from the findings
    - Use only the findings recorded in 21.1. Evaluate specifically whether placing the Investigation Lens and Trust Lens below the canvas makes the screen hard to understand. If it does, consider a right-hand tabbed or sticky side panel on wide screens that holds the inspector and the two lenses, and keep the stacked layout on narrow screens
    - Make only targeted layout changes that clearly improve usability. Do not rewrite working screens, add no new dependency, and keep every existing test passing
    - Write a failing-first test for every behaviour change (for example tab selection, keyboard access to the tabs, focus order and the stacked fallback). Layout-only styling changes need no new test
    - Re-capture the affected screenshots with the 21.1 setup and read them back. Record before and after observations for each fix
    - _Requirements: 12.1, 14.4, 24.7_

  - [x] 21.3 Reproduce and fix the intermittent X-Ray Playwright failure
    - The test "the inspector opens the same evidence in the graph…" in `frontend/e2e/m6-xray.spec.ts` failed once in four full e2e runs. It timed out waiting for the "Open in Evidence Graph" link, and the failure snapshot showed the Incident Explorer page
    - Configure Playwright (`frontend/playwright.config.ts`) to retain diagnostics on failure: `trace: 'retain-on-failure'` (or on-first-retry), `screenshot: 'only-on-failure'` and video retained on failure. Keep these settings enabled after the task
    - Run that spec repeatedly to reproduce, for example `--repeat-each=30`, then under full-suite load, and with different `--workers` values. Record the exact commands and the number of runs and failures
    - Do NOT guess the cause. Open the trace of a failing run and identify the actual cause (state, navigation, selector or timing), then fix it at that cause with the smallest change. Add a regression test where the cause allows one
    - If the failure cannot be reproduced after the documented number of runs, report that honestly, make no speculative fix, and keep the diagnostics enabled
    - _Requirements: 12.1, 12.2, 24.7, 24.9_

  - [x] 21.4 Write the acceptance report, run the checks, commit and tag
    - Run frontend `npm run typecheck` and `npm test`, run `npm run e2e` at least 3 times in full, run backend `.venv/bin/python -m pytest -q`, and run `scripts/hooks/check.sh all`. Record every count and every failure
    - Confirm the canonical database hash is still `24ec766860e41bf0ca06cb9aeec0ba009a62696e67f9f53e5b160470f634caaa`
    - Append a SHORT entry to `docs/KIRO_BUILD_LOG.md` with: the screenshot list, the visual issues found, the fixes, the test results, the outcome of 21.3, and a concise end-to-end description of how a developer investigates one incident with X-Ray
    - Commit with explicit paths (never `git add -A`). `docs/DEMO_PLAN.md` stays untouched and unstaged until 15.5
    - Create the tag `xray-v1-accepted` only if every viewport and state reviewed is acceptable. Otherwise do not tag, and report what remains. No push and no deployment. Do not start the Story UI
    - Ensure all tests pass, ask the user if questions arise.
    - _Requirements: 12.2, 24.2, 24.7, 24.9, 24.10_

## Notes

- **Deadline:** all work is planned to finish before Friday 4 December 2026. Phase 1 and the submission blockers come first (Requirement 26.2).
- **Required versus optional tests:** sub-tasks marked `*` are optional property-based tests (Hypothesis for the backend, fast-check for the frontend, at least 100 iterations, tagged `# Feature: submission-freeze-readiness, Property N: ...`). They stay deferred and unchecked by owner decision, and no task depends on them. Tests that a requirement or an owner decision explicitly mandates (1.3, 6.1, 6.6, 6.8, 7.1, 7.2, 8.2, 11.2, 11.3, 11.7, 13.3, 17.x tests, 18.2) are not marked optional.
- **Proven defects only:** every defect fix starts with a failing test (Requirement 12.1). Weights, caps and thresholds never change in `scoring.v1.json`. `investigator.v1.*` and `investigator.v2.*` are never edited. Only `investigator.v3.*` is added, under owner decision 3.
- **Real-model requests:** tasks 2.4 to 2.6, 3.1, 3.2, 18.3, 18.4, 19.1 and the held-out benchmarks 11.10 and 11.11 make real-model requests. They stay within the measured free allowance, use only `nvidia/nemotron-3.5-super-vl:free`, never print the key and make no activation call. Tasks 17.1 to 17.4 use the scripted provider and make no model request.
- **Approvals:** deleting data, changing secret-file permissions or `.kiro/settings/`, changing container identity, using paid models, deploying, pushing, submitting, and activating any agent version all need explicit owner approval.
- **Post-task hook cost:** the post-task hook runs `scripts/hooks/check.sh all` after every completed task and takes about 2.5 minutes each time. Group closely related sub-tasks in one dispatch where that is safe (for example 6.2 to 6.4, or 17.2 and 17.3 together when they share one test file edit). Never group tasks across a real-model run or across the stop-and-report gates.
- **Requirements trace for Tasks 17 to 19:** Workstreams B and C come from the owner decisions of 2026-11-29 and are not covered by `requirements.md`, which was not changed. Their `_Requirements:_` lines cite the nearest existing requirements only.

### Owner decisions of 2026-11-29 (after the Phase 1 report)

1. v2 promotion is REJECTED. The promotion guard was not overridden. v1 stays active.
2. The `ctrl_insufficient` and `ctrl_healthy` ids stay unchanged. The hint is disclosed as a known Indirect_Leak.
3. v3 candidate development is AUTHORIZED. This is not authorization to activate v3, v2 or any other version. No version is activated without a new explicit owner decision made after a new promotion-guard verdict has been reported.
4. Submission readiness continues first with Tasks 6, 7, 9 and 10.
5. Task 8 (credentialed Docker secret mount fix) is DEFERRED, because the public demo needs no model credentials. 8.1, 8.3 and 8.4 are marked deferred and stay unchecked. 8.2 remains as a test that changes no permission. Do not change secret-file permissions or container identity without further authorization. The Task 10 checkpoint records the deferred criteria and does not mark them passed. If Phase 3 later resumes, the pre-Phase-3 tag (first bullet of 8.1) must exist before 13.1, and creating it needs the owner's go-ahead.
6. The Demo_Script (15.5) and the Submission_Materials (15.6) move ahead of optional Phase 2 (Tasks 11 and 12). Their numbering is unchanged. They are executed right after Task 10. The earlier "Ordering decision for the User" paragraph of this Notes section is resolved by this decision and no longer applies. Content about Phase 1 or v3 results is drafted with placeholders only for results not yet available, and is finalised after the v3 report. No result is ever fabricated.
7. Inference stays free-only. All existing tests stay intact. The Demo_Snapshot stays out of Git.
8. Optional property-based tests (marked `*`) stay deferred.

- **Owner decision 2026-11-29:** Incident X-Ray V1 is inserted ahead of the remaining Task 15.5/15.6 drafting and Tasks 17–19; Story UI is NOT started; the extra evaluation row `eval_b9012ef68a694171` on `run_3af348dbfb3743e5` is retained, provenance unconfirmed, DB not restored or deleted; 11 other decisions unchanged. Task 20 is not covered by `requirements.md`, which was not changed, so its `_Requirements:_` lines cite the nearest existing requirements only. Task 20 makes no model request and uses only saved data. Execution order: 20.1, 20.2 and 20.3 (independent files), then 20.4, 20.5, 20.6, 20.7, 20.8 and 20.9 in sequence, because 20.4 to 20.7 edit the same X-Ray screen files. 20.9 is the last wave of Task 20. After it, the earlier execution order resumes at 15.5 and 15.6, then Tasks 17 to 19.

- **Owner decision 2026-11-29 (X-Ray visual acceptance):** X-Ray V1 is approved as functional but not yet visually accepted. Task 21 (visual review first) runs right after Task 20 and BEFORE 15.5 and 15.6. Task 21 is not covered by `requirements.md`, which was not changed, so its `_Requirements:_` lines cite the nearest existing requirements only. It makes no model request and uses only disposable copies of the database. The canonical `backend/data/incidentiq.sqlite` is never modified (expected hash `24ec766860e41bf0ca06cb9aeec0ba009a62696e67f9f53e5b160470f634caaa`). After Task 21, 15.5 and 15.6 use this demo progression: "Incident detected → Evidence X-Ray → Select suspicious evidence → Inspect original records → Review AI investigation → Inspect independent evaluation → Show Kiro improvement workflow". The Stub_Derived_Proposal `prop_4af6fa5772bd4e1b` is never described as real inference: it comes from the stub model, and any demo or submission text states this. The Real_Model_Proposal of 6.5 stays a separate, labeled statement. The Story UI is NOT started. Within Task 21 the sub-tasks run in order 21.1, 21.2, 21.3, 21.4, because 21.2 changes screens that 21.3 and 21.4 test. The earlier order "20.9 then 15.5 and 15.6" is amended to "20.9, then 21.1 to 21.4, then 15.5 and 15.6".

### Execution order

6.1 → 6.2, 6.3, 6.4 → 6.8 → 6.9 → 6.5, 6.6 → 7.x → 9.x → 10 (checkpoint, records deferred Task 8) → 15.5 and 15.6 (drafts with placeholders) → 17.4, 17.5 → 17.1 → 17.2 → 17.3 → 17.6 (checkpoint) → 18.1 → 18.2 → 18.3 → 18.4 → 18.5 → 19.1 (conditional) → 19.2 (STOP and report).

After the stop, and only after the owner's next decision: deferred 8.1, 8.3, 8.4, then Tasks 11 and 12, Tasks 13 and 14, 15.1 to 15.4, 15.7, and Task 16. Finalise 15.5 and 15.6 with the v3 results at that point. Tasks 11.1 to 11.9 may already have been executed inside 19.1. Their graph entries then need no further work.

Within Task 17, the sub-tasks run in the order 17.4, 17.5, 17.1, 17.2, 17.3 because 17.2 and 17.3 read the config fields added in 17.4, and 17.1 to 17.3 edit the same runner file.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.5"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["1.4", "2.7"] },
    { "id": 4, "tasks": ["2.1", "2.8"] },
    { "id": 5, "tasks": ["2.2", "2.9"] },
    { "id": 6, "tasks": ["2.3", "2.10"] },
    { "id": 7, "tasks": ["2.4", "2.11"] },
    { "id": 8, "tasks": ["2.5"] },
    { "id": 9, "tasks": ["2.6"] },
    { "id": 10, "tasks": ["3.1"] },
    { "id": 11, "tasks": ["3.2"] },
    { "id": 12, "tasks": ["3.3"] },
    { "id": 13, "tasks": ["3.4"] },
    { "id": 14, "tasks": ["3.5"] },
    { "id": 15, "tasks": ["3.6"] },
    { "id": 16, "tasks": ["3.7"] },
    { "id": 17, "tasks": ["4"] },
    { "id": 18, "tasks": ["5"] },
    { "id": 19, "tasks": ["6.1"] },
    { "id": 20, "tasks": ["6.2", "6.3", "6.4", "7.1", "7.2", "8.2"] },
    { "id": 21, "tasks": ["6.8", "7.3"] },
    { "id": 22, "tasks": ["6.9"] },
    { "id": 23, "tasks": ["6.5", "6.6", "7.4", "7.5"] },
    { "id": 24, "tasks": ["6.7", "9.1", "9.2"] },
    { "id": 25, "tasks": ["10"] },
    { "id": 26, "tasks": ["20.1", "20.2", "20.3"] },
    { "id": 27, "tasks": ["20.4"] },
    { "id": 28, "tasks": ["20.5"] },
    { "id": 29, "tasks": ["20.6"] },
    { "id": 30, "tasks": ["20.7"] },
    { "id": 31, "tasks": ["20.8"] },
    { "id": 32, "tasks": ["20.9"] },
    { "id": 33, "tasks": ["21.1"] },
    { "id": 34, "tasks": ["21.2"] },
    { "id": 35, "tasks": ["21.3"] },
    { "id": 36, "tasks": ["21.4"] },
    { "id": 37, "tasks": ["15.5", "15.6"] },
    { "id": 38, "tasks": ["17.4", "17.5"] },
    { "id": 39, "tasks": ["17.1"] },
    { "id": 40, "tasks": ["17.2"] },
    { "id": 41, "tasks": ["17.3"] },
    { "id": 42, "tasks": ["17.6"] },
    { "id": 43, "tasks": ["18.1"] },
    { "id": 44, "tasks": ["18.2"] },
    { "id": 45, "tasks": ["18.3"] },
    { "id": 46, "tasks": ["18.4"] },
    { "id": 47, "tasks": ["18.5"] },
    { "id": 48, "tasks": ["19.1"] },
    { "id": 49, "tasks": ["19.2"] },
    { "id": 50, "tasks": ["8.1"] },
    { "id": 51, "tasks": ["8.3"] },
    { "id": 52, "tasks": ["8.4"] },
    { "id": 53, "tasks": ["11.1", "11.2", "11.3", "11.7"] },
    { "id": 54, "tasks": ["11.4", "11.5", "11.6"] },
    { "id": 55, "tasks": ["11.8"] },
    { "id": 56, "tasks": ["11.9"] },
    { "id": 57, "tasks": ["11.10"] },
    { "id": 58, "tasks": ["11.11"] },
    { "id": 59, "tasks": ["11.12"] },
    { "id": 60, "tasks": ["12"] },
    { "id": 61, "tasks": ["13.1", "13.2", "13.7"] },
    { "id": 62, "tasks": ["13.3"] },
    { "id": 63, "tasks": ["13.4"] },
    { "id": 64, "tasks": ["13.5", "13.6"] },
    { "id": 65, "tasks": ["13.8"] },
    { "id": 66, "tasks": ["13.9"] },
    { "id": 67, "tasks": ["14"] },
    { "id": 68, "tasks": ["15.1"] },
    { "id": 69, "tasks": ["15.2"] },
    { "id": 70, "tasks": ["15.3"] },
    { "id": 71, "tasks": ["15.4"] },
    { "id": 72, "tasks": ["15.7"] },
    { "id": 73, "tasks": ["16"] }
  ]
}
```
