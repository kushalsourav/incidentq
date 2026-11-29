# Requirements Document

## Introduction

IncidentIQ is in submission freeze. Milestones M1 to M5 are substantially implemented and the architecture is accepted (`docs/ROADMAP.md`). This spec covers the remaining work needed before the hackathon submission, in four phases plus an audit-verification step:

- **Audit verification:** check each finding of the independent audit `docs/CODE_AUDIT_2026-11-29.md` against the current source and Git state. The audit is an independent review, not proof.
- **Phase 1, real free-model benchmark (highest priority):** a paired v1 and v2 controlled benchmark with the real OpenRouter free model, followed by a mandatory stop-and-report gate before any promotion decision.
- **Phase 2, held-out robustness:** a held-out PetShop subset and new controlled insufficient-evidence and healthy/transient scenarios designed independently of the v2 prompt, with labels kept evaluator-only.
- **Phase 3, public-demo readiness:** a sanitized demo SQLite snapshot of real saved runs, a verified public read-only configuration, a fix for the Docker secret-access problem, and deployment instructions. No public deployment happens without explicit user approval.
- **Phase 4, Kiro and submission proof:** verified MCP, hooks and custom agents inside Kiro, corrected README, ROADMAP and demo plan, an under-three-minute demo script, and submission materials.

Freeze rules: no new large modules, no framework rewrites, no removal of roadmap modules or working functionality. Every change is reversible, covered by regression tests, committed at milestone boundaries and recorded accurately in `docs/KIRO_BUILD_LOG.md`. Benchmark outcomes are unknown until they run. No requirement assumes that v2 is better than v1.

### Priorities and delivery constraint

- The submission deadline is Friday 4 December 2026. This spec was revised on Sunday 29 November 2026, which leaves five working days.
- Priority 1 is the real-model v1 and v2 comparison (Phase 1), ending at the mandatory stop-and-report gate.
- Priority 2 is the set of Submission_Blockers. Phase 2, the rest of Phase 3 and the rest of Phase 4 follow.
- Audited fixes stay limited to submission readiness. Audit findings outside that scope are recorded as deferred and are not implemented.
- All existing working code and tests are preserved. The full existing test suite must pass at the end of every phase.

### Decisions approved by the User on 2026-11-29

- Requirement 19.4 (user-approved default): the read-only `reliability-reviewer` agent reviews the Phase 1 results before the Phase1_Report is sent.
- Requirement 13.9 (user-approved default): the Demo_Snapshot stays out of Git unless the User explicitly authorizes committing it.
- Where the User's refinements of 2026-11-29 conflicted with earlier analysis answers, the refinements were applied (Requirements 6, 10 and 12.5).

### Facts checked against the workspace on 2026-11-29 (inputs for the design, not results of this spec)

