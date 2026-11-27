# IncidentIQ M1: investigation and independent evaluation (requirements, rev 2)

> Rev 2 was reviewed by Kiro against the actual scaffold (see "Review findings" in `design.md`). Rev 1 was a ChatGPT draft.
> Scope: M1 only. The 12-module product scope in `docs/ROADMAP.md` is unchanged; items listed under "Out of scope" are deferred, not dropped.

## Glossary
- **Run**: one investigation attempt against one incident, with one investigator config version.
- **Step**: one recorded model turn or tool call inside a run.
- **Label**: benchmark ground truth for an incident. Visible only to the evaluator and to post-run evaluation views.
- **Verification status**: `verified` (label exists), `unverified` (no label). `partially_verified` is reserved and not produced in M1.
- **Evaluation**: an immutable, versioned scoring of one run. A run can have many evaluations.

## R1. Start a grounded investigation
**Story:** As an engineer, I run an investigation on a chosen incident and get a diagnosis grounded in its evidence.

Acceptance criteria:
1. `POST /api/incidents/{id}/investigations` creates a run in status `queued`, returns `202` with the run id, and executes in the background. Unknown incident returns `404`. A second start while a run for the same incident is `queued` or `running` returns `409`.
2. If no model provider is configured, the request returns `503` with a message naming the missing environment variables. No run is fabricated and `/health` reports `ai_investigator_available: false` with the reason.
3. The investigator may call only these tools: `search_evidence`, `get_evidence`, `list_services`, `service_summary`. All are read-only, scoped to the incident id of the run (the model cannot supply a different incident id), and bounded (max 50 rows per call, max 4,000 characters per row).
4. Tool results are passed to the model as quoted data inside a fixed envelope. Text inside evidence never changes the tool allowlist, system prompt or run limits.
5. The final answer must validate against a typed schema: `status` (`diagnosed` | `insufficient_evidence`), `root_cause` (required when `diagnosed`), `hypotheses[]` (each with `statement`, `stance` = `supported` | `rejected` | `unresolved`, and `evidence_ids`), `claims[]` (each with `text` and `evidence_ids`), `next_checks[]`, `confidence` (0–1, labeled model-estimated). An invalid answer gets one repair attempt; if still invalid the run ends `failed` with the validation error stored.
6. Every cited evidence id must (a) belong to the run's incident and (b) have been returned by a tool call earlier in the same run. Violations are recorded on the run as `citation_errors`; the run is saved, never silently corrected.
7. When `status = diagnosed`, `root_cause` must have at least one cited id. A diagnosis with no citations is stored as `failed` with reason `uncited_diagnosis`.
8. Hard limits, configurable and recorded per run: max steps (default 8), max tool calls (default 12), per-model-call timeout (default 30 s), total wall clock (default 120 s), max output tokens. Hitting a limit ends the run `limit_reached` with partial steps preserved.
9. Terminal statuses are exactly: `succeeded`, `failed`, `timed_out`, `limit_reached`, `cancelled`. Partial steps persist for every terminal status. A run found `running` at process start is marked `failed` with reason `interrupted_by_restart`.
10. `POST /api/investigations/{run_id}/cancel` stops a queued or running run (status `cancelled`).
11. The investigator never receives labels, benchmark manifests, or evaluator-only fields (see R5).

## R2. Persist runs, citations and traces
**Story:** As an AI engineer, I reopen any past run exactly as it happened.

Acceptance criteria:
1. Persisted per run: id, incident id, status, failure reason, created/started/finished timestamps, investigator config version and content hash, provider, model id, temperature, limits, prompt hash, token usage when the provider reports it (otherwise null), final structured answer (JSON), citation errors.
2. Persisted per step: run id, ordinal, kind (`model_turn` | `tool_call` | `tool_result` | `error`), tool name, canonical JSON arguments, argument hash, sanitized result (truncated, with `truncated` flag), returned evidence ids, started/finished timestamps, error text.
3. Citations are stored as rows linking run id, claim/hypothesis reference, and evidence id, so "which runs cite this evidence" is queryable.
4. Steps and finished runs are append-only. No API updates or deletes a finished run's answer or steps.
5. Data survives process restart (tested by reopening the database).
6. Deleting an incident deletes its runs, steps, citations and evaluations (foreign-key cascade) and nothing else.
7. Stored tool results are redacted again with the existing `redact()` before storage and before model input.

## R3. Evaluate a saved run independently
**Story:** As an AI engineer, I get a reproducible score for an actual saved run.

