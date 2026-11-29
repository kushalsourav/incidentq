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

- [-] 5. MANDATORY STOP-AND-REPORT GATE: send the Phase1_Report and wait for the User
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

- [ ] 6. Submission blocker: fix outcome leaks in MCP, the read API and proposals
  - [ ] 6.1 Write failing-first tests for the known outcome-leak strings
    - In `backend/tests/test_evaluator.py`, assert that the `root_cause_accuracy` NA note (`backend/app/evaluation/metrics.py` near line 112) and the `insufficient_evidence_handling` FAIL message and `details.expected|claimed` (near line 239) contain no expected-outcome wording in investigator- or MCP-visible output
    - In the same file, assert that `strip_label_details` (`backend/app/evaluation/service.py`) emits no "expects none" message
    - In `backend/tests/test_mcp_server.py`, assert the same for `_strip_labels`. Also assert that for split `heldout` the `insufficient_evidence_handling` status and the `INSUFFICIENT_EVIDENCE` code are withheld
    - In `backend/tests/test_improvement.py`, assert that the `INSUFFICIENT_EVIDENCE.weakness` template in `proposals.TEMPLATES` does not name the expected outcome
    - Confirm that each new test fails on the current code before any fix
    - _Requirements: 10.4, 10.13, 10.29, 12.1_

  - [ ] 6.2 Make the metric text outcome-neutral in `metrics.py`
    - Replace the outcome-naming text in metric `criteria`/`details` with fixed, outcome-neutral strings. Keep metric statuses, scores, weights and evidence refs unchanged, and keep label-derived values only in the ground-truth path
    - Leave `scoring.v1.json` unchanged. Run `scripts/hooks/check.sh evaluator` and confirm that metrics stay deterministic for identical inputs. Stored evaluations stay append-only and unmodified
    - _Requirements: 10.4, 10.13, 12.3, 12.4, 12.6_

  - [ ] 6.3 Replace the "expects none" messages and withhold held-out outcome metrics
    - In `backend/app/evaluation/service.py` `strip_label_details` and `backend/mcp_server/server.py` `_strip_labels`, replace the message with fixed code-only text
    - For split `heldout`, withhold the `insufficient_evidence_handling` status and the `INSUFFICIENT_EVIDENCE` code, along with any other status or code that exists for only one expected outcome
    - Keep the MCP tool set read-only
    - _Requirements: 10.4, 10.13, 10.29, 18.4_

  - [ ] 6.4 Reword the proposal template
    - In `backend/app/improvement/proposals.py`, reword `TEMPLATES["INSUFFICIENT_EVIDENCE"].weakness` so that it describes the failure code without naming the expected outcome
    - Keep `proposals.contains_label_text` passing and keep the template's link to the Stub_Derived_Proposal provenance intact
    - _Requirements: 10.6, 25.4_

  - [ ] 6.5 Create a Real_Model_Proposal from a stored real-model evaluation
    - Create a proposal through the existing proposals endpoint from an evaluation of one of the real-model runs, such as an Abstention_Case. This makes no model request
    - Run the three Gate_Checks (`test_agent_config_and_prompt_contain_no_labels`, the `guard-label-leak` hook and `proposals.contains_label_text`) on it before using it anywhere
    - Record the proposal id, source run id, source evaluation id and model id in `docs/KIRO_BUILD_LOG.md`, kept separate from the Stub_Derived_Proposal `prop_4af6fa5772bd4e1b`
    - _Requirements: 10.6, 10.23, 10.26, 25.3, 25.4_

  - [ ] 6.6 Write the required MCP indirect-leak tests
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

