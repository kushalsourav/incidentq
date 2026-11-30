# How Kiro was used in IncidentIQ

Task 15.4. Written 2026-11-30 under the owner instruction "write code, config and docs only": no test, benchmark, model call or MCP tool call was run to produce this file.

**Rule for this document.** A claim is made only if [`KIRO_BUILD_LOG.md`](KIRO_BUILD_LOG.md) (the "Log") records it. Entries are cited by heading and date. "Observed in Kiro" means the Log records Kiro itself running, blocking, firing or answering. A script that was run by hand, or a test that was run in a shell, is "tested outside Kiro", even when a Kiro agent typed the command. Anything the Log does not record is listed as "Not verified".

## 1. What other tools wrote

- **ChatGPT:** the starter scaffold (ingestion, SQLite store, basic UI) and the first draft (rev 1) of the M1 spec. Source: Log, "2026-11-27: Spec review of the M1 vertical slice" (authorship note).
- **Independent audit:** [`CODE_AUDIT_2026-11-29.md`](CODE_AUDIT_2026-11-29.md) was written outside Kiro. The Log treats it as a review to verify, not as proof ("2026-11-29: Audit_Verification_Record").
- **Everything else** in the repository was written in Kiro sessions according to the Log: the specs (rev 2 of M1 and the other five), the backend, the frontend, the evaluator, the MCP server, the hooks and their scripts, the custom agents, the benchmark cases, the v2 and v3 investigator configs, the documents.
- Kiro's own `custom-agent-creator` sub-agent created the three custom agent files (Log, "2026-11-27: Phase 5, M4 Kiro integration …").

## 2. Specs (6), in `.kiro/specs/`

Each directory holds `requirements.md`, `design.md` and `tasks.md`.

| Spec | Covers | Evidence of use in the Log |
|---|---|---|
| [`incident-investigation-vertical-slice`](../.kiro/specs/incident-investigation-vertical-slice/) | M1: runtime investigator with read-only tools, citations, independent evaluator, persistence | "Spec review of the M1 vertical slice" (rev 2, 2026-11-27); "M1 vertical slice implementation (tasks 1 to 7, 9)" |
| [`incident-detection-and-correlation`](../.kiro/specs/incident-detection-and-correlation/) | M2: deterministic detection, correlation, incident management, time series | "Phase 3, M2 detection, correlation, incident management and time series" |
| [`evidence-graph-and-explorer`](../.kiro/specs/evidence-graph-and-explorer/) | M3: evidence graph, dependencies, timeline, hypothesis explorer | "Phase 4, M3 evidence graph …" |
| [`kiro-improvement-loop`](../.kiro/specs/kiro-improvement-loop/) | M4: versions, benchmarks, proposals, promotion guard, MCP, hooks, steering, custom agents | "Phase 5, M4 Kiro integration and the evaluator-to-Kiro improvement loop" |
| [`observability-data-and-integrations`](../.kiro/specs/observability-data-and-integrations/) | M5: real datasets, CloudWatch and OpenSearch connectors, monitoring | "Part B, M5 real observability data and integrations" |
| [`submission-freeze-readiness`](../.kiro/specs/submission-freeze-readiness/) | Audit verification, real-model benchmarks, outcome-neutral output, public-demo read-only mode, X-Ray, v3, held-out cases, submission materials | Entries from "2026-11-29: Audit_Verification_Record" onward |

## 3. Steering (6), in `.kiro/steering/`

| File | Inclusion | Rule it carries |
|---|---|---|
| [`product.md`](../.kiro/steering/product.md) | always | Product scope, no misrepresentation of unimplemented features |
| [`engineering.md`](../.kiro/steering/engineering.md) | always | Stack, no fabrication, untrusted import data, evidence ids, no labels to the investigator |
| [`investigator.md`](../.kiro/steering/investigator.md) | `fileMatch` `backend/{app/investigator,agent_config}/**` | Behavior changes only by a new versioned config pair |
| [`evaluator.md`](../.kiro/steering/evaluator.md) | `fileMatch` `backend/{app/evaluation,app/improvement,scoring_config}/**` | Deterministic metrics, versioned scoring, append-only records |
| [`detection-graph.md`](../.kiro/steering/detection-graph.md) | `fileMatch` `backend/{app/detection,app/graph,detection_config}/**` | No model in detection, fixed vocabulary, no causal claims |
| [`frontend.md`](../.kiro/steering/frontend.md) | `fileMatch` `frontend/**` | Server/Client component split, proxy-only backend access, honest labels |