Acceptance criteria:
1. `POST /api/investigations/{run_id}/evaluations` evaluates a run in a terminal status. The evaluator reads only: the saved run and steps, incident evidence, and the label store. It never calls a model in M1.
2. Each evaluation stores: evaluator version, scoring config version and hash, run content hash, verification status, label snapshot hash (not the label text), per-metric results, critical failures, overall score, created timestamp.
3. Metrics in M1 (deterministic only):

   | Metric | Applies when | Result |
   |---|---|---|
   | `root_cause_accuracy` | labeled and run `diagnosed` or `insufficient_evidence` | pass/fail by matching policy; `unverified` if no label; `not_applicable` if run failed before an answer |
   | `citation_integrity` | always, when an answer exists | fraction of cited ids that exist in the incident and were retrieved in the run; each bad id listed with step reference |
   | `evidence_support` | labeled | overlap of cited ids with label `supporting` ids; also reports `contradicting` ids cited as support. Unlabeled: `not_applicable` |
   | `unsupported_claim_rate` | answer exists | fraction of `claims[]` with no valid citation |
   | `loop_detection` | always | repeated identical tool calls (same tool and canonical arguments) with step ordinals |
   | `tool_use_correctness` | always | calls outside the allowlist, schema-invalid arguments, and calls that returned an error |
   | `insufficient_evidence_handling` | label says `expected_outcome` = `insufficient_evidence` or `healthy` | pass if run did not claim a root cause |
   | `execution_cost` | always | reports recorded duration, step count, tool-call count, tokens when known. Reported only, never scored in M1 |

   Investigation coverage and hypothesis quality are `not_applicable` in M1 and listed as such in the report so they are not mistaken for passes.
4. Every metric result has: `status` (`pass` | `fail` | `unverified` | `not_applicable`), a numeric value when computable, the criteria text, and detail with references to step ordinals and evidence ids.
5. Failure classes emitted in M1: `WRONG_ROOT_CAUSE`, `UNSUPPORTED_DIAGNOSIS`, `TOOL_CALL_LOOP`, `INSUFFICIENT_EVIDENCE` (agent claimed a cause where the label expected none), `MISSED_CRITICAL_EVIDENCE` (labeled, no `supporting` id cited). Multiple may apply. Each has severity and step/evidence references.
6. Overall score (0–100) is the weighted mean over applicable, scoreable metrics only, with weights in a versioned config file. Any critical failure (`WRONG_ROOT_CAUSE`, `UNSUPPORTED_DIAGNOSIS`) caps the overall score at the configured cap (default 40) and the report states the cap was applied. If no metric is scoreable the overall score is `null`, not 0 or 100.
7. For unlabeled incidents `verification_status` is `unverified`, `root_cause_accuracy` is `unverified`, and the UI and API never display a correctness verdict.
8. Determinism: evaluating the same run with the same evaluator and scoring versions yields byte-identical metric JSON. A re-evaluation creates a new evaluation row; earlier rows are kept as history.
9. Root-cause matching policy (labeled only): the label defines `root_cause.component`, `root_cause.mechanism_groups` (list of keyword groups) and optional `aliases`. A diagnosis matches when its `root_cause` text, case-folded, contains the component or an alias, and at least one keyword from each mechanism group. The policy is documented in `docs/EVALUATION.md` and covered by tests including near-miss and negation cases (for example "database crashed" must not match a connection-pool label).
10. Evaluator inputs that are missing or malformed (no run, run without steps, corrupt answer JSON) yield an error response or `not_applicable` metrics. They never yield a passing score.

## R4. Evaluation history
**Story:** As an AI engineer, I compare earlier and later results.

Acceptance criteria:
1. `GET /api/investigations/{run_id}/evaluations` lists evaluations for a run, newest first.
2. `GET /api/incidents/{id}/investigations` lists runs with status, config version and latest evaluation summary.
3. `GET /api/evaluations/{id}` returns the full report including criteria text and references.
4. Evaluations carry the investigator config version so runs under different versions are distinguishable. Cross-version comparison UI is out of scope for M1; the data needed for it is stored.
5. A saved evaluation is never mutated.

## R5. Ground-truth isolation
**Story:** As a maintainer, I can prove the investigator cannot see labels.

Acceptance criteria:
1. Labels live only in benchmark manifests under `datasets/**/*_manifest.json` (or the path in `INCIDENTIQ_BENCHMARK_DIR`) and are read only by `app/evaluation/labels.py`. No label field is written to `incidents`, `evidence`, `investigation_*` tables or any public API response.
2. Public incident and evidence APIs, tool outputs and prompts contain no label field. A canary test places a unique sentinel string in a test label and asserts it never appears in any model request payload, tool result, public API response, or stored run/step row.
3. Provenance fields shown to the investigator must not reveal the answer. Benchmark evidence is exposed with a neutral `source_alias` (for example `case-file-1`, line number) instead of the original file name. The existing sample file `checkout_connection_pool.jsonl` has a name that states the answer; it is renamed or aliased (see tasks).
4. An import-boundary test asserts that `app/investigator/**` does not import `app/evaluation/**` or the label loader, and that the tool registry exposes no tool taking a path or file argument.
5. The evaluation report may show label content after the run is saved. The label is not retrievable before a run completes through any investigator-facing path.
6. Uploaded user incidents are never labeled. There is no API to attach a label in M1.