- [ ] 7. Submission blocker: verify public-demo read-only mode in the backend and the frontend
  - [ ] 7.1 Write the backend non-GET route enumeration test
    - In `backend/tests/test_readonly.py`, enumerate every route in `app.routes` whose method is not GET, HEAD or OPTIONS. Assert HTTP 403 for each one while `INCIDENTIQ_PUBLIC_DEMO=on`
    - Assert that the monitoring scheduler stays off and that held-out Labels are withheld outside the evaluation report in this mode
    - _Requirements: 14.1, 14.3, 14.6_

  - [ ] 7.2 Write the frontend proxy refusal test and search for `NEXT_PUBLIC_` variables
    - In `frontend/src/server/backend-proxy.test.ts`, assert that under public-demo mode `forward` refuses every `/api/*` method other than GET or HEAD before any backend fetch, and that the backend address comes only from `INCIDENTIQ_API_URL`
    - Search `frontend/` for `NEXT_PUBLIC_` and record that no such variable holds a backend address or secret
    - _Requirements: 14.2, 14.7_

  - [ ] 7.3 Verify how saved runs display without model credentials
    - Add or extend a frontend test that renders saved incidents, evidence, investigations, evaluations, graphs and benchmarks with no model variables set
    - Assert that each saved real-model run shows its model id and wording that marks it as a saved run, not a live investigation
    - If the label is missing, write the failing test first, then add the label in the existing component
    - _Requirements: 14.4, 14.5, 12.1_

  - [ ]* 7.4 Write a backend property test for public-demo route blocking
    - **Property 10: Every non-GET route is blocked in public-demo mode (backend)**
    - In `backend/tests/test_readonly.py`, use Hypothesis to sample registered non-GET routes, methods and path parameters, and assert HTTP 403 under `INCIDENTIQ_PUBLIC_DEMO=on`. Use at least 100 examples
    - **Validates: Requirements 14.1, 14.3**

  - [ ]* 7.5 Write a frontend property test for public-demo method blocking
    - **Property 10: Every non-GET `/api/*` request is refused by the Frontend_Proxy**
    - In `frontend/src/server/backend-proxy.test.ts`, use fast-check to generate `/api/*` paths and methods other than GET/HEAD, and assert refusal with no upstream fetch. Use at least 100 runs
    - **Validates: Requirements 14.2**

- [ ] 8. Submission blocker: fix Docker secret access
  - [ ] 8.1 Create the pre-Phase-3 tag and get the User's choice of fix
    - Create the Git tag for the commit before container changes (for example `pre-phase3-containers`). Block every container change until the tag exists
    - Ask the User to choose between aligning the host secret file owner to uid 10001 (`chown 10001 backend/.env.compose`) and running the backend service with `user: "<hostuid>:<hostgid>"`. Do not change secret-file permissions without approval
    - _Requirements: 15.2, 24.2, 24.5, 24.8_

  - [ ] 8.2 Test the unreadable-secret fallback
    - In `backend/tests/test_env_config.py`, assert that `envfile.load_env_file` given an unreadable file logs only the file name and error type (no content) and that the Backend starts without a model
    - If the test fails on the current code, fix it under Requirement 12
    - _Requirements: 15.3, 12.1_

  - [ ] 8.3 Apply the approved Compose fix
    - Update `docker-compose.yml` according to the User's choice. Keep the host file not readable by group or other users, and keep the container non-root
    - Make the public-demo configuration start with an empty or absent secrets file and no model or connector credentials
    - Update `docs/DEPLOYMENT.md` to replace the recorded secret-access problem with the fix
    - _Requirements: 15.1, 15.2, 15.4_

  - [ ] 8.4 Verify the credentialed container reads its secret
    - Start the backend container with credentials and confirm that it runs as uid 10001 (non-root), reads the mounted secret, and reports the model as configured in `/health`
    - Record the commands and results in `docs/KIRO_BUILD_LOG.md`, reporting variable names only
    - _Requirements: 15.1, 15.2, 2.2_

- [ ] 9. Submission blocker: correct the documents and scan for secrets
  - [ ] 9.1 Correct `README.md`, `docs/ROADMAP.md` and `docs/DEMO_PLAN.md`
    - Replace the statements that no real-model investigation exists (`README.md` lines 7 and 59, `docs/ROADMAP.md` line 25, `docs/DEMO_PLAN.md` lines 3 and 17) with the fact that four real-model v1 investigations of the Controlled_Dev_Suite were run and evaluated on 2026-11-28
    - Keep real-model runs, Stub_Runs and benchmarks that have not run in separate, labeled statements. State the Phase 1 outcome exactly as the Phase1_Report records it, or state that it has not run
    - Describe `prop_4af6fa5772bd4e1b` as a Stub_Derived_Proposal from the deleted `/tmp/iq_m4demo` database, and v2 as written from it. Keep these statements separate from Real_Model_Proposal statements
    - Keep the recorded limits (live CloudWatch and OpenSearch unverified, no authentication, hosting not done). Keep all twelve modules and milestones M0 to M6 in `docs/ROADMAP.md`
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 25.1, 25.2, 25.4, 25.5_

  - [ ] 9.2 Scan Git-tracked files for secrets
    - Scan the output of `git ls-files` for secret patterns (API-key formats, AWS keys, private keys, bearer tokens). Confirm that `backend/.env`, `.env.compose` files and SQLite databases are untracked, and that `.kiro/` is at the repository root and tracked
    - Record the result in `docs/KIRO_BUILD_LOG.md`, naming pattern categories only
    - _Requirements: 23.2, 23.3_