Observed: the Log says "The investigator and frontend rules were injected into this session when matching files were edited" (2026-11-27, Phase 5). Not verified: injection of `evaluator.md` and `detection-graph.md`, and a per-session record of `product.md` and `engineering.md` being applied. They are configured as always-on, but the Log does not record seeing them take effect.

## 4. Hooks (4), in `.kiro/hooks/`; scripts in `scripts/hooks/`

The four hooks were created with Kiro's hook tool on 2026-11-27 (Log, Phase 5). Kiro reported then that new hooks activate at the next session start, so they were not observed that day.

| Hook (trigger) | Status | What the Log records |
|---|---|---|
| [`guard-label-leak`](../.kiro/hooks/guard-label-leak.json) (PreToolUse, `fs_write`, `str_replace`, `fs_append`) | **Observed** once, 2026-11-27 | Log "Part A, closing M1 to M4 verification gaps", hooks table: a probe write of `backend/app/investigator/_hook_probe.py` whose content mentioned `ground_truth` was blocked by Kiro before execution, and the file was not created. In the submission-freeze spec the evidence is inconclusive: Task 18.1 (2026-11-30) says both v3 writes were allowed and "no hook output was shown to me, so I cannot confirm that it fired". The script was also run by hand on the Task 6.5 proposal, on the v3 files (Tasks 18.1, 18.2) and with a positive control (exit 2). |
| [`evaluator-change-check`](../.kiro/hooks/evaluator-change-check.json) (PostFileSave on `backend/(app/(evaluation\|detection\|graph\|improvement)\|scoring_config\|detection_config)/`) | **Observed** once, 2026-11-27 | Same table: an edit to `backend/app/improvement/compare.py` through the editor tool made the hook inject an instruction to run `check.sh evaluator` (100 passed, PASS). It did not fire for edits made through a shell script, which produce no file-save event. Not re-recorded in the submission-freeze spec. |
| [`validate-benchmark-manifests`](../.kiro/hooks/validate-benchmark-manifests.json) (PostFileSave on `datasets/.*(_manifest\.json\|\.jsonl)$`) | **Not observed** | 2026-11-27: "not yet triggered in this session". 2026-11-30 (held-out cases, Tasks 11.6 to 11.8): "Whether the … hook fired is **not observed**: the files were written through the file tools and the sub-agent saw no hook output." Its script runs inside `check.sh all` (9 manifests, 0 problems on 2026-11-30), which is a shell run, not Kiro firing the hook. |
| [`checks-after-spec-task`](../.kiro/hooks/checks-after-spec-task.json) (PostTaskExec) | **Partially observed** | 2026-11-27: "cannot be triggered: this session has no spec-task status tool". From 2026-11-29 (entry "Post-task check for task 1.1") the Log records `scripts/hooks/check.sh all` being run "by the agent as the pending PostTaskExec action" after each completed spec task, always ending `== result: PASS`. The entry for Task 6.1 calls it "run manually". No entry records the hook's own message or Kiro firing it on its own. Whether the hook fired automatically is therefore **not independently recorded**; what is recorded is that the check was run after each task. |

The pending Task 15.2 asks for a formal per-hook record in the Log. Task 15.2 has not been done: this section summarizes existing entries only. The post-task check for the current dispatch (Task 15.4 and related) was skipped by the owner's instruction; this is recorded in the Log entry for this work.

## 5. Custom agents (3), in `.kiro/agents/`