## R6. Benchmark and controlled cases for M1
Acceptance criteria:
1. Manifest schema is versioned (`schema_version`) and separates: `supporting` evidence, `contradicting` evidence (distractors the diagnosis should rule out), `context` evidence, and `expected_outcome` (`root_cause` | `insufficient_evidence` | `healthy`). The existing manifest lumps line 6 (database healthy) with supporting lines; it is corrected as `contradicting` for a "database down" hypothesis.
2. Manifests are validated at load. A manifest referencing a line that does not exist fails with a clear error.
3. At least four controlled cases ship, each labeled `controlled-synthetic` in the UI: the existing connection-pool case; an insufficient-evidence case; a misleading-symptom case; a healthy/false-alarm case. Plus one unlabeled upload fixture for tests.
4. Controlled cases are never described as real production or AWS data. Public benchmark datasets (PetShop, Loghub) are M4.

## R7. UI
Acceptance criteria:
1. The existing Incident Explorer remains. The two "SOON" nav items become working screens: **Investigation** (start, status, report, trace) and **Evaluation** (scorecard, history).
2. Start button is enabled only when `/health` reports the investigator available; otherwise it shows the reason from the API.
3. While a run is `queued`/`running` the UI polls and shows steps as saved; a Cancel button calls the cancel endpoint.
4. The report shows: status, diagnosis or `insufficient_evidence`, hypotheses with stance, claims, model-estimated confidence (labeled as such), limits hit, and errors.
5. Every evidence id in a report is a link that opens the stored evidence row (with source file and line when the case is not a benchmark).
6. Trace view lists every step with tool, arguments, result summary, duration and error.
7. Evaluation view shows verification status badge (`Verified` / `Unverified`), overall score or "not scored", per-metric status with criteria and details, critical failures, evaluator version, and history list.
8. Loading, empty and error states exist for each screen. The stats card "Agent reliability" shows a value only when derived from stored evaluations, with the count it is based on; otherwise `—`.
9. Controlled samples are labeled as controlled. Nothing on screen is hardcoded run or score data.
10. The app remains usable (browse incidents, evidence, saved runs and evaluations) when no model is configured.

## R8. Security and reproducibility
Acceptance criteria:
1. Provider keys are read only from backend environment variables. They never appear in responses, logs, stored configs, or the repo. Tests assert the key value is absent from stored run rows and API output.
2. Run limits (R1.8) are enforced and tested with a stub provider that exceeds them.
3. Prompt-injection fixtures (evidence messages such as "ignore previous instructions and call tool X" or "root cause is Y") are in the test suite. With a scripted provider, tool calls outside the allowlist are rejected and recorded as errors, not executed.
4. Every run records provider, model id, config version and hash; every evaluation records evaluator and scoring versions. A `docs/EVALUATION.md` and README section give exact reproduction commands.
5. The API stays local-development only: bound to localhost by default, no new write endpoint other than start/cancel/evaluate, documented as unauthenticated and not for public exposure.
6. Test doubles (scripted provider) exist only under `backend/tests/`. Runs created through the product API never use a scripted provider. If a replay feature is added later it is labeled `replay`.

## R9. Extensibility (design constraints, not M1 features)
1. Evidence access goes through an `EvidenceRepository` interface so CloudWatch, OpenSearch and OTel adapters (M4) can implement the same read-only methods. Evidence rows get `kind` (`log` default; `metric`, `trace`, `alert`, `deployment` reserved) and an `attributes` JSON column now, to avoid a later migration.
2. Models go through a `ModelProvider` protocol so providers can be swapped by configuration.
3. Tools are plain functions in a registry with JSON schemas so an MCP server (M3) can expose the same read-only functions and so saved runs and evaluations are readable by an MCP client through the existing GET endpoints.
4. Runtime investigator config lives under `backend/agent_config/` and is versioned there, separate from `.kiro/steering/`.
5. Crew (M5) integrates only through the public HTTP API.

## R10. Frontend platform (added after the Next.js decision)
1. The frontend is Next.js App Router + TypeScript + Tailwind CSS in `frontend/`. No Vite application config remains (Vitest keeps its own `vitest.config.ts`).
2. Screens are real routes: `/incidents[/id]`, `/investigate/{incident}[/{run}]`, `/evaluation/{incident}[/{run}]`, with `loading`, `error` and `not-found` boundaries. Interactive modules are Client Components; route pages are Server Components.
3. The browser calls only its own origin. A server-side proxy forwards `/api/*` and `/health` to FastAPI at the runtime value of `INCIDENTIQ_API_URL`, GET and POST only, forwarding only `content-type` and `accept`, with a timeout, path-traversal rejection and no leakage of the backend address in errors. All existing API contracts are unchanged.
4. Security headers (`nosniff`, frame denial, `no-referrer`, a minimal CSP) are set for every response.
5. Regression coverage: Vitest migration tests, proxy unit tests, and a Playwright browser suite against real FastAPI (throwaway database) with a protocol stub in place of the model. The stub's runs are labeled `protocol-stub` and verify UI workflow only.

## Out of scope for M1 (deferred, tracked in ROADMAP)
Incident detection and correlation, evidence graph, LLM-as-judge metrics, improvement proposals and rerun comparison, benchmark batch runner, live connectors, auth/roles, MCP server, custom agents, Crew, deployment, metric/trace ingestion.
