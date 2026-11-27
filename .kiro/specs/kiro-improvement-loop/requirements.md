# IncidentIQ M4: Kiro integration and the evaluator-to-Kiro improvement loop

Implements product-vision module 6 (Kiro improvement and regression loop) and the Kiro parts of module 10 (MCP, hooks, scoped steering, custom agents). Builds on M1 (runs, evaluations), M2 and M3.

## Principles
- Runtime investigator behavior changes only through **versioned files** in `backend/agent_config/` that a developer (with Kiro) writes and reviews. Kiro steering never changes the running investigator.
- An improvement counts only when a **benchmark rerun** measures it. Results come from saved runs and saved evaluations; nothing is computed from proposals or intentions.
- Failed and rejected improvements are kept. Rollback is always possible and recorded.
- Proposals and MCP output never contain ground-truth label text, so the development loop does not tune the investigator on the answers. Evaluation failure codes, metric statuses, step numbers and evidence ids are allowed.

## R1. Agent versions
1. Every `investigator.<version>.json` in `backend/agent_config/` is a version. The API lists versions with config hash, prompt hash, limits, tool list, whether the files parse, and which version is active.
2. The active version is persisted (default `v1`, or `INCIDENTIQ_AGENT_CONFIG_VERSION` on first start) and used for new investigations. Every run already records its version and hashes (M1).
3. Activation and rollback append to an append-only version history with actor, reason and the benchmark ids used.

## R2. Improvement proposals
1. `POST /api/evaluations/{id}/proposals` creates a proposal from an evaluation that has at least one failure. `422` otherwise.
2. A proposal states: source run, evaluation and agent version; failure codes; the observed weakness; the trace steps and evidence ids involved (from the evaluation's failure references); a suspected reason explicitly marked as a hypothesis; the proposed behavior change; target files (`backend/agent_config/investigator.<next>.system.md` and the config JSON); regression cases (the failing incident plus every labeled benchmark case); status.
3. Proposal text is produced by deterministic templates per failure code (`generator_version` recorded). It is labeled "templated suggestion", not presented as AI-generated analysis.
4. `GET /api/proposals/{id}/kiro-task` returns a Markdown task for Kiro with the context above and acceptance criteria (create a new version file, run the benchmark, compare against the active version, no regressions).
5. Status: `pending` to `applied` (requires an existing agent version different from the source version) or `rejected` (requires a reason); `applied` to `rolled_back` (automatic when its version is rolled back, or manual). Every change is recorded in an append-only proposal history.

## R3. Benchmark reruns and comparison
1. `POST /api/benchmarks` with `agent_version` runs a fresh investigation with that version on every labeled case, then evaluates each finished run. It needs a configured model provider (`503` otherwise, no runs are fabricated). Cases whose incident already has an active run are recorded as `skipped` with the reason.
2. A benchmark run stores its version and config hash, case list, per-case run and evaluation ids, status and errors. It is visible while running.
3. `GET /api/benchmarks/compare?baseline=&candidate=` compares two completed benchmarks case by case: score, verification, root-cause accuracy, failure codes. Each case is `improved`, `regressed`, `unchanged` or `incomparable` (missing on one side, no score). Regression: accuracy pass to fail, a new critical failure code, or a score drop of at least 5 points. The comparison warns when evaluator version or scoring hash differ.
4. Comparisons are computed from stored evaluations on request; they are not stored as numbers that could drift.

## R4. Promotion guard and rollback
1. `POST /api/agent-versions/{version}/activate` with `baseline_benchmark_id`, `candidate_benchmark_id` and optional `reason`. Blocked (`409`, reasons listed, `promotion_blocked` event recorded) when: either benchmark is missing, not completed or for the wrong version; the baseline is not for the currently active version; any case regressed. When no case improved, activation needs a non-empty `reason` stating why.
2. `force` with a `reason` overrides a block; it is recorded as forced.
3. `POST /api/agent-versions/rollback` re-activates the previously active version (from the history) without a guard, records it, and marks proposals applied to the rolled-back version as `rolled_back`.

## R5. Regression failures
`GET /api/regressions` lists evaluations with critical failures (newest first, with run, version and incident) and regressed cases from the latest comparison between consecutive benchmarks. Failures stay listed after a fix so they remain regression cases.

## R6. MCP server
A stdio MCP server (`backend/mcp_server/`) registered in `.kiro/settings/mcp.json` exposes read-only tools: `list_incidents`, `get_incident`, `search_evidence`, `get_investigation`, `get_evaluation`, `list_regression_failures`, `list_proposals`, `get_proposal` (with the Kiro task), `list_agent_versions`, `compare_benchmarks`. No tool writes, executes commands, reads files outside the database, or returns label text. Output sizes are bounded.

## R7. Kiro development workflow artifacts
1. Hooks (`.kiro/hooks/`): run backend tests after a spec task completes; run evaluator and detection tests when evaluator, scoring, detection or graph code is saved; validate benchmark manifests when they change; block edits that would put label access into investigator code or runtime agent config.
2. Scoped steering (`.kiro/steering/`, `fileMatch`) for investigator, evaluator, detection/graph and frontend code.
3. Custom development agents: investigator engineer, evaluation engineer, reliability reviewer.
4. Hook commands are scripts in `scripts/` with tests, so they can be verified outside the IDE.

## R8. UI
An Improvement screen with agent versions (active, hashes, run benchmark, activate with guard messages, rollback), proposals (detail, evidence chips, Kiro task, apply or reject), benchmarks (status, per-case results) and a comparison view. The Evaluation Lab offers "Create improvement proposal" for evaluations with failures.

## R9. Honesty requirements
- No improvement is claimed unless a comparison of two completed benchmarks shows it.
- Benchmarks run with the E2E protocol stub show model id `protocol-stub`; their comparisons verify mechanics only.
- Without model credentials, the real before-and-after measurement is pending and is reported as pending.

## Deferred
Held-out benchmark split (needs more labeled cases), PetShop/Loghub cases, Crew companion, CI execution of hooks, automatic proposal application.