| Agent (configured tools) | Invoked? | What the Log records |
|---|---|---|
| [`reliability-reviewer`](../.kiro/agents/reliability-reviewer.md) (`read`) | **Yes, four dated invocations** | 2026-11-27: v2 promotion review, verdict REQUEST CHANGES, do not promote (it reported using read_file, grep_search, list_directory; no edits). 2026-11-27: security review of the public read-only demo (not ready; 2 blockers). 2026-11-29: review of the Phase 1 v1/v2 pair (Task 3.6); the first invocation was cancelled by the User with no output; the second returned REQUEST CHANGES for the records only (not a promotion decision). 2026-11-30: review of the v3 dev evidence; verdict APPROVE (records sound to report, held-out stage justified, not a promotion decision); tools used: read_file, grep_search; no command run. |
| [`investigator-engineer`](../.kiro/agents/investigator-engineer.md) (`read`, `write`, `shell`) | **Yes, once** (2026-11-27) | It could not read the proposal because the demo database had been cleared by a reboot, and said so. It wrote `docs/REAL_MODEL_VERIFICATION.md`. MCP was not available to it. For v3 (Task 18.1, 2026-11-30) the Log says the config pair was "authored as the investigator-engineer role"; it does **not** record that the custom agent itself was invoked, so this document does not claim it. |
| [`evaluation-engineer`](../.kiro/agents/evaluation-engineer.md) (`read`, `write`, `shell`) | **Yes, once** (2026-11-27) | Audited `docs/EVALUATION.md` against the code and fixed documentation drift; ran `check.sh evaluator`: PASS; changed no code; reported 3 code observations, which Kiro later fixed with tests. Not invoked in the submission-freeze spec. |

Tool restrictions held for the read-only reviewer: no edits, no commands (Log, "Custom agents (item 3)", 2026-11-27, and the 2026-11-29 and 2026-11-30 entries).

## 6. Spec-task execution sub-agents

The tasks of `submission-freeze-readiness` were executed by Kiro's spec-task sub-agents, dispatched by an orchestrator. The Log records their work from 2026-11-29 (Tasks 1 to 10, Phase 1 benchmarks, Tasks 6 to 9, X-Ray Tasks 20 and 21) and 2026-11-30 (Tasks 15.5, 15.6, 17, 18, 11.6 to 11.8, 13.2 and 13.3, and this work). The orchestrator, not the sub-agent, changes task status. The sub-agent entries say, where relevant, that a command was not run (for example the 2026-11-30 snapshot-builder entry: written, not run, not tested).

## 7. MCP server

- **Server:** [`backend/mcp_server/`](../backend/mcp_server/) (official `mcp` SDK 1.x, stdio). Ten read-only tools: `list_incidents`, `get_incident`, `search_evidence`, `get_investigation`, `get_evaluation`, `list_regression_failures`, `list_proposals`, `get_proposal`, `list_agent_versions`, `compare_benchmarks`.
- **Registration:** **written, not connected, not verified.** Writing `.kiro/settings/mcp.json` is denied to agents by a workspace permission rule (Log, 2026-11-27). On 2026-11-30 the same rule denied the write again. The intended file is therefore staged at [`backend/mcp_server/mcp.workspace.json`](../backend/mcp_server/mcp.workspace.json) and the owner must copy it (Section 8). `.kiro/settings/` does not exist in the repository.
- **Config choices in the staged file:** `command` `backend/.venv/bin/python`, `args` `["backend/mcp_server/run.py"]`, `env` only `INCIDENTIQ_DB_PATH` (a path, no credential, no model key), `disabled` false, `autoApprove` empty so that every call asks. The older template [`kiro-mcp.json`](../backend/mcp_server/kiro-mcp.json) auto-approves all ten tools, and the README copy command copies that template. Use the staged file instead.
- **Tested outside Kiro:** three stdio protocol tests with the official MCP client (Log, Phase 5), 13 indirect-leak tests (Task 6.6, 2026-11-29) and the Task 6.5 gate checks (real MCP stdio server, `get_proposal` and `list_proposals`, on a read-only copy of the database). The custom agents reported "MCP not available" on 2026-11-27.
- **Observed in Kiro:** nothing. No tool call from Kiro is recorded.