- `backend/data/incidentiq.sqlite` holds 4 incidents (`sample_checkout`, `ctrl_insufficient`, `ctrl_misleading`, `ctrl_healthy`), the 4 real v1 runs (`run_91facba9ace846cc`, `run_20c4dcca202346b1`, `run_075f00f749944826`, `run_b87a7666b55f48df`, model `nvidia/nemotron-3.5-super-vl:free`), 8 evaluations (4 originals and 4 re-evaluations), 3 model verifications, 0 benchmark rows, 0 improvement proposals and no `active_agent_version` row in `app_settings` (the active version therefore defaults to v1).
- The proposal `prop_4af6fa5772bd4e1b` that v2 was written from existed only in the deleted `/tmp/iq_m4demo` database. That proposal came from a protocol-stub run, not a real-model run.
- Worst-case request estimates from `mp.estimate_requests` (cases × `max_steps`): v1 needs 4 × 8 = 32, v2 needs 4 × 10 = 40. `reserve_requests()` defaults to 10.
- Historical context, no longer assumed: the previous OpenRouter key reported a limit of 50 free-model requests per day. A new key has since been installed. Its limit is unknown until `python -m app.model_probe --capacity-only` reports it, and every capacity calculation in this spec uses only the reported values.
- The controlled manifests have no `split` field, so they load as `dev`. A held-out controlled case added under `datasets/controlled/` would join a benchmark started with `suite=controlled` and no `split`.
- `.kiro/settings/mcp.json` does not exist. The proposed MCP configuration is `backend/mcp_server/kiro-mcp.json`.
- `README.md` lines 7 and 59, `docs/ROADMAP.md` line 25 and `docs/DEMO_PLAN.md` lines 3 and 17 still say that no real-model investigation exists.
- The only promotion path is `POST /api/agent-versions/{version}/activate`. A blocked call to that endpoint writes a `promotion_blocked` event. The guard function `check_promotion` in `backend/app/improvement/versions.py` is pure.
- PetShop titles are built in `backend/app/datasets/petshop.py` from the `target` object of `target.json` (the dataset's observed symptom node and metric). The `root_cause` object and `metadata.reproducibility` of the same file go only into the evaluator manifest. In some PetShop issues the observed node and the root-cause node can be the same service. The committed fixture subset under `backend/tests/fixtures/petshop/` holds three issues (`high_traffic/train/issue_0`, `high_traffic/test/issue_0`, `high_traffic/test/issue_3`).
- The MCP helper `_strip_labels` in `backend/mcp_server/server.py` rewrites the `INSUFFICIENT_EVIDENCE` message to "Run claimed a root cause where the labeled case expects none", which states the expected outcome for that case. `strip_label_details` in `backend/app/evaluation/service.py` writes the same message.
- The Investigator's task message in `backend/app/investigator/runner.py` contains the incident title and evidence count but not the incident id. The Controlled_Dev_Suite incident ids `ctrl_insufficient` and `ctrl_healthy` are visible through the MCP_Server and the read API, and these ids name the expected outcomes.

## Glossary

- **IncidentIQ**: the application in this repository (FastAPI backend, Next.js frontend, SQLite store).
- **Backend**: the FastAPI service in `backend/app/`.
- **Frontend_Proxy**: the Next.js server-side route handlers in `frontend/src/server/backend-proxy.ts` and `frontend/src/app/api/[...path]/route.ts`, which forward browser requests to the Backend using `INCIDENTIQ_API_URL`.
- **Readiness_Workflow**: the development-time procedure that Kiro carries out under this spec, including commands run, files changed, records written and reports given to the user.
- **User**: the project owner who approves deployments, paid resources, destructive actions, permission changes and promotion decisions.
- **Audit_Report**: `docs/CODE_AUDIT_2026-11-29.md`, an independent review written outside Kiro.
- **Audit_Verification_Record**: the section of `docs/KIRO_BUILD_LOG.md` that states, per audit finding, whether the finding was confirmed, refuted or not checkable, with the file, line, command or Git commit used as evidence.
- **Primary_Model**: the OpenRouter model `nvidia/nemotron-3.5-super-vl:free`.
- **Model_Probe**: `python -m app.model_probe` in `backend/`, including its `--capacity-only` and `--model` modes.
- **Catalog_Verification**: the free-only checks in `backend/app/investigator/model_policy.py` (all prices 0, `tools` supported, model listed), stored append-only in `model_verifications`.
- **Capacity_Check**: the free-model daily request check in `backend/app/improvement/benchmark.py` (`_check_capacity`, `reserve_requests`) and `GET /api/model/capacity`.
- **Free_Request_Allowance**: the `free_model_daily_requests` counter (limit, used, remaining) that OpenRouter reports for the configured key.
- **Benchmark_Service**: `backend/app/improvement/benchmark.py` with the `POST /api/benchmarks`, `GET /api/benchmarks/{bid}` and `GET /api/benchmarks/compare` endpoints.
- **Comparison**: the output of `benchmark.comparison()` and `compare.compare()`, which classifies each case as improved, regressed, unchanged or incomparable from stored evaluations.
- **Promotion_Guard**: the pure function `check_promotion` in `backend/app/improvement/versions.py`.
- **Activation_Endpoint**: `POST /api/agent-versions/{version}/activate`, the only path that changes the active investigator version.
- **Evaluator**: `backend/app/evaluation/` with the scoring config `backend/scoring_config/scoring.v1.json` and evaluator version 1.1.0.
- **Investigator**: the runtime investigation agent in `backend/app/investigator/`, configured by `backend/agent_config/investigator.v1.*` and `investigator.v2.*`.
- **Controlled_Dev_Suite**: the four controlled cases in `datasets/controlled/` (`case_001` to `case_004`, incidents `sample_checkout`, `ctrl_insufficient`, `ctrl_misleading`, `ctrl_healthy`), suite `controlled`, split `dev`.
- **Abstention_Cases**: `ctrl_insufficient` (expected outcome `insufficient_evidence`) and `ctrl_healthy` (expected outcome `healthy`). The v1 real runs diagnosed both with a specific root cause.
- **Preserved_Cases**: `sample_checkout` and `ctrl_misleading`, which the v1 real runs diagnosed correctly (root-cause accuracy pass).
- **Paired_Benchmark**: one v1 benchmark and one v2 benchmark run on the same case set, with the same pinned model and model snapshot, the same Evaluator version and the same scoring config hash.
- **Phase1_Report**: the stop-and-report message to the User and the matching build log entry that end Phase 1.
- **Heldout_PetShop_Subset**: a small, pinned set of PetShop issues from the upstream `test` split (IncidentIQ split `heldout`), fetched at upstream commit `2e96f937c4c044b8b4aad03217592cd52e66db5d`.
- **Heldout_Controlled_Cases**: new controlled insufficient-evidence and healthy/transient scenarios, split `heldout`, written for this spec without reference to the v2 prompt or to the Controlled_Dev_Suite evidence.
- **Label**: the evaluator-only fields of a manifest (`expected_outcome`, `ground_truth`, `notes`, match policy and mechanism groups).
- **Label_Leak**: any Label content, or any text that reveals a case's expected outcome or root-cause component, reachable by the Investigator or by MCP clients through file names, incident titles, source metadata, evidence, prompts, proposals or tool output. Observed_Symptom_Data is not a Label_Leak.
- **Label_Field**: a field whose value comes from a case's Label or from a label source file field, including the manifest Label fields, the PetShop `target.json` `root_cause` object and `metadata` object, fault-type names and expected-outcome values.
- **Observed_Symptom_Data**: values that exist in a case's source telemetry, such as the PetShop `metrics.csv` cells and the `target.json` `target` object (observed node, metric, statistic, timestamp), copied without reference to any Label_Field.
- **Indirect_Leak**: MCP or Investigator-visible output that reveals a case's expected outcome without stating a Label value, through outcome-implying phrasing ("expects", "expected", "expects none", "should find no root cause", or the words "healthy", "transient" or "insufficient" when derived from a Label_Field), error messages, counts, flags, case ids, file names, titles, source metadata, result ordering, or field presence or absence that differs between labeled and unlabeled cases.
- **Gate_Checks**: the three label-isolation checks `test_agent_config_and_prompt_contain_no_labels`, the `guard-label-leak` hook and `proposals.contains_label_text`.
- **Versioned_Investigator_Config_Files**: the files matching `backend/agent_config/investigator.v*.json` and `backend/agent_config/investigator.v*.system.md`.
- **Stub_Derived_Proposal**: the proposal `prop_4af6fa5772bd4e1b`, created from a Stub_Run, stored only in the deleted `/tmp/iq_m4demo` database, and the proposal v2 was written from.
- **Real_Model_Proposal**: a proposal created in this spec from a stored evaluation of a real-model run.
- **Request_Budget**: the planned free-model requests for a set of steps: the requests consumed by the Model_Probe and Catalog_Verification, plus the worst-case estimate of each planned benchmark (cases × `max_steps` of its agent version), plus the reserve returned by `reserve_requests()`.
- **Remaining_Allowance**: the remaining value of the Free_Request_Allowance as reported by the latest Model_Probe `--capacity-only` run, which equals the reported limit minus the requests already used in the current UTC day.
- **Submission_Deadline**: 4 December 2026.
- **Submission_Blocker**: a task without which the hackathon submission cannot be filed or would contain an inaccurate claim: the Phase1_Report and its Build_Log entry, the corrected `README.md`, `docs/ROADMAP.md` and `docs/DEMO_PLAN.md`, the Demo_Script, the Submission_Materials and the secret scan of Requirement 23.3.
- **Deferred_Finding**: an Audit_Report finding that is outside submission-readiness scope and is recorded in the Audit_Verification_Record without implementation.
- **MCP_Server**: the read-only IncidentIQ MCP server in `backend/mcp_server/` (10 tools).
- **Demo_Snapshot**: a sanitized SQLite database file prepared for the public read-only demo.
- **Snapshot_Builder**: the script or command that produces the Demo_Snapshot from a source database.
- **Public_Demo_Mode**: `INCIDENTIQ_PUBLIC_DEMO=on` set on both the Backend and the Frontend_Proxy, which forces read-only behavior in `backend/app/readonly.py` and in the Frontend_Proxy.
- **Compose_Stack**: `docker-compose.yml` with `backend/Dockerfile` and `frontend/Dockerfile`.
- **Build_Log**: `docs/KIRO_BUILD_LOG.md`.
- **Demo_Script**: an updated `docs/DEMO_PLAN.md` describing a recording under three minutes.
- **Submission_Materials**: the README sections, Devpost text, Kiro-usage explanation, license and third-party notices needed for the GitHub repository and the hackathon form.
- **Stub_Run**: any run or benchmark whose model id is `protocol-stub` or that used the scripted test provider; evidence of mechanics only.

## Requirements

### Requirement 1: Verify the independent audit before acting on it

**User Story:** As the project owner, I want every audit finding checked against the current code and Git state, so that work is driven by confirmed problems rather than by an outside review taken on trust.

#### Acceptance Criteria

1. WHEN the Readiness_Workflow starts, THE Readiness_Workflow SHALL record the current Git commit, the `git status` summary and the presence of `docs/CODE_AUDIT_2026-11-29.md` as an untracked or tracked file in the Audit_Verification_Record.
2. THE Readiness_Workflow SHALL classify each numbered P0, P1 and P2 finding of the Audit_Report as confirmed, refuted, partially confirmed or not checkable, and SHALL cite the file and line, command output or commit that supports each classification.
3. WHEN the Audit_Report states a test count, THE Readiness_Workflow SHALL run `.venv/bin/python -m pytest -q` in `backend/`, `npm run typecheck` and `npm test` in `frontend/`, and SHALL record the actual counts next to the audit's counts.
4. WHEN an audit finding states that the deadline in `backend/app/investigator/runner.py` can be exceeded by pacing or 429 retries in `backend/app/investigator/openai_compatible.py`, THE Readiness_Workflow SHALL confirm or refute the finding with a test that uses a synthetic clock and scripted 429 responses before any code change is made for that finding.
5. IF an audit finding is refuted, THEN THE Readiness_Workflow SHALL record the refuting evidence and SHALL leave the related code unchanged.
6. THE Readiness_Workflow SHALL treat P0 findings 1 to 6 of the Audit_Report as the order of work for Phases 1 to 4 unless the Audit_Verification_Record refutes a finding.
7. THE Readiness_Workflow SHALL commit `docs/CODE_AUDIT_2026-11-29.md` to Git, identified in the commit message as an independent audit not written by Kiro.
8. WHILE the synthetic-clock and scripted-429 test of criterion 4 has not completed, THE Readiness_Workflow SHALL continue the P0 order of work of criterion 6.
9. THE Readiness_Workflow SHALL classify each Audit_Report finding as in scope when the finding blocks or affects the accuracy of the submission, and as a Deferred_Finding otherwise.
10. WHEN a finding is classified as a Deferred_Finding, THE Readiness_Workflow SHALL record the finding and the reason for deferral in the Audit_Verification_Record and SHALL leave the related code unchanged.

### Requirement 2: Confirm model availability and free capacity before any real request

**User Story:** As an AI engineer, I want the free model and the real daily allowance checked before spending requests, so that benchmarks start only when they can finish.

#### Acceptance Criteria

1. WHEN Phase 1 starts, THE Readiness_Workflow SHALL run the Model_Probe with `--capacity-only` and SHALL record the Free_Request_Allowance limit, used and remaining values in the Build_Log.
2. THE Readiness_Workflow SHALL report credentials only as variable names and value lengths, and SHALL keep the API key value, key label and key prefix out of command output, the Build_Log, commits, prompts and tool arguments.
3. WHEN the capacity check completes, THE Readiness_Workflow SHALL confirm through Catalog_Verification that the Primary_Model is listed, that every model and endpoint price is 0, and that the `tools` parameter is supported, and SHALL record the new verification id and endpoint snapshot names.
4. IF Catalog_Verification fails for the Primary_Model, THEN THE Readiness_Workflow SHALL stop Phase 1, report the failed checks to the User and leave the configured model unchanged.
5. WHEN Catalog_Verification passes, THE Readiness_Workflow SHALL run the full Model_Probe once and SHALL record the requested model, served model, finish reasons, token counts, cost, retries, latency and the counter before and after.
6. IF the Model_Probe reports a served model different from the Primary_Model or a cost above 0, THEN THE Readiness_Workflow SHALL stop Phase 1 and report the policy breach to the User.
7. THE Readiness_Workflow SHALL use the Primary_Model for every Phase 1 investigation and SHALL leave the comparison models out of Phase 1 benchmarks.
8. THE Readiness_Workflow SHALL use the limit, used and remaining values reported by the Model_Probe `--capacity-only` run for the currently configured key as the only inputs to capacity calculations.
9. THE Readiness_Workflow SHALL record the earlier 50-requests-per-day limit only as historical context and SHALL use that limit in no capacity calculation or schedule.
10. WHEN a set of real-model steps is planned, THE Readiness_Workflow SHALL compute the Request_Budget of those steps and SHALL record the probe and catalog requests, each benchmark's worst-case estimate, the reserve and the Remaining_Allowance in the Build_Log.
11. WHEN a benchmark is about to start, THE Readiness_Workflow SHALL re-run the Model_Probe with `--capacity-only` and SHALL use the new Remaining_Allowance, which includes the requests already used in the current UTC day.
12. THE Readiness_Workflow SHALL start a benchmark only when the Remaining_Allowance is at least the benchmark's worst-case estimate plus the reserve returned by `reserve_requests()`.
13. IF the Remaining_Allowance is below the Request_Budget of the benchmarks planned for the current day, THEN THE Readiness_Workflow SHALL compute a day-by-day schedule from the reported limit and the Submission_Deadline and SHALL report the schedule to the User.

### Requirement 3: Confirm prior real runs and evaluations are still persisted

**User Story:** As a reviewer, I want the four earlier real-model runs re-checked, so that the baseline and the demo rely on records that still exist.

#### Acceptance Criteria

1. WHEN Phase 1 starts, THE Readiness_Workflow SHALL read the runs `run_91facba9ace846cc`, `run_20c4dcca202346b1`, `run_075f00f749944826` and `run_b87a7666b55f48df` through the Backend read API and SHALL record status, model id, served models, agent version and step count for each.
2. THE Readiness_Workflow SHALL read the evaluations `eval_b52a6f535c8d4df1`, `eval_9b71e0d0efa64973`, `eval_19eee61b225e4c44`, `eval_b90fecb615914b6c`, `eval_b7ef4b6f82b044ff`, `eval_4cc339c0824d480b`, `eval_1c3c8de31cc04457` and `eval_5c4960599a0e4ad2`, and SHALL confirm the overall scores, failure codes and stored hashes match the values in the Build_Log entry of 2026-11-28.
3. IF any of those runs or evaluations is missing or differs from the Build_Log, THEN THE Readiness_Workflow SHALL report the difference to the User and SHALL leave the stored rows unchanged.
4. WHEN the persistence check runs, THE Readiness_Workflow SHALL create a backup copy of `backend/data/incidentiq.sqlite` using the SQLite backup API before any Phase 1 benchmark starts.

### Requirement 4: Run the paired controlled benchmark within the real allowance

**User Story:** As an AI engineer, I want comparable v1 and v2 benchmarks with the real model, so that the effect of v2 is measured rather than assumed.

#### Acceptance Criteria

1. THE Readiness_Workflow SHALL run the v1 benchmark before the v2 benchmark, each through `POST /api/benchmarks` with suite `controlled`, split `dev` and the Primary_Model.
2. WHEN a benchmark is requested, THE Capacity_Check SHALL refuse to start the benchmark unless the remaining Free_Request_Allowance is at least the worst-case estimate plus the reserve returned by `reserve_requests()`.
3. THE Readiness_Workflow SHALL keep `INCIDENTIQ_FREE_REQUEST_RESERVE` at or above its default of 10 for Phase 1 benchmarks.
4. IF the Capacity_Check refuses a benchmark, THEN THE Readiness_Workflow SHALL record the reported remaining and needed requests, SHALL report the earliest time the benchmark can run (after the 00:00 UTC reset) and SHALL wait for the User instead of retrying.
5. THE Readiness_Workflow SHALL run both benchmarks of the Paired_Benchmark against the same four Controlled_Dev_Suite incidents, the same Evaluator version and the same scoring config hash.
6. WHILE a benchmark is running, THE Readiness_Workflow SHALL leave the agent configuration files, the scoring config, the controlled manifests and the evidence files unchanged.
7. IF a benchmark ends with status `failed`, including aborts for `policy_violation` or `rate_limited`, THEN THE Readiness_Workflow SHALL record the abort reason and the per-case statuses and SHALL report the failure to the User without starting a replacement benchmark.
8. IF the endpoint snapshot names recorded for the v2 benchmark differ from those recorded for the v1 benchmark, THEN THE Readiness_Workflow SHALL report the snapshot change and SHALL treat the pair as not comparable.
9. THE Readiness_Workflow SHALL record the actual free-model requests used per benchmark, read from the Free_Request_Allowance before and after each benchmark.

### Requirement 5: Compare and inspect every case

**User Story:** As an SRE reviewing RCA reliability, I want each case compared and each trace inspected, so that I know what v2 changed, including on cases v1 got right.

#### Acceptance Criteria

1. WHEN both benchmarks have status `completed`, THE Readiness_Workflow SHALL fetch the Comparison through `GET /api/benchmarks/compare` and SHALL record the outcome of every case (improved, regressed, unchanged or incomparable).
2. THE Readiness_Workflow SHALL report, for each Abstention_Case, the answer status, whether a root cause was claimed, the root-cause accuracy and insufficient-evidence handling results, the critical failure codes and the overall score for v1 and v2.
3. THE Readiness_Workflow SHALL report, for each Preserved_Case, whether v2 kept root-cause accuracy at pass, and SHALL flag any Preserved_Case that v2 no longer diagnoses correctly as a regression.
4. THE Readiness_Workflow SHALL inspect the tool trace of every benchmark run and SHALL record per run the tool calls, tool errors, invented or invalid evidence ids requested, citation integrity result, timeouts, failure reason, served model, upstream provider, tokens in and out, duration and reported cost.
5. IF any benchmark run reports a cost above 0 or a served model other than the Primary_Model, THEN THE Readiness_Workflow SHALL report the run id as a policy breach.
6. THE Readiness_Workflow SHALL describe a Controlled_Dev_Suite result as a development-suite result, and SHALL state that v2 was written after failures on these cases, so a v2 gain on these cases does not show generalization.
7. THE Readiness_Workflow SHALL compute the Promotion_Guard reasons for v2 by calling `check_promotion` with the stored benchmarks and Comparison, without calling the Activation_Endpoint.

### Requirement 6: Stop and report before any promotion decision

**User Story:** As the project owner, I want Phase 1 to stop with the real v1 and v2 outcome, so that I decide on promotion with the evidence in front of me.

#### Acceptance Criteria

1. WHEN the Comparison and the Promotion_Guard reasons are recorded, THE Readiness_Workflow SHALL send the Phase1_Report to the User and SHALL wait for an explicit User decision before taking any promotion, rollback or version action.
2. THE Phase1_Report SHALL contain the benchmark ids, run ids, evaluation ids, per-case outcomes, Abstention_Case and Preserved_Case results, Promotion_Guard reasons, requests used, model id, model snapshot names, Evaluator version and scoring config hash.
3. THE Phase1_Report SHALL state the result as measured, including no change and regressions, without describing v2 as better unless the Comparison reports at least one improved case and zero regressed cases.
4. WHILE the User has not given a promotion decision, THE Readiness_Workflow SHALL leave the active investigator version at v1 and SHALL make no call to the Activation_Endpoint or to `POST /api/agent-versions/rollback`.
5. IF the Promotion_Guard returns any reason, THEN THE Readiness_Workflow SHALL report the reasons and SHALL make no forced activation, including activations with `force: true` or with a reason supplied only to pass `no_improvement_needs_reason`.
6. WHEN the User approves a promotion that the Promotion_Guard allows, THE Readiness_Workflow SHALL activate v2 only through the Activation_Endpoint and SHALL record the resulting version event kind in the Build_Log.
7. THE Readiness_Workflow SHALL treat the stop-and-report gate of criterion 1 as mandatory, with no step of this spec able to skip or replace the gate.
8. IF Phase 1 ends without a recorded Comparison, including after a capacity refusal, a failed benchmark or a pair marked not comparable, THEN THE Readiness_Workflow SHALL send the Phase1_Report with the steps that did not complete and SHALL wait for an explicit User decision.
9. WHILE the User has not given a promotion decision, THE Readiness_Workflow SHALL make no forced or override activation of any investigator version.
10. WHILE the User has not given a promotion decision, THE Readiness_Workflow SHALL leave every existing Versioned_Investigator_Config_File unchanged.
11. WHILE the User has not given a promotion decision, THE Readiness_Workflow SHALL add no new Versioned_Investigator_Config_File.
12. WHILE the User has not given a promotion decision, THE IncidentIQ SHALL keep v1 as the active investigator version.

### Requirement 7: Record Phase 1 accurately

**User Story:** As a hackathon judge, I want the benchmark record to match the stored data, so that the reported outcome can be reproduced.

#### Acceptance Criteria

1. WHEN Phase 1 ends, THE Readiness_Workflow SHALL append a Build_Log entry with the exact benchmark ids, evaluation ids, per-case scores and failure codes, regressions, guard reasons, requests used and commands run.
2. THE Build_Log entry SHALL mark each result as real-model, Stub_Run or not run.
3. IF a step of Phase 1 did not run, THEN THE Build_Log entry SHALL name the step and the reason it did not run.
4. WHEN the Build_Log entry is written, THE Readiness_Workflow SHALL create a Git commit containing the Build_Log entry and any code or test changes made in Phase 1.

### Requirement 8: Held-out PetShop subset

**User Story:** As an AI engineer, I want a small pinned PetShop held-out set, so that root-cause localization is measured on public cases that did not shape the prompts.

#### Acceptance Criteria

1. THE Readiness_Workflow SHALL define the Heldout_PetShop_Subset as an explicit list of upstream issue paths from the `test` split, fetched with `scripts/datasets/fetch_petshop.py` at commit `2e96f937c4c044b8b4aad03217592cd52e66db5d`, with the SHA-256 of every file recorded.
2. THE Readiness_Workflow SHALL size the Heldout_PetShop_Subset so that one v1 and one v2 benchmark of the subset fit the measured Free_Request_Allowance of one day including the reserve, or SHALL schedule the two benchmarks on separate days and report the schedule to the User.
3. WHEN the Heldout_PetShop_Subset is imported, THE Readiness_Workflow SHALL record the per-issue metric record counts and SHALL compare each count with the non-empty cells of the source `metrics.csv`.
4. THE Readiness_Workflow SHALL run the PetShop Paired_Benchmark with suite `petshop` and split `heldout`, with the same model, Evaluator version and scoring config hash for both versions.
5. IF the Capacity_Check refuses a PetShop benchmark, THEN THE Readiness_Workflow SHALL record the refusal and wait for the User.
6. IF the Capacity_Check refuses a PetShop benchmark while a Heldout_PetShop_Subset import is incomplete, THEN THE Readiness_Workflow SHALL discard the partial import progress and SHALL restart the import from the first issue on the next attempt.
7. THE Readiness_Workflow SHALL limit the discard of criterion 6 to records created by the incomplete Heldout_PetShop_Subset import and SHALL ask the User before deleting any other stored row.

### Requirement 9: Independently designed held-out controlled scenarios

**User Story:** As a reliability reviewer, I want new insufficient-evidence and healthy/transient cases that v2 was not tuned on, so that abstention behavior is tested on unseen evidence.

#### Acceptance Criteria

1. THE Readiness_Workflow SHALL add at least one insufficient-evidence scenario and at least one healthy or transient scenario as Heldout_Controlled_Cases with `kind` `controlled-synthetic`, `split` `heldout` and manifest `schema_version` 2.
2. THE Readiness_Workflow SHALL write the Heldout_Controlled_Cases from a written scenario description recorded before the evidence files, using services, message wording and failure shapes that differ from `case_002` and `case_004` and from the rules in `backend/agent_config/investigator.v2.system.md`.
3. THE Readiness_Workflow SHALL record in the Build_Log that the Heldout_Controlled_Cases are synthetic, who wrote them and that they were written after v2, so a reader can judge their independence.
4. WHEN a held-out manifest or case file is saved, THE Readiness_Workflow SHALL run `scripts/hooks/check.sh manifests` and SHALL fix every reported INVALID line.
5. WHEN the Heldout_Controlled_Cases are added, THE Benchmark_Service SHALL keep the Controlled_Dev_Suite case set for benchmarks started with suite `controlled` and split `dev`.
6. THE Readiness_Workflow SHALL run the held-out controlled Paired_Benchmark with suite `controlled` and split `heldout`, subject to the Capacity_Check.
7. IF the Remaining_Allowance is insufficient for a benchmark of the held-out controlled Paired_Benchmark, THEN THE Readiness_Workflow SHALL record the skipped or blocked benchmark in the Build_Log with the Remaining_Allowance, the needed requests and the capacity reason.

### Requirement 10: Keep labels isolated from the Investigator and MCP

**User Story:** As an AI engineer, I want ground truth to stay evaluator-only, so that a held-out score measures the investigator and not a leak.

#### Acceptance Criteria

1. THE IncidentIQ SHALL give the Investigator incident titles, file aliases, source metadata and evidence that contain no Label_Leak for every Heldout_PetShop_Subset and Heldout_Controlled_Cases incident.
2. WHEN a PetShop incident title or source metadata is built in `backend/app/datasets/petshop.py`, THE IncidentIQ SHALL derive the title and source metadata only from Observed_Symptom_Data and the dataset identifiers (scenario, upstream split, issue) and from no Label_Field.
3. THE Readiness_Workflow SHALL add a test that asserts no held-out manifest file name, incident id or title contains an expected-outcome word (`insufficient`, `healthy`, `false alarm`, `transient`, `root cause`) or text taken from a Label_Field, where text equal to Observed_Symptom_Data passes the test.
4. THE MCP_Server SHALL return evaluations of every case, whatever its split, without Label fields and without failure messages that state the case's expected outcome.
5. IF a test detects a Label_Leak, THEN THE Readiness_Workflow SHALL fix the leak source before running any held-out benchmark.
6. THE IncidentIQ SHALL keep `test_agent_config_and_prompt_contain_no_labels`, the `guard-label-leak` hook and `proposals.contains_label_text` passing for every agent config and proposal created in this spec.
7. THE Readiness_Workflow SHALL add a test that asserts, for every committed PetShop fixture, that the incident title and source metadata equal the values computed from Observed_Symptom_Data and the dataset identifiers alone.
8. THE Readiness_Workflow SHALL add a test that rebuilds every committed PetShop fixture with its Label_Fields replaced by different values and asserts that the title, source metadata and evidence stay identical.
9. WHEN the observed node of a PetShop case equals the case's root-cause component, THE Readiness_Workflow SHALL classify the node name in the title, source metadata and evidence as Observed_Symptom_Data and not as a Label_Leak.
10. THE Readiness_Workflow SHALL keep Observed_Symptom_Data in titles, source metadata and evidence as the source telemetry states it, without removing or rewriting the data to pass a leak test.
11. WHEN a Heldout_PetShop_Subset result is reported, THE Readiness_Workflow SHALL report the number of cases whose observed node equals the root-cause component as a documented property of the dataset.
12. THE Readiness_Workflow SHALL add a test that injects Label-derived text (a fault-type name, "root cause" wording or expected-outcome phrasing) into a title, source metadata or evidence record and asserts that the leak test reports a Label_Leak.
13. THE MCP_Server SHALL exclude every Indirect_Leak from the output of every tool for every case.
14. THE Readiness_Workflow SHALL add an MCP test that asserts no tool output for any case contains "expects", "expected", "expects none" or "should find no root cause".
15. THE Readiness_Workflow SHALL add an MCP test that asserts the words "healthy", "transient" and "insufficient" appear in tool output only inside verbatim evidence content or Investigator-produced answer text.
16. THE Readiness_Workflow SHALL add an MCP test that asserts every error and failure message in tool output is the fixed text for its error or failure code, with no wording taken from or chosen by the case's Label.
17. THE Readiness_Workflow SHALL add an MCP test that asserts every count and flag in tool output, other than evaluation metric values and scores, stays identical when a case's Label_Fields are replaced by different values.
18. THE Readiness_Workflow SHALL add an MCP test that asserts the result ordering of every list tool stays identical when the cases' Label_Fields are replaced by different values.
19. THE Readiness_Workflow SHALL add an MCP test that asserts labeled and unlabeled cases return the same set of field names from every tool.
20. THE Readiness_Workflow SHALL add an MCP test that asserts case ids, file names, titles and source metadata in tool output for held-out cases contain no expected-outcome word and no text taken from a Label_Field.
21. IF an existing Controlled_Dev_Suite incident id, title or file name hints at its expected outcome (for example `ctrl_insufficient` and `ctrl_healthy`), THEN THE Readiness_Workflow SHALL report the hint to the User before the Phase 1 benchmarks start.
22. WHEN an existing Controlled_Dev_Suite id hint is reported, THE Readiness_Workflow SHALL record the hint as a known Indirect_Leak in the Phase1_Report and SHALL leave the stored incident, run and evaluation rows unchanged.
23. WHERE an agent config or proposal created in this spec is used or merged before all three Gate_Checks have finished, THE Readiness_Workflow SHALL run the three Gate_Checks on that artifact retroactively.
24. IF a retroactive Gate_Check fails, THEN THE Readiness_Workflow SHALL record the failing check, the artifact and the affected run, benchmark and evaluation ids in the Build_Log.
25. IF a retroactive Gate_Check fails, THEN THE Readiness_Workflow SHALL mark every result produced with the artifact as invalid in the Build_Log and SHALL exclude those results from the Phase1_Report, promotion evidence and Submission_Materials.
26. THE Readiness_Workflow SHALL use a result produced with an artifact created in this spec in the Phase1_Report, promotion evidence or Submission_Materials only after all three Gate_Checks have passed for that artifact.
27. WHEN a result is marked invalid under criterion 25, THE Readiness_Workflow SHALL leave the stored run, evaluation and benchmark rows unchanged and SHALL record the invalidity only in the Build_Log and reports.
28. IF a retroactive Gate_Check fails, THEN THE Readiness_Workflow SHALL fix the leak source under criterion 5 before running any further held-out benchmark.
29. WHILE a case has split `heldout`, THE MCP_Server SHALL withhold every metric status and failure code that names an expected outcome or exists for only one expected outcome, including the `insufficient_evidence_handling` status and the `INSUFFICIENT_EVIDENCE` code.

### Requirement 11: Report suites separately

**User Story:** As a judge, I want controlled and PetShop results reported apart, so that results from different matching policies are not averaged together.

#### Acceptance Criteria

1. THE Readiness_Workflow SHALL report controlled dev, controlled held-out and PetShop held-out results in separate tables, each naming the matching policy (`keywords` or `component_only`) and the label source.
2. THE Readiness_Workflow SHALL report root-cause accuracy per suite separately from the overall process score.
3. THE Readiness_Workflow SHALL report the number of cases per suite with every result and SHALL describe results from fewer than 10 cases as small-sample results.
4. WHERE a suite has fewer than 10 cases, THE Readiness_Workflow SHALL report the full metric set for that suite together with a small-sample caveat.

### Requirement 12: Fix only proven regressions, each with a test

**User Story:** As the project owner, I want changes during the freeze limited to proven defects, so that working functionality is not put at risk.

#### Acceptance Criteria

1. WHEN a defect is found in Phases 1 to 4, THE Readiness_Workflow SHALL first write a test that fails on the current code and reproduces the defect, and SHALL change code only after that test fails as expected.
2. WHEN a fix is made, THE Readiness_Workflow SHALL run the backend test suite, the frontend typecheck and the Vitest suite, and SHALL record the counts in the Build_Log.
3. IF a fix changes evaluator, scoring, detection, graph or improvement code, THEN THE Readiness_Workflow SHALL run `scripts/hooks/check.sh evaluator` and SHALL keep metrics deterministic for identical inputs.
4. IF a fix would change a scoring weight, cap or threshold, THEN THE Readiness_Workflow SHALL create a new versioned scoring config file and SHALL leave `scoring.v1.json` unchanged.
5. WHERE a behavior change to the Investigator has been approved by the User after the Phase1_Report, THE Readiness_Workflow SHALL add a new versioned agent config pair and SHALL leave `investigator.v1.*` and `investigator.v2.*` unchanged.
6. THE Readiness_Workflow SHALL leave stored evaluations, proposal events and version events unmodified (append-only).

### Requirement 13: Sanitized demo snapshot

**User Story:** As a judge, I want a demo database with real saved investigations and their actual evaluations, so that I can inspect real results without a model key.

#### Acceptance Criteria

1. THE Snapshot_Builder SHALL produce the Demo_Snapshot from a source database using the SQLite backup API and SHALL leave the source database unchanged.
2. THE Snapshot_Builder SHALL keep the selected real-model runs with their steps, citations, evaluations, model metadata, run content hashes, scoring config hashes and label hashes byte-identical to the source rows.
3. THE Snapshot_Builder SHALL exclude incidents with provenance `user-upload`, `live-cloudwatch` or `live-opensearch`, and their evidence, runs, evaluations and notifications.
4. THE Snapshot_Builder SHALL exclude every row of `sources` and `source_syncs` and every stored credential, key, token, password environment-variable value and connector configuration.
5. WHEN the Demo_Snapshot is built, THE Snapshot_Builder SHALL scan the Demo_Snapshot for secret patterns (API key formats, AWS keys, private keys, bearer tokens) and SHALL fail if any match is found.
6. WHEN the Demo_Snapshot is built, THE Snapshot_Builder SHALL write a manifest listing the included incident, run, evaluation and benchmark ids, the source database checksum and the Demo_Snapshot checksum.
7. WHEN the Backend starts on the Demo_Snapshot, THE Backend SHALL return the same overall scores, failure codes and hashes for every included evaluation, and re-evaluating an included run SHALL produce identical metrics.
8. THE Snapshot_Builder SHALL be repeatable: running the Snapshot_Builder twice on the same source database SHALL produce Demo_Snapshot files with identical row content.
9. THE Readiness_Workflow SHALL keep the Demo_Snapshot file out of Git unless the User explicitly authorizes committing it (user-approved default, 2026-11-29).

### Requirement 14: Public read-only configuration

**User Story:** As a project owner, I want the public demo to be strictly read-only, so that anonymous visitors cannot write data or spend model requests.

#### Acceptance Criteria

1. WHILE Public_Demo_Mode is on, THE Backend SHALL refuse every request with a method other than GET, HEAD or OPTIONS with HTTP 403.
2. WHILE Public_Demo_Mode is on, THE Frontend_Proxy SHALL refuse every `/api/*` request with a method other than GET or HEAD before forwarding the request to the Backend.
3. THE Readiness_Workflow SHALL add a test that enumerates every non-GET route registered on the Backend and asserts HTTP 403 for each route while Public_Demo_Mode is on.
4. WHILE Public_Demo_Mode is on, THE IncidentIQ SHALL display saved incidents, evidence, investigations, evaluations, graphs and benchmarks with no model variables set.
5. WHILE Public_Demo_Mode is on, THE IncidentIQ SHALL label each saved real-model run with its model id and with wording that distinguishes a saved run from a live investigation.
6. WHILE Public_Demo_Mode is on, THE Backend SHALL keep the monitoring scheduler off and SHALL withhold held-out Labels outside the evaluation report.
7. THE Frontend_Proxy SHALL read the backend address only from the server-side `INCIDENTIQ_API_URL`, and the Readiness_Workflow SHALL confirm with a search that no `NEXT_PUBLIC_` variable holds a backend address or secret.

### Requirement 15: Docker secret access for credentialed environments

**User Story:** As an operator, I want the backend container to read its model secrets when credentials are needed, so that a credentialed environment works without weakening host file protections.

#### Acceptance Criteria

1. WHERE model credentials are provided to the Compose_Stack, THE Backend container SHALL read the mounted secrets file as its non-root user and SHALL report the model as configured in `/health`.
2. THE Readiness_Workflow SHALL resolve the secret-access problem recorded in `docs/DEPLOYMENT.md` without making the host secrets file readable by other host users and without running the Backend container as root.
3. IF the secrets file cannot be read, THEN THE Backend SHALL log the file name and error type without the file content and SHALL start without a model.
4. WHERE Public_Demo_Mode is on, THE Compose_Stack SHALL start with an empty or absent secrets file and no model or connector credentials.
5. WHERE Public_Demo_Mode is on, THE Readiness_Workflow SHALL start the Compose_Stack and SHALL confirm that the Backend and frontend containers are running.
6. WHILE the Compose_Stack runs with Public_Demo_Mode on, THE Readiness_Workflow SHALL confirm against the running containers that the container environments and mounted secrets file contain no model or connector credential, reporting variable names only.

### Requirement 16: Container startup, persistence and restart

**User Story:** As an operator, I want the full container stack verified, so that the demo behaves the same after a restart.

#### Acceptance Criteria

1. WHEN the Compose_Stack is started with Public_Demo_Mode on and the Demo_Snapshot mounted, THE Compose_Stack SHALL serve `/health` with `read_only: true` and the incident list through the frontend port on `127.0.0.1`.
2. WHEN the Compose_Stack is restarted, THE Backend SHALL serve the same incidents, runs, evaluations and scores as before the restart.
3. THE Readiness_Workflow SHALL record the `docker compose config`, build, start, restart and smoke-test commands and their results in `docs/DEPLOYMENT.md` and the Build_Log.
4. THE Readiness_Workflow SHALL pin the base images of `backend/Dockerfile` and `frontend/Dockerfile` by digest and SHALL re-run `npm audit --omit=dev` and `pip-audit -r backend/requirements.txt`, recording the results.

### Requirement 17: HTTPS deployment preparation with User approval

**User Story:** As the project owner, I want deployment instructions ready but no hosting started without my approval, so that I control cost and exposure.

#### Acceptance Criteria

1. THE Readiness_Workflow SHALL document in `docs/DEPLOYMENT.md` the steps, configuration and checks for serving the Compose_Stack behind HTTPS with Public_Demo_Mode on, including TLS, HSTS, GET/HEAD-only `/api/*`, a 1 MiB body limit and per-IP rate limiting.
2. THE Readiness_Workflow SHALL ask the User for explicit approval before creating any public deployment, cloud resource, domain, paid service or DNS change.
3. WHILE no public deployment has been made, THE Readiness_Workflow SHALL describe the deployment as prepared and not deployed in every document, including after the User has approved a deployment.
4. WHEN the User approves and a deployment is made, THE Readiness_Workflow SHALL verify the public URL with the read-only checks of Requirement 14 and record the results in the Build_Log.

### Requirement 18: MCP server registered and used in Kiro

**User Story:** As a hackathon judge, I want to see Kiro read real IncidentIQ data through MCP, so that the MCP integration is shown working rather than described.

#### Acceptance Criteria

1. THE Readiness_Workflow SHALL ask the User to create `.kiro/settings/mcp.json` from `backend/mcp_server/kiro-mcp.json`, or to approve the write, because agent writes to `.kiro/settings/` are denied by a workspace permission rule.
2. WHEN the MCP_Server is registered, THE Readiness_Workflow SHALL invoke at least `list_incidents`, `get_investigation`, `get_evaluation` and `compare_benchmarks` from Kiro against stored real-model records and SHALL record the tool names, arguments and a summary of each result in the Build_Log.
3. IF the MCP_Server does not connect in Kiro, THEN THE Readiness_Workflow SHALL record the error and SHALL describe MCP in submission documents as tested over stdio but not connected in Kiro.
4. THE MCP_Server SHALL keep its tool set read-only and SHALL exclude host command execution and write operations.

### Requirement 19: Hooks and custom agents verified

**User Story:** As a judge, I want each hook and custom agent shown working in Kiro, so that claimed Kiro usage is backed by observed behavior.

#### Acceptance Criteria

1. THE Readiness_Workflow SHALL record, for each of the four hooks in `.kiro/hooks/`, whether the hook was observed firing in Kiro in this spec, with the triggering action and the observed result.
2. WHEN a held-out manifest is saved, THE Readiness_Workflow SHALL record whether `validate-benchmark-manifests` fired.
3. WHEN a task of this spec is completed through the spec task workflow, THE Readiness_Workflow SHALL record whether `checks-after-spec-task` fired.
4. THE Readiness_Workflow SHALL invoke the read-only `reliability-reviewer` agent on the Phase 1 results before the Phase1_Report is sent, and SHALL include the agent's verdict in the Phase1_Report (user-approved default, 2026-11-29).
5. THE Readiness_Workflow SHALL record for each custom agent invoked the configured tools, the tools the agent reported using, the task and the outcome.
6. IF a hook or agent was not observed working, THEN THE Readiness_Workflow SHALL state that in the Build_Log and in the Submission_Materials.
7. IF the Build_Log and the Submission_Materials disagree on whether a hook or agent was observed working, THEN THE Readiness_Workflow SHALL treat the disagreement as a failure and SHALL update both documents to agree before starting the next task.

### Requirement 20: Evidence of Kiro's contribution

**User Story:** As a judge, I want an accurate account of what Kiro did, so that I can assess Kiro usage without overstated claims.

#### Acceptance Criteria

1. THE Readiness_Workflow SHALL produce a Kiro-usage summary that lists the specs, steering files, hooks, custom agents and MCP tools with links to their files and to the Build_Log entries that show their use.
2. THE Kiro-usage summary SHALL state which parts were written by other tools, including the ChatGPT-authored scaffold and the independent Audit_Report.
3. THE Kiro-usage summary SHALL distinguish features observed working in Kiro from features tested only outside Kiro.
4. WHERE a Kiro feature was observed working in Kiro for some sub-cases and tested only outside Kiro for others, THE Kiro-usage summary SHALL list the feature under both categories with a scope note naming the sub-cases in each.

### Requirement 21: Correct README and ROADMAP

**User Story:** As a reader of the repository, I want the status documents to match the recorded facts, so that I am not misled in either direction.

#### Acceptance Criteria

1. THE Readiness_Workflow SHALL update `README.md`, `docs/ROADMAP.md` and `docs/DEMO_PLAN.md` to state that four real-model v1 investigations of the Controlled_Dev_Suite were run and evaluated on 2026-11-28, and SHALL remove the statements that no real-model investigation exists.
2. THE updated documents SHALL keep real-model runs, Stub_Runs and benchmarks that have not run in separate, labeled statements.
3. THE updated documents SHALL state the Phase 1 outcome exactly as the Phase1_Report records it, or SHALL state that the v1 and v2 benchmark has not run.
4. THE updated documents SHALL keep the limits already recorded: live CloudWatch and OpenSearch unverified, authentication absent, and hosting not done unless approved and verified.
5. THE updated `docs/ROADMAP.md` SHALL keep all twelve modules and milestones M0 to M6.

### Requirement 22: Demo script under three minutes

**User Story:** As a presenter, I want a timed script that uses only real screens and data, so that the video shows the working product truthfully.

#### Acceptance Criteria

1. THE Demo_Script SHALL cover incident detection, an evidence-grounded investigation, independent evaluation, a Kiro improvement task and a reproducible version comparison within a total of 2 minutes 50 seconds.
2. THE Demo_Script SHALL use the saved real-model runs for the investigation and evaluation segments and SHALL name the model and run ids shown.
3. THE Demo_Script SHALL take the Kiro improvement task from a Real_Model_Proposal, and SHALL state that v2 itself was written from the Stub_Derived_Proposal.
4. THE Demo_Script SHALL show the version comparison from the Phase 1 benchmarks if both completed, or SHALL show the guard refusing a Stub_Run comparison with narration saying so.
5. THE Demo_Script SHALL require any Stub_Run on screen to show its `protocol-stub` label and SHALL include narration identifying it as a test double.
6. IF the two Phase 1 benchmarks did not both complete, THEN THE Demo_Script SHALL show only the guard refusing the Stub_Run comparison and SHALL show no benchmark-based comparison on screen.

### Requirement 23: GitHub and submission materials

**User Story:** As the project owner, I want the repository and form text ready, so that the submission meets the hackathon rules.

#### Acceptance Criteria

1. THE Submission_Materials SHALL include setup instructions, the open-source license, `THIRD_PARTY_NOTICES.md` with PetShop CC-BY-4.0 and Loghub attribution, the Kiro-usage summary and the Frankenstein category rationale.
2. THE Readiness_Workflow SHALL confirm that the `.kiro/` directory is at the repository root and tracked in Git.
3. WHEN the Submission_Materials are prepared, THE Readiness_Workflow SHALL scan the Git-tracked files for secrets and SHALL confirm that `backend/.env`, `.env.compose` files and SQLite databases are not tracked.
4. THE Readiness_Workflow SHALL ask the User before pushing to a remote, making the repository public or submitting any form.

### Requirement 24: Freeze, safety and authorization

**User Story:** As the project owner, I want freeze-time work to be small, reversible and approved where it matters, so that the submission is not put at risk.

#### Acceptance Criteria

1. THE Readiness_Workflow SHALL limit changes to fixes, tests, scripts, configuration and documentation within the existing module structure, and SHALL add no new framework or new product module beyond the twelve modules of `docs/ROADMAP.md`.
2. THE Readiness_Workflow SHALL create a Git commit at the end of each phase with a message naming the phase and SHALL tag the commit before Phase 1 benchmarks and before Phase 3 container changes.
3. THE Readiness_Workflow SHALL ask the User before destructive actions, including deleting databases, rewriting Git history, deleting stored rows or removing files outside this spec's changes.
4. THE Readiness_Workflow SHALL ask the User before any paid resource or paid model use, and SHALL keep `INCIDENTIQ_MODEL_POLICY` at `free_only`.
5. THE Readiness_Workflow SHALL ask the User before changing file permissions on secret files, workspace permission rules or Kiro settings.
6. THE Readiness_Workflow SHALL record model, provider, agent config version, tool actions, timings and errors for every real-model run made in this spec through the existing run records.
7. THE Readiness_Workflow SHALL keep the mandatory tests for parsers, evidence references, duplicate detection and deterministic evaluator logic passing after every phase.
8. IF the Git tag for the commit before Phase 3 container changes does not exist, THEN THE Readiness_Workflow SHALL block every Phase 3 container change until the tag is created.
9. WHEN a phase ends, THE Readiness_Workflow SHALL run the full existing test suite (backend `pytest`, frontend `npm run typecheck`, `npm test` and `npm run e2e`) and SHALL record the counts in the Build_Log.
10. IF any existing test fails at the end of a phase, THEN THE Readiness_Workflow SHALL fix the failure under Requirement 12 before creating the phase commit.
11. THE Readiness_Workflow SHALL preserve all existing working code and tests, and SHALL ask the User before deleting, skipping or weakening an existing test.

### Requirement 25: Proposal provenance

**User Story:** As a judge, I want the origin of every improvement proposal stated accurately, so that a proposal built from a test double is not presented as evidence from a real model.

#### Acceptance Criteria

1. THE Readiness_Workflow SHALL describe the Stub_Derived_Proposal in the Build_Log, `README.md`, the Demo_Script and the Submission_Materials as created from a Stub_Run and stored only in the deleted `/tmp/iq_m4demo` database.
2. THE Readiness_Workflow SHALL describe v2 in every document as written from the Stub_Derived_Proposal.
3. WHEN a Real_Model_Proposal is created, THE Readiness_Workflow SHALL record the proposal id, the source run id, the source evaluation id and the model id in the Build_Log.
4. THE Readiness_Workflow SHALL keep statements about the Stub_Derived_Proposal and statements about Real_Model_Proposals separate and labeled in every document.
5. IF a document presents the Stub_Derived_Proposal or v2 as derived from a real-model evaluation, THEN THE Readiness_Workflow SHALL correct the document before the next commit.

### Requirement 26: Delivery deadline and priority

**User Story:** As the project owner, I want the work ordered by its value to the submission, so that the real comparison and the submission blockers are finished before the deadline.

#### Acceptance Criteria

1. THE Readiness_Workflow SHALL plan every phase to complete before the Submission_Deadline of 4 December 2026.
2. THE Readiness_Workflow SHALL complete Phase 1 and the Submission_Blockers before work that is not a Submission_Blocker in Phases 2 to 4.
3. WHILE a benchmark waits for the daily Free_Request_Allowance reset, THE Readiness_Workflow SHALL continue with Submission_Blockers that need no model requests.
4. IF a planned task cannot complete before the Submission_Deadline, THEN THE Readiness_Workflow SHALL report the task to the User and SHALL record the task as deferred in the Build_Log.
5. IF the measured Free_Request_Allowance cannot fit a planned benchmark before the Submission_Deadline, THEN THE Readiness_Workflow SHALL record the benchmark as not run with the capacity reason in the Build_Log and in every document that reports results.