- [ ] 10. Submission-blocker checkpoint: run the full suite and commit
  - Run backend `pytest`, plus frontend `npm run typecheck`, `npm test` and `npm run e2e`. Run `scripts/hooks/check.sh evaluator`. Record the counts in `docs/KIRO_BUILD_LOG.md`
  - Fix any failure under Requirement 12, then commit with a message naming the submission-blocker milestone
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 12.2, 12.3, 24.2, 24.7, 24.9, 24.10_

- [ ] 11. Phase 2: held-out robustness
  - [ ] 11.1 Define and fetch the Heldout_PetShop_Subset
    - Choose an explicit list of upstream `test`-split issue paths, sized so that one v1 and one v2 benchmark fit one day's measured allowance plus the reserve. Otherwise schedule the two benchmarks on separate days and report the schedule
    - Fetch the issues with `scripts/datasets/fetch_petshop.py` at commit `2e96f937c4c044b8b4aad03217592cd52e66db5d`. Record the SHA-256 of every file in `docs/KIRO_BUILD_LOG.md`
    - _Requirements: 8.1, 8.2_

  - [ ] 11.2 Write the PetShop provenance and label-swap tests
    - In `backend/tests/test_datasets.py`, add tests for every committed fixture under `backend/tests/fixtures/petshop/`:
      - the title and source metadata equal values computed only from `target.target` and the dataset identifiers
      - a rebuild with the `root_cause` and `metadata` objects replaced by different values leaves the title, source metadata and evidence identical
      - when the observed node equals the root-cause node, it is classified as Observed_Symptom_Data
      - the imported record count equals the non-empty `metrics.csv` cells plus one symptom record
    - Change `backend/app/datasets/petshop.py` only if a test fails, under Requirement 12. Never rewrite telemetry to pass a test
    - _Requirements: 8.3, 10.2, 10.7, 10.8, 10.9, 10.10, 12.1_

  - [ ] 11.3 Write the title, id and injection leak tests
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

  - [ ] 11.6 Write the Heldout_Controlled_Cases
    - First record written scenario descriptions (at least one insufficient-evidence scenario and one healthy or transient scenario) in `datasets/controlled/HELDOUT_SCENARIOS.md`. Use services, message wording and failure shapes that differ from `case_002`, `case_004` and `backend/agent_config/investigator.v2.system.md`
    - Then add `datasets/controlled/case_00N.jsonl` and `case_00N_manifest.json` files with `kind:"controlled-synthetic"`, `split:"heldout"` and `schema_version:2`. Use ids, titles and file names that contain no expected-outcome word
    - Run `scripts/hooks/check.sh manifests` and fix every INVALID line. Record whether `validate-benchmark-manifests` fired
    - Record in `docs/KIRO_BUILD_LOG.md` that the cases are synthetic, who wrote them, and that they were written after v2
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 10.1, 19.2_

  - [ ] 11.7 Test split isolation for controlled benchmarks
    - In `backend/tests/test_improvement.py`, assert that `benchmark.create(suite="controlled", split="dev")` selects only the four Controlled_Dev_Suite cases after the held-out cases are added, and that `split="heldout"` selects only held-out cases
    - If either assertion fails, fix the case selection under Requirement 12
    - _Requirements: 9.5, 12.1_

  - [ ] 11.8 Run the Gate_Checks on every artifact created in this spec
    - Run `test_agent_config_and_prompt_contain_no_labels`, the `guard-label-leak` hook and `proposals.contains_label_text` on every agent config and proposal created in this spec
    - If a check fails, record the failing check, the artifact and the affected run, benchmark and evaluation ids. Mark those results invalid in the Build_Log and in reports only (rows stay unchanged), exclude them from reports, promotion evidence and Submission_Materials, and fix the leak source before any held-out benchmark
    - _Requirements: 10.5, 10.6, 10.23, 10.24, 10.25, 10.26, 10.27, 10.28_

  - [ ] 11.9 Import the Heldout_PetShop_Subset
    - Import with `datasets/petshop.import_petshop` (upstream `test` maps to split `heldout`). Record the per-issue metric record counts against the non-empty `metrics.csv` cells
    - If a capacity refusal occurs while the import is incomplete, discard only that import's records and restart from the first issue on the next attempt. Ask the User before deleting any other row
    - _Requirements: 8.3, 8.6, 8.7_

  - [ ] 11.10 Run the held-out controlled paired benchmark
    - Re-check capacity before each benchmark, then run v1 and then v2 with `suite:"controlled", split:"heldout"` and the same model, Evaluator version and scoring config hash
    - If capacity is insufficient, record the skipped or blocked benchmark with the remaining allowance, the needed requests and the capacity reason
    - The stop-and-report gate of task 5 still applies: no promotion action follows from these results
    - _Requirements: 2.11, 2.12, 9.6, 9.7, 26.5_

  - [ ] 11.11 Run the PetShop held-out paired benchmark
    - Re-check capacity before each benchmark, then run v1 and v2 with `suite:"petshop", split:"heldout"` and the same model, Evaluator version and scoring config hash
    - If capacity is refused, record the refusal and wait for the User
    - Count the cases whose observed node equals the root-cause component
    - _Requirements: 2.11, 2.12, 8.4, 8.5, 10.11, 26.5_

  - [ ] 11.12 Report each suite separately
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
  - [ ] 13.1 Confirm the pre-Phase-3 tag exists
    - Check that the tag created in 8.1 exists with `git tag --list`. If it is missing, block every container change until it is created
    - _Requirements: 24.2, 24.8_

  - [ ] 13.2 Implement the Snapshot_Builder
    - Create `scripts/demo/build_snapshot.py`. It copies the source database with `sqlite3.Connection.backup`, leaving the source unchanged, then removes the following from the copy:
      - incidents with provenance `user-upload`, `live-cloudwatch` or `live-opensearch`, and their evidence, runs, evaluations and notifications
      - every row of `sources` and `source_syncs`, and every stored credential or connector configuration
    - Keep the selected real-model runs, steps, citations, evaluations, model metadata and hashes byte-identical to the source rows
    - Scan the result for secret patterns and exit non-zero, naming only the pattern category, if any match is found
    - Write a JSON manifest with the included incident, run, evaluation and benchmark ids and the source and snapshot checksums. The output must be deterministic for the same source
    - Add the snapshot output path to `.gitignore`
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.8, 13.9_

  - [ ] 13.3 Write the Snapshot_Builder tests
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

  - [ ] 13.8 Verify the public-demo Compose stack
    - With `INCIDENTIQ_PUBLIC_DEMO=on`, the snapshot mounted and an empty or absent secrets file, run `docker compose config`, build and start
    - Confirm that both containers run, that `/health` returns `read_only:true`, and that the incident list loads through the frontend on `127.0.0.1`. Confirm that saved runs show their model ids with no model variables set
    - Confirm that the container environments and the mounted secrets file hold no model or connector credential, reporting variable names only
    - Restart the stack and confirm the same incidents, runs, evaluations and scores
    - Record the commands and results in `docs/DEPLOYMENT.md` and `docs/KIRO_BUILD_LOG.md`
    - _Requirements: 14.4, 14.5, 14.6, 15.4, 15.5, 15.6, 16.1, 16.2, 16.3_

  - [ ] 13.9 Write the HTTPS deployment instructions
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

  - [ ] 15.2 Record the hook observations
    - For each of the four hooks in `.kiro/hooks/` (`validate-benchmark-manifests`, `checks-after-spec-task`, `evaluator-change-check`, `guard-label-leak`), record in `docs/KIRO_BUILD_LOG.md` whether it was observed firing in this spec, with the triggering action and the result. State explicitly which hooks were not observed
    - _Requirements: 19.1, 19.2, 19.3, 19.6_

  - [ ] 15.3 Record the custom-agent observations
    - For each custom agent invoked in this spec (at least `reliability-reviewer`), record the configured tools, the tools it reported using, the task and the outcome. State which agents were not observed working
    - _Requirements: 19.5, 19.6_

  - [ ] 15.4 Write the Kiro-usage summary
    - Create `docs/KIRO_USAGE.md` listing the specs, steering files, hooks, custom agents and MCP tools, with links to their files and to the Build_Log entries that show their use
    - State which parts other tools wrote (the ChatGPT-authored scaffold and the independent Audit_Report)
    - Separate features observed working in Kiro from features tested only outside Kiro. List partially observed features under both categories with a scope note
    - _Requirements: 20.1, 20.2, 20.3, 20.4_

  - [ ] 15.5 Write the Demo_Script
    - Rewrite `docs/DEMO_PLAN.md` as a timed script of at most 2:50 covering detection, an evidence-grounded investigation, independent evaluation, a Kiro improvement task and a version comparison
    - Use the saved real-model runs and name their model and run ids. Take the improvement task from the Real_Model_Proposal of 6.5 and state that v2 was written from the Stub_Derived_Proposal
    - Show the Phase 1 comparison only if both benchmarks completed. Otherwise show only the guard refusing a Stub_Run comparison, with `protocol-stub` visible and narration identifying it as a test double
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5, 22.6, 25.1, 25.2_

  - [ ] 15.6 Prepare the GitHub and hackathon submission materials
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