Two properties of the server that matter for the "read-only" label, from reading `server.py` and `app/envfile.py` (not from running them): the tools only read, but `main()` calls `load_env_file()` and `initialize()` on start-up. `initialize()` sets `journal_mode = WAL` and applies any pending migration to the database named by `INCIDENTIQ_DB_PATH`. `load_env_file()` loads `INCIDENTIQ_*` variables from `backend/.env` if that file exists, which can include a model key. No tool uses it, but it is present in the server process. Setting `INCIDENTIQ_ENV_FILE` to a non-existent path in the `env` block would prevent that load. It is not set, because the owner asked for `INCIDENTIQ_DB_PATH` only.

## 8. MCP: steps the owner must run inside Kiro — [OWNER TO VERIFY IN KIRO — not yet observed]

Nothing below has been done. Expected outputs are read from `server.py` and from the Log, not observed.

1. In a terminal in the repository root: `mkdir -p .kiro/settings && cp backend/mcp_server/mcp.workspace.json .kiro/settings/mcp.json`. Alternatively use the command palette entry "Kiro: Open workspace MCP config (JSON)" and paste the file content. Do not copy `kiro-mcp.json` (it auto-approves every tool).
2. Make sure MCP support is enabled in Kiro settings (search "MCP"). Saving the file reloads MCP servers without a restart ([Kiro MCP configuration docs](https://kiro.dev/docs/mcp/configuration/)).
3. Open the Kiro panel and the MCP servers view. Expected: server `incidentiq` shown as connected with 10 tools. Record what the panel shows. If it shows an error, record the message verbatim. Likely causes: the relative `command` is not resolved from the workspace root (use absolute paths in `~/.kiro/settings/mcp.json`, which is not committed); `backend/.venv` is missing.
4. Call each tool from Kiro chat. Expected: Kiro asks for approval before every call, because `autoApprove` is empty. Record whether it did.

| Call | Arguments | Expected shape (from `server.py`) |
|---|---|---|
| `list_incidents` | none | JSON array, at most 50 items by default. Each item has `id`, `title`, `status`, `severity`, `source_kind`, `event_count`, `created_at`, `affected_services`, `merged_into`. The Log records 4 incidents in the real database at Task 6.5 (`sample_checkout`, `ctrl_insufficient`, `ctrl_misleading`, `ctrl_healthy`, if still present); the count may have changed. Because `seed_controlled_cases()` has no split filter, the five held-out incidents (`hold_a` to `hold_e`) may also appear if the backend was started after those cases were added; record it if so. An empty list would mean the server opened a different database. |
| `get_incident` | `incident_id` = `sample_checkout` | Object `{"incident": {...}, "runs": [...]}`. Up to 20 runs, each with `id`, `status`, `failure_reason`, `agent_config_version`, `model_id`, `created_at` and `latest_evaluation`. `latest_evaluation` is a summary: `id`, `overall_score`, `verification_status`, `created_at`, and failure **codes** only. The Log records `run_91facba9ace846cc` (model `nvidia/nemotron-3.5-super-vl:free`, v1) among the runs of this incident. An unknown id gives `{"error": "Incident not found"}`. |
| `get_investigation` | `run_id` = `run_91facba9ace846cc` | Object `{"run": {..., "citations": [...]}, "steps": [...]}`. Each step has `ordinal`, `kind`, `tool`, `arguments`, `error`, `returned_evidence_ids` and `result_preview` (first 800 characters of the tool result). The Log records for this run: `succeeded`, diagnosed, confidence 0.95, 14 of 14 citations valid, 6 model requests. |
| `get_evaluation` | `evaluation_id` = `eval_b52a6f535c8d4df1` | The evaluation with `metrics`, `failures`, `score` and evidence/step references, **without** `ground_truth`. The Log records for it: score 90.91, root-cause accuracy pass, evidence support 0.5, no failures. |
| `list_proposals` | none | Array of proposals with `id`, `created_at`, `status`, `failure_codes`, source run, evaluation and agent version, `applied_version`, `incident_id` and `title`. The Log records one proposal in the real database after Task 6.5: `prop_0c7f89ebddb3423b`. The stub-derived `prop_4af6fa5772bd4e1b` lived in a deleted `/tmp` database and is not expected. |
| `compare_benchmarks` (Task 15.1 also asks for it) | none | With no ids it lists benchmarks (`id`, `created_at`, `agent_version`, `status`, `model_id`). Then call it with a v1 id and a v3 id from the Log (`bench_ebbe8e1f52b94583`, `bench_20808862b289408d`) and record the case-by-case result. |

**Outcome-neutral withholding to check in `get_evaluation` and `get_proposal`.** The server must never return label text or expected outcomes. Expected: no `ground_truth` key; the metric detail keys `expected`, `claimed` and `mechanism_groups_missing` are absent; any note, criteria or failure message that names or implies an expected outcome is replaced by a neutral text (for example the fixed message for the failure code `INSUFFICIENT_EVIDENCE`, or "Failure code <CODE>."); for held-out cases (none are expected in these ids) outcome-specific metrics would show as withheld. Stored rows are not changed. The rules are in `evaluation_service.sanitize_evaluation_for_read`. If any returned text names the expected answer of a case, record it as a failure and do not use the output.

5. Record in `docs/KIRO_BUILD_LOG.md`: date, what the MCP view showed, each tool name, arguments, an output summary and whether an approval prompt appeared. If the server does not connect, record the error and describe MCP as "tested over stdio, not connected in Kiro" (Task 15.1).
6. Update the MCP row in [`SUBMISSION.md`](SUBMISSION.md) and the table in Section 10 only after step 5.

## 9. The Kiro improvement loop and its provenance

The loop: a failing evaluation becomes a proposal (templated, no label text) → a Markdown task for Kiro → a new versioned config pair in `backend/agent_config/` → paired benchmarks → comparison → the promotion guard. Mechanics are in the `kiro-improvement-loop` spec and the Log ("Phase 5, M4 …").

- **v2 came from a stub-derived proposal.** `prop_4af6fa5772bd4e1b` was created on 2026-11-27 from a protocol-stub run (`run_9c8779d621dc431f`, model `protocol-stub`, evaluation `eval_68c25fcd657e48d9`) in a throwaway database (`/tmp/iq_m4demo`) that a reboot later deleted. Kiro read the proposal's Markdown task and wrote `investigator.v2.{json,system.md}` from it. The stub benchmark pair showed 0 improved, 0 regressed, 4 unchanged, which is mechanics only. Activation was blocked by the guard (`no_improvement_needs_reason`); v1 stayed active.
- **The real-model proposal is a different one.** `prop_0c7f89ebddb3423b` was created on 2026-11-29 from `eval_7cec4e00a85a4092` (real-model v1 run `run_27fd846385af4477`, model `nvidia/nemotron-3.5-super-vl:free`, failure code `INSUFFICIENT_EVIDENCE`, score 40.0 capped). Log, "Task 6.5". Its gate checks passed (no label text). v2 was **not** written from it.
- **v3's motivation.** The v3 config pair (Task 18.1, 2026-11-30) was motivated by the real-model proposal's change text and by the Phase 1 failure modes recorded in the Log (unjustified root cause, answers cut off at the output-token limit, tool loops, several tool calls per turn, one invented evidence id). It was not derived from the stub proposal. The proposal text was read directly from the database with a read-only query, not through Kiro's MCP tool, which is not connected. The Log records no step in which the proposal's Kiro-task Markdown was handed to Kiro through the application's interface; this document does not claim one. After the label-isolation review, v3 rules 8 and 9 were rewritten to be generic (Task 18.2), and the Log records that rules 5 and 6 still mirror structures of the dev cases (Task 18.5).
- **Benchmarks.** Phase 1 (2026-11-29): real-model v1 `bench_064f7d8aeaf34d69` against v2 `bench_274fe7b9b92d4674`. The reviewer's recomputation in the Log counts 1 improved and 2 regressed. v2 was not promoted. Task 18.4 (2026-11-30): v3 against v1 in two pairs on the fixed runtime (`bench_ebbe8e1f52b94583` / `bench_20808862b289408d`, and `bench_ed309ed3f6114564` / `bench_93b86b8711d749c5`). Each pair is recorded as 3 improved, 0 regressed, 0 incomparable, 1 unchanged, with the guard check reporting `allowed: true`.
- **Limits that must accompany these numbers** (Log, Task 18.5 wording rules): four synthetic dev cases; v3 was written after the Phase 1 failures on those same cases; one free model; the two pairs are not independent; prompt and runtime limits are confounded; v3 was not run on PetShop; the answered 8/8 versus 5/8 figure largely reflects the final-answer reserve. **Nothing was activated; v1 stays active.** The held-out benchmark has not been run.

## 10. Observed in Kiro / Tested outside Kiro / Not verified (Requirements 20.3 and 20.4)

A feature that is only partly observed appears in more than one column, with its scope.

| Feature | Observed in Kiro | Tested outside Kiro | Not verified |
|---|---|---|---|
| Specs (6) | All six exist and drove implementation (Log entries per milestone) | n/a | n/a |
| Steering, file-scoped | `investigator.md` and `frontend.md` injected when matching files were edited (2026-11-27) | n/a | Injection of `evaluator.md`, `detection-graph.md` |
| Steering, always-on | Configured | n/a | Any record of `product.md` or `engineering.md` taking effect |
| Hook `guard-label-leak` | **Scope:** one blocked `fs_write` probe mentioning `ground_truth` (2026-11-27) | Script run by hand and in the hook-script tests, with a positive control | Firing for `str_replace` and `fs_append`; firing in the submission-freeze spec (Task 18.1: not confirmed) |
| Hook `evaluator-change-check` | **Scope:** one editor-tool save of `backend/app/improvement/compare.py` (2026-11-27); it did not fire for shell writes | `check.sh evaluator` run repeatedly | Other matched folders; the submission-freeze spec |
| Hook `validate-benchmark-manifests` | none | Validator script and `check.sh manifests` (9 manifests, 0 problems) | Kiro ever firing it |
| Hook `checks-after-spec-task` | **Scope:** the check was run after every completed spec task as the "pending PostTaskExec action" | `check.sh all` results (PASS) | Whether Kiro fired the hook by itself (Task 6.1 entry says "run manually"); no hook message recorded |
| Agent `reliability-reviewer` | 4 dated invocations (2026-11-27 ×2, 2026-11-29, 2026-11-30); read-only held | n/a | n/a |
| Agent `investigator-engineer` | 1 invocation (2026-11-27), limited by the missing database | n/a | Invocation for v3 (the Log says "role"); MCP use |
| Agent `evaluation-engineer` | 1 invocation (2026-11-27) | `check.sh evaluator` PASS | Later use |
| Spec-task sub-agents | Executed the submission-freeze tasks (2026-11-29, 2026-11-30) | n/a | n/a |
| MCP server | none | Three stdio protocol tests, 13 indirect-leak tests, Task 6.5 gate reads | Registration, connection, every tool call from Kiro, approval prompts (**pending; owner steps in Section 8**) |
| Improvement loop | **Scope:** Kiro read a stub-derived proposal's task and wrote v2 (2026-11-27); v3 written in a spec-task session (2026-11-30) | Benchmarks, comparisons and guard checks run through the application's API and CLI, with the commands in the Log | Handing the real-model proposal's Kiro task to Kiro through the app or MCP; v2 or v3 improving anything beyond the 4 dev cases; held-out result; promotion (none made) |
| Public HTTPS demo instructions | none | none | Everything: written in [`DEPLOYMENT.md`](DEPLOYMENT.md), nothing run, nothing deployed |

## 11. Still open

- MCP registration and tool calls from Kiro (Section 8; Task 15.1).
- Formal per-hook and per-agent records in the Log (Tasks 15.2 and 15.3).
- Reconciliation of this file with `SUBMISSION.md` and `README.md` (Task 15.7). One known difference: the `SUBMISSION.md` table marks `checks-after-spec-task` as "Observed in this spec", while this file records it as partially observed, for the reason in Section 4. Resolve it in Task 15.7.