## Notes

- **Deadline:** all work is planned to finish before Friday 4 December 2026. Phase 1 and the submission blockers come first (Requirement 26.2).
- **Ordering decision for the User:** the glossary counts the Demo_Script (15.5) and the Submission_Materials (15.6) as Submission_Blockers, and Requirement 26.2 says they come before Phase 2. This plan follows the requested order, which puts them in Phase 4. If time runs short, run 15.5 and 15.6 right after task 10.
- **Required versus optional tests:** sub-tasks marked `*` are optional property-based tests (Hypothesis for the backend, fast-check for the frontend, at least 100 iterations, tagged `# Feature: submission-freeze-readiness, Property N: ...`). Tests that a requirement explicitly mandates (1.3, 6.1, 6.6, 7.1, 7.2, 11.2, 11.3, 11.7, 13.3) are not marked optional.
- **Proven defects only:** every defect fix starts with a failing test (Requirement 12.1). Weights, caps and thresholds never change in `scoring.v1.json`. `investigator.v1.*` and `investigator.v2.*` are never edited, and a new agent config pair is added only after an explicit User decision at task 5.
- **Real-model requests:** tasks 2.4–2.6, 3.1–3.2 and 11.10–11.11 make real-model requests and stay within the measured free allowance. The API key is never shown or logged.
- **Approvals:** deleting data, changing secret-file permissions or `.kiro/settings/`, using paid models, deploying, and pushing or submitting all need User approval.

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
    { "id": 21, "tasks": ["6.5", "6.6", "7.3", "7.4", "7.5", "8.1"] },
    { "id": 22, "tasks": ["6.7", "8.3", "9.2"] },
    { "id": 23, "tasks": ["8.4", "9.1"] },
    { "id": 24, "tasks": ["10"] },
    { "id": 25, "tasks": ["11.1", "11.2", "11.3", "11.7"] },
    { "id": 26, "tasks": ["11.4", "11.5", "11.6"] },
    { "id": 27, "tasks": ["11.8"] },
    { "id": 28, "tasks": ["11.9"] },
    { "id": 29, "tasks": ["11.10"] },
    { "id": 30, "tasks": ["11.11"] },
    { "id": 31, "tasks": ["11.12"] },
    { "id": 32, "tasks": ["12"] },
    { "id": 33, "tasks": ["13.1", "13.2", "13.7"] },
    { "id": 34, "tasks": ["13.3"] },
    { "id": 35, "tasks": ["13.4"] },
    { "id": 36, "tasks": ["13.5", "13.6"] },
    { "id": 37, "tasks": ["13.8"] },
    { "id": 38, "tasks": ["13.9"] },
    { "id": 39, "tasks": ["14"] },
    { "id": 40, "tasks": ["15.1"] },
    { "id": 41, "tasks": ["15.2"] },
    { "id": 42, "tasks": ["15.3"] },
    { "id": 43, "tasks": ["15.4", "15.5"] },
    { "id": 44, "tasks": ["15.6"] },
    { "id": 45, "tasks": ["15.7"] },
    { "id": 46, "tasks": ["16"] }
  ]
}
```
