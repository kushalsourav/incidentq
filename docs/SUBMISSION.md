# Submission materials: Kiro IncidentIQ

**Status: DRAFT — pending: Tasks 15.1–15.3 (MCP registration and hook/agent verification inside Kiro), v3 results, owner visual sign-off**

Task 15.6. Nothing here has been pushed, published or submitted. No remote repository was created. Every number comes from `docs/KIRO_BUILD_LOG.md`, `docs/ROADMAP.md` and the saved records they cite. Where a result does not exist yet, the text says so.

Open placeholders:
- **[PENDING 15.1]** MCP server registration in Kiro and tool calls from Kiro. The workspace config is staged at `backend/mcp_server/mcp.workspace.json` (agent writes to `.kiro/settings/` are denied); the owner steps are in `docs/KIRO_USAGE.md` section 8. Not connected, not verified.
- **[PENDING 15.2 / 15.3]** the formal per-hook and per-agent observation records for this spec (the table in section 3 uses what the build log already records).
- ~~[PENDING 15.4]~~ `docs/KIRO_USAGE.md` is written (2026-11-30, from the build log only; not yet reconciled with this file, Task 15.7).
- **[PENDING v3]** investigator v3 (authorized, not created) and its benchmarks.
- **[PENDING owner sign-off]** final visual acceptance of Incident X-Ray (no `xray-v1-accepted` tag exists).

## 1. One-line pitch
**IncidentIQ is a proving ground for AI incident agents.** Its own agent investigates real AWS incidents, an independent rule-based referee checks every claim, and every new agent version is measured on the same cases before it can take over.

Underneath, the product finds infrastructure failures, diagnoses them with citable evidence, tests the diagnosis, and feeds failures back into Kiro as reviewed improvements and regression tests.

## 1a. Runtime architecture
LangGraph orchestrates the loop: one graph, checkpointed in SQLite (`backend/app/orchestrator/`). The investigator is IncidentIQ's own tool-calling agent. The improver is a LangChain `create_agent` agent with middleware. Everything that decides is plain **code**, and a **person** has the last word.

```
ingest [code] -> detect [code] -> investigate [AGENT] -> judge [code] -> passed? end
                                                                 \-> improve [AGENT] -> validate [code] -> write version [code]
   -> benchmark dev [code] -> benchmark held-out [code] -> gate [code] -> await approval [PERSON] -> activate [code]
```

| Part | Kind | What it does |
|---|---|---|
| Live data | code | Streams a saved real dataset issue (PetShop, real AWS metrics) into a new incident, in time order, at 1x to 120x, **blind**: the incident is titled "Incident started HH:MM UTC" until a rule fires and then carries the detector's own summary; the dataset's own alarm row (from `target.json`, evaluator-only) is not streamed; the recorded dependencies are kept, as a production service map would be. |
| Detector | code | Fixed rules over the growing stream, run after every batch inside the streaming thread so the pause lands on the batch that fired. Detection config v2 adds a scale-free rule for short metric series: a latency rise, an availability drop, or a volume change against the series' own first reading. The screen shows the rule's own numbers ("Unknown warning: a rule fired on latency p99 of amazon.com remote: baseline 68 ms, now 246 ms"). |
| Investigator agent | agent | The existing tool-calling runner (`app/investigator/runner.py`), wrapped as a node unchanged, so v1 to v5 results stay comparable. Built-in read-only tools plus the version's declarative tool specs. |
| Referee | code | The deterministic evaluator (1.2.0). |
| Service health | code | `GET /api/incidents/{id}/health`: each service against its own earlier readings (healthy, slower, degraded, no data), main metric, since when, evidence ids. Only latency-like and availability-like metrics decide a status. Shown as "Services right now" on Live and in chapter 1 of the case file. |
| Repair | rules, one short agent, a person | Rules (`backend/app/repair/`) pick the cheapest action that can be undone from a fixed catalogue of five, for the component the referee proved as the cause, and only then. A LangChain `create_agent` agent (at most 2 model calls) writes the justification and runbook steps and cannot change the choice (a fixed template is used when no model is available). The repair gate: allowed only for a proven cause, an action on that component, one that can be undone; risk 4 or more, or a reach beyond the component, needs a person; otherwise blocked with plain reasons. The result is **simulated** ("would scale out X"): nothing real is changed and no recovery is claimed. Expected status is "healthy" only for the proven cause and for services recorded as depending on it that changed after it; every other service is "unknown: needs its own check". |
| Improver agent | agent | A LangChain `create_agent` agent (`langchain.agents`) with eleven tools: a digest of failures and traces and evaluations of **development** cases, the parent version, the primitives, a dry run of a tool spec, read and write of a draft in its own sandbox folder (a pre-filled copy of the parent, so it always loads), the validator, finish. Middleware: nudge after an empty model reply (twice at most), a reminder to write the draft, limits of 20 model calls and 25 tool calls, and plain-code shortening of old tool results (no extra model request). Every middleware action is an event on the Live screen. It cannot benchmark, gate or activate. |
| Validator | code | Schema, only built-in tools or valid specs, limits inside fixed bounds, no label text, case id or incident title, a filled-in change spec, and a real difference from the parent. |
| Benchmark | code | Parent and candidate on the same cases: development first, then held out. A finished parent benchmark with the same model, files and case set is reused. |
| Gate | code | No regression on dev or held-out, at least one improvement, held-out must have run. It can only ask for approval. |
| Human approval | person | A LangGraph interrupt. Approve or Reject in the Live screen. |
| Activate | code | Through the existing promotion guard. Versions are read from disk on every call, so no restart. |

**Dynamic loading.** Generated versions live in `backend/agent_config/generated/<version>/` (`investigator.json`, `system.md`, `tools/*.json`, `CHANGE_SPEC.md`). Tools are JSON specs of up to four steps over six vetted read-only primitives. Nothing the improver writes is executed as code. A new primitive is new product code, written by a developer.

**Label isolation.** The improver's tools refuse held-out cases; it sees held-out results only as pass counts. The validator rejects drafts that carry label text.

**What is real and what is not (as of 1 Dec, 15:00 UTC).**
- Built and exercised with a **scripted model** (a test double, no real model): the whole graph from improve to activation, in a copy of the database. Its output is not a result and is not shown as one.
- **No orchestrator run with the real model has been recorded yet.** The free-model quota was 47 of 1000 requests at 10:38 UTC; one loop needs about 140 requests in the worst case. Verification with the real model is planned for 2 Dec. Until then, no claim is made that the improver agent can produce a version that scores better.
- The optional Challenger agent was not built.
- The repair step has been exercised only with a scripted test model and a forced "proven" decision (to reach the approval path). On real data it has not been run end to end. Dependency direction in the dataset's graph is used as recorded (source depends on target); this is an assumption.
- "Proven" in a replay means the referee verified the diagnosis against the dataset's known cause. A real incident has no such label, so a repair there would need a different proof; the simulation does not claim one.
- Held-out real AWS cases are not part of the default loop (each costs up to 10 requests per version). The gate says so when they did not run.

## 1b. Frankenstein: the stitched parts
![The parts of IncidentIQ and the saved records that pass between them](media/anatomy.png)
*The /about page (and the Cases page) draw this live. Each dashed seam is a saved record.*

| Part | What it is made of | Why it does not mix with the others on its own |
|---|---|---|
| Investigator agent | A hosted language model with read-only tools | Probabilistic. Writes plausible text whether or not it is right. |
| Improver agent | A second language-model agent that drafts JSON and text | Probabilistic. Cannot be trusted with its own report card. |
| Detector | Fixed rules | Deterministic. Cannot explain anything. |
| Referee | Plain code, no model calls | Deterministic. Rejects any claim without a real, opened evidence row. |
| Validator and gate | Plain code | Deterministic. Refuse drafts and promotions that break the rules. |
| Human approval | A person, through a LangGraph interrupt | Slow on purpose. The only way to activate a version. |
| Evidence store and component graph | SQLite, redacted at import, with the dataset's recorded dependencies | Neutral ground that every other part reads. |
| Data | The public PetShop dataset (real AWS metrics), synthetic training cases with known causes, user imports with no known cause | Known causes are visible only to the referee, never to the agents. |

The unexpected part: two unreliable agents become trustworthy only because different kinds of parts (a referee, a validator and a gate made of plain code, and a person) refuse what they cannot verify.

**How Kiro was used.** Kiro is the tool this product was built with: its specs, steering, hooks and custom agents wrote the code. It is not a runtime part, and no screen calls anything "Kiro" except one provenance note on the About page.

The Lab is the same story as a running diagram: `docs/media/machine.png`, at `/lab`. The Live screen at `/live` runs the loop.

## 1c. Best Startup: the buyer, the gap, the evidence
**Intended buyer (a hypothesis, not a customer).** Platform and SRE teams that are evaluating AI SRE agents and need to know whether an agent's root-cause claims can be trusted.

**The gap.** Agents are sold on fluent explanations. There is no neutral way to check whether each claim rests on real evidence, whether the agent stops when it should, or whether a new version is better or worse than the last one.

**What exists in this repository as evidence.**
- A deterministic evaluator that scores citation integrity, unsupported claims, tool use, insufficient-evidence handling and, on labelled cases only, root-cause accuracy. Unlabelled cases are never scored for accuracy.
- A benchmark runner that runs every version on the same cases, compares case by case, and a promotion guard that refuses a version without held-out proof.
- Honest results, including the bad ones: on 16 held-out real AWS cases, v1 solved 0 and v4 solved 1. On 5 held-out training cases, v4 solved 3. Investigator v5 exists and has **not** been benchmarked yet.

**What does not exist.** No users, no pilot, no deployment, no pricing. The weak real-data result is the current state of the agent, and it is the reason the referee is useful.

## 1d. Three-minute video script
| Time | Screen | What is said and shown |
|---|---|---|
| 0:00 | Cases page, anatomy diagram | Name the parts in the first 20 seconds: a language model, fixed-rule detector, plain-code judge, promotion gate, SQLite evidence, a public AWS dataset, and Kiro. "Each part checks or feeds another." |
| 0:20 | Live | Start a replay of a real AWS issue. The detector fires, the investigator agent works (tool calls scroll by), the referee scores it. If it fails, the improver agent drafts a version: change spec, instruction diff, new tool spec. Show the validator, the benchmarks and the gate, then Approve. Use a run recorded with the real model; label any other as a replay of a saved run. |
| 1:00 | Case File: replay, then the proof chain | Replay of a saved run (labelled as saved). Then the proof chain: raw data, rows the investigator opened, claims, verdict. Point at the claim hanging with no evidence. |
| 1:50 | Verdict chapter | The judge's verdict line by line, including "Proven, with unsupported claims". |
| 2:20 | Benchmarks: evolution tree, heatmap | v1 to v5 with what changed, solved counts and the promotion gate. v5 is shown as not run yet. |
| 2:45 | Benchmarks headline | "Real AWS cases solved: v1 0/16 to v4 1/16." The agent is weak on real data today; the harness is what shows that, and it is the product. |

## 2. Problem

An AI root-cause analysis that sounds plausible is not evidence that it is right. An SRE needs to see which log lines, metrics or spans support each claim, and an AI engineer needs a way to check whether a change to the investigator made it better or worse. Most demos stop at the plausible paragraph. IncidentIQ stores the evidence, the tool trace and the claims, scores them with code that is separate from the investigator, and keeps the results so that two investigator versions can be compared.

## 3. What it does and how Kiro was used

### What it does

1. **Detect.** Ingest JSON, JSONL, text, CSV, metrics and OTLP/JSON. A deterministic detector (no model) flags error bursts, baseline shifts, repeated errors and pattern families. Every anomaly cites stored evidence ids. Correlation is labeled as not establishing causation. Incident lifecycle and history are append-only.
2. **Look at the evidence (Incident X-Ray).** A service-versus-time canvas of the stored evidence, with clusters, a provenance inspector, and links to the evidence graph. See section 5.
3. **Investigate.** A runtime investigator with four read-only, bounded tools. Every claim must cite an evidence id that exists in the incident and that a tool returned in the same run. Runs, steps and citations are saved. The investigator never sees ground-truth labels.
4. **Evaluate independently.** A deterministic evaluator (no model calls, version 1.1.0) scores citation integrity, unsupported claims, loops, tool use and insufficient-evidence handling. Root-cause accuracy is reported only for labeled cases. Unlabeled incidents are marked unverified. See `docs/EVALUATION.md`.
5. **Improve with Kiro.** A failing evaluation becomes a proposal (templated, no label text) and a Markdown task for Kiro. Investigator versions are files (`backend/agent_config/investigator.vN.*`). A benchmark reruns every labeled case with a chosen version, compares case by case, and a promotion guard blocks activation when anything regressed.

Stack: Next.js (App Router) + TypeScript + Tailwind CSS; FastAPI + SQLite; a read-only MCP server (`backend/mcp_server/`). The browser talks only to the Next.js origin. The 12-module scope and the M0–M6 milestones are in `docs/ROADMAP.md`.

### How Kiro was used (only what the repository and build log show)

Artifacts in `.kiro/` at the repository root:
- **Specs (6):** `incident-investigation-vertical-slice`, `incident-detection-and-correlation`, `evidence-graph-and-explorer`, `kiro-improvement-loop`, `observability-data-and-integrations`, `submission-freeze-readiness`. The code of M1 to M5 was implemented in Kiro from these specs.
- **Steering (6):** `product.md`, `engineering.md` (always on), `investigator.md`, `evaluator.md`, `detection-graph.md`, `frontend.md` (file-scoped).
- **Hooks (4):** in `.kiro/hooks/`; scripts in `scripts/hooks/`.
- **Custom agents (3):** `evaluation-engineer`, `investigator-engineer`, `reliability-reviewer` in `.kiro/agents/`.
- **MCP server:** `backend/mcp_server/` (10 read-only tools). Config template: `backend/mcp_server/kiro-mcp.json`.
- **Not written in Kiro:** the starter scaffold (ingestion, SQLite store, basic UI) and the first draft of the M1 spec were written by ChatGPT. An independent code audit (`docs/CODE_AUDIT_2026-11-29.md`) is a separate document.

**Observed / Not observed.** "Observed" means the build log records Kiro itself triggering or running the item. The log is the source for every row. The formal per-spec records (Tasks 15.2 and 15.3) are still pending, so the dates below are the dates of the log entries.

| Item | Status | What the log records |
|---|---|---|
| Hook `checks-after-spec-task` (PostTaskExec) | **Observed** in this spec | The PostTaskExec instruction fired after completed spec tasks and `scripts/hooks/check.sh all` was run each time; every recorded run ended `== result: PASS` (entries "Post-task check for task 1.1" onward, 2026-11-29). An earlier entry (2026-11-27) recorded it as not triggerable in that session. |
| Hook `evaluator-change-check` (PostFileSave) | **Observed** (2026-11-27, earlier session) | Fired after an edit to `backend/app/improvement/compare.py` made through the editor tool; it asked for `check.sh evaluator`, which reported 100 passed, PASS. It did not fire for edits made through a shell script. Not re-recorded in the submission-freeze spec. |
| Hook `guard-label-leak` (PreToolUse) | **Observed** (2026-11-27, earlier session) | A probe write to `backend/app/investigator/_hook_probe.py` whose content mentioned `ground_truth` was blocked by Kiro before execution; the file was not created. Also run manually as a script on the Task 6.5 proposal. Not re-recorded in the submission-freeze spec. |
| Hook `validate-benchmark-manifests` (PostFileSave) | **Not observed** | The log records it as "not yet triggered". Its script is tested as a subprocess and runs inside `check.sh all` (manifests: 4 files, 0 problems), which is not the same as Kiro firing the hook. |
| Agent `reliability-reviewer` (tools: `read`) | **Observed** | Invoked 2026-11-27 (v2 promotion review: REQUEST CHANGES; security review) and 2026-11-29 (review of the Phase 1 v1/v2 pair; first invocation cancelled by the user, second returned REQUEST CHANGES for the records only and confirmed finding M1). It reported using only read tools; no edits. |
| Agent `investigator-engineer` (read, write, shell, MCP) | **Observed** (2026-11-27 only) | Could not read the proposal (demo database cleared by a reboot) and said so. Wrote `docs/REAL_MODEL_VERIFICATION.md`. MCP was not available to it. Not invoked in the submission-freeze spec. |
| Agent `evaluation-engineer` (read, write, shell) | **Observed** (2026-11-27 only) | Audited `docs/EVALUATION.md` against the code and fixed documentation drift; ran `check.sh evaluator`: PASS; changed no code. Not invoked in the submission-freeze spec. |
| Spec-task sub-agents | **Observed** | Executed the tasks of the submission-freeze spec (build log, 2026-11-29 and 2026-11-30). |
| MCP server in Kiro | **[PENDING 15.1] Not observed** | `.kiro/settings/` does not exist, so the server is not registered in this workspace. The server passed three stdio protocol tests with the official MCP client (outside Kiro). Custom agents reported "MCP not available". |

Kiro-usage write-up: [`docs/KIRO_USAGE.md`](KIRO_USAGE.md) (written 2026-11-30 from the build log; MCP verification inside Kiro still pending).

## 4. Results

Model for all real runs: `nvidia/nemotron-3.5-super-vl:free` through OpenRouter, free tier, reported cost 0. Evaluator 1.1.0, scoring config hash `7b366eeeaeea86fd3e68cda51dcd15d9ceb2baef25b13d585c70706e5a9bf71c`. All runs were local.

| Item | Kind | Evidence (ids) |
|---|---|---|
| Four v1 investigations of the controlled development suite (2026-11-28), each independently evaluated and re-evaluated (8 evaluations, identical hashes on re-evaluation) | REAL-MODEL | `run_91facba9ace846cc` (`sample_checkout`, 90.91), `run_20c4dcca202346b1` (`ctrl_insufficient`, 40.0 capped, `INSUFFICIENT_EVIDENCE`), `run_075f00f749944826` (`ctrl_misleading`, 92.42), `run_b87a7666b55f48df` (`ctrl_healthy`, 40.0 capped, `INSUFFICIENT_EVIDENCE`) |
| Paired controlled benchmark v1 vs v2 (2026-11-29), same model, endpoint snapshot, evaluator and scoring config. Result: 1 improved, 2 regressed, 1 unchanged, 0 incomparable | REAL-MODEL | v1 `bench_064f7d8aeaf34d69`, v2 `bench_274fe7b9b92d4674`. Improved: `ctrl_misleading`. Regressed: `ctrl_healthy`, `ctrl_insufficient`. Unchanged: `sample_checkout` (no answer from either) |
| Promotion guard on v2 | REAL-MODEL (guard logic is deterministic code) | Blocked with `regressions:2`. The owner rejected promotion. **v1 is the active version.** |
| Proposal from a real-model failure | REAL-MODEL-DERIVED | `prop_0c7f89ebddb3423b` from `eval_7cec4e00a85a4092`. Pending, not applied. No version was written from it |
| Investigator v2 | STUB-OR-TEST origin | Written from `prop_4af6fa5772bd4e1b`, a **stub-derived** proposal (a protocol-stub run in a deleted `/tmp` database). It is not evidence about a real model |
| Earlier v1 vs v2 stub benchmark | STUB-OR-TEST | 4 unchanged (the stub ignores prompts); guard blocked promotion. Mechanics only |
| Browser end-to-end tests | STUB-OR-TEST | Playwright uses a local protocol stub; runs show `protocol-stub` |
| Backend 501 passed; frontend Vitest 254 passed; Playwright 44 passed (3 consecutive full runs); typecheck clean; `scripts/hooks/check.sh all` PASS | VERIFIED WITHOUT A MODEL | Test results, not model results |
| Investigator v3 | NOT RUN | **[PENDING v3]** authorized by the owner, not created, not benchmarked |
| Held-out controlled benchmark, held-out PetShop benchmark, any PetShop benchmark | NOT RUN | |
| Live CloudWatch and OpenSearch verification | NOT RUN | No credentials or cluster were available; tested against documented API shapes only |
| Public deployment, authentication and roles | NOT RUN | Hosting needs owner approval |
| Credentialed Docker secret mount fix (Task 8) | NOT RUN | Deferred by the owner; the public demo needs no credentials |
| Property tests 2.8–2.11, 6.7, 11.4, 11.5, 13.4, 13.5 | NOT RUN | Optional, deferred |

How to read the benchmark: n = 4 cases, one run per version, development suite. v2 was written after failures on these same cases, and a reliability review found that v2's prompt restates, in general form, notes that exist only in the evaluator manifests for two cases, so v2's results on those two are not a clean test. The versions also differ in step and time limits (`max_steps` 8 → 10, `max_tool_calls` 12 → 14, `total_timeout_s` 120 → 150), so the pair measures the version, not the prompt alone. On 2026-11-29 v1 gave no answer on `sample_checkout` and `ctrl_misleading`, both of which it had answered on 2026-11-28 with the same config and prompt hashes. Model-side variability or output truncation is the likely cause; it was not measured. **v2 is not shown to be better than v1.**

## 5. Incident X-Ray (route `/xray/<incidentId>`)

Implemented and tagged `xray-v1`. It reuses existing APIs and adds one backend change: `GET /api/incidents/{id}/evidence` accepts optional `limit` (1–500), `offset` and `order` (`line` or `time`) and returns `total` and `truncated`; defaults are unchanged.
- **Canvas:** service-versus-time evidence, clusters, keyboard navigation.
- **Inspector:** the stored record with full provenance.
- **Investigation tab:** saved-run provenance, cited-evidence rings, invalid and missing citations, and the label "saved run, not live".
- **Trust tab:** verification status, score, cap, failures and flagged evidence. Confidence is shown as self-reported. No ground truth is shown.
- **Linking:** to the Evidence Graph (`?evidence=<id>`) and from evidence chips.

Status: the layout was changed after an owner visual review (commit `7e99591`). **The owner has not signed off final visual acceptance**, and there is no `xray-v1-accepted` tag. Known caveats: at 390 px the timeline is narrow and shows a scroll hint; cluster-member chips sit far from the canvas on phones; widths 900–1100 px were not captured; the stored controlled incidents have only 6–7 events each with empty attributes.

## 6. Reproducibility

Tags: `pre-phase1-benchmarks`, `post-submission-blockers`, `xray-v1`. The real runs live in the local SQLite database `backend/data/incidentiq.sqlite`, which is not in Git (`*.sqlite` is ignored). A reader who clones the repository gets the code, the controlled cases and the tests, but not those saved runs. Canonical database SHA-256 at the last check: `24ec766860e41bf0ca06cb9aeec0ba009a62696e67f9f53e5b160470f634caaa`.

Recorded hashes: v1 agent config `46ccadde0d1518f1b684033877838ef57bd5139b499cef54f359574e98039526` (prompt `06ba9606…17f7`); v2 agent config `0a53c2ea55ba3af5ce08d642e5c7218f805d3c3508b749eeee6d6abf7e6bfe99`; scoring config `7b366eee…bf71c`; evaluator 1.1.0.

Run locally (Python 3.12+, Node 20.19+ or 22.12+):
```bash
# backend
cd backend && python -m venv .venv && source .venv/bin/activate
python -m pip install -r requirements.txt
uvicorn app.main:app --port 8000
# frontend (second terminal)
cd frontend && npm install && npm run dev      # http://localhost:3000
```
Public-demo (read-only) mode: set `INCIDENTIQ_PUBLIC_DEMO=on` on **both** the backend and the frontend process (they are separate settings) and `INCIDENTIQ_SCHEDULER=off` on the backend. No model key is needed to view saved investigations.

Tests:
```bash
cd backend && .venv/bin/python -m pytest -q
cd frontend && npm run typecheck && npm test && npm run e2e
scripts/hooks/check.sh all
```

Re-running the benchmarks within the free quota. Put the model settings in `backend/.env` (git-ignored, mode 600) or the environment; never print or commit the key. `python -m app.model_probe` costs 2 requests. The controlled suite needs at most 32 requests for v1 and 40 for v2, plus a reserve of 10 each. OpenRouter free models allow 20 requests per minute, and 50 or 1000 requests per day depending on the account. The backend reads the remaining daily count and refuses to start a benchmark that does not fit. On the 50-per-day tier run v1 and v2 on separate UTC days.
```bash
curl -s -X POST $API/api/benchmarks -H 'content-type: application/json' -d '{"agent_version":"v1"}'
curl -s -X POST $API/api/benchmarks -H 'content-type: application/json' -d '{"agent_version":"v2"}'
curl -s "$API/api/benchmarks/compare?baseline=<v1_id>&candidate=<v2_id>"
```
Model output varies between runs, so a rerun will produce new ids and may produce different outcomes. Details: `docs/REAL_MODEL_VERIFICATION.md`. Demo script: `docs/DEMO_PLAN.md` (draft, not recorded).

## 7. Limitations

- Free-model variability and output truncation. The same v1 config gave different outcomes on two cases on two days.
- Small development-suite sample: 4 cases, one run per version in Phase 1.
- Local only. The API has no authentication and must not be exposed publicly (unauthenticated ingestion). No public deployment exists, and hosting needs owner approval.
- Incident ids `ctrl_insufficient` and `ctrl_healthy` hint at the expected outcomes. They are visible through the MCP server and read API, not to the investigator.
- `GET /api/evaluations/{id}` returns ground truth for development cases by design.
- In read-only mode, write controls are disabled in the UI and also blocked by the server (HTTP 403). The UI change was written without being run: its component tests have not been executed yet. Before `/health` has answered, controls are not yet disabled; the server still refuses the request.
- The frontend proxy and the backend each have their own `INCIDENTIQ_PUBLIC_DEMO` setting.
- The real database contains one extra evaluation row, `eval_b9012ef68a694171` (on `run_3af348dbfb3743e5`), whose provenance is unconfirmed. It is retained and not part of any result above.
- Live CloudWatch and OpenSearch connectors, authentication and roles, and the credentialed Docker secret mount are not verified or not built (see section 4).
- X-Ray caveats are listed in section 5.

## 8. Investigator v3 — [PENDING]

The owner authorized developing a v3 candidate. As of this draft, no `investigator.v3.*` files exist and nothing is benchmarked. This section stays empty until a v3 benchmark has been run and reported. A v3 result, if any, will be development-suite only unless held-out cases are run.

## 9. GitHub repository text (draft; nothing created or pushed)

**Description** (≤ 350 characters):

> Evidence-grounded infrastructure incident investigator with an independent, deterministic evaluator and a Kiro improvement loop. Saved free-model runs, an evidence X-Ray, and benchmark comparison with a promotion guard. Local only; small-sample results; no public deployment.

**Topics:** `incident-response`, `sre`, `root-cause-analysis`, `observability`, `llm-evaluation`, `fastapi`, `nextjs`, `kiro`, `mcp`, `hackathon`.

**Short pitch:** IncidentIQ checks an AI root-cause analysis against the evidence instead of trusting it. It stores the evidence and the tool trace, requires every claim to cite a real evidence id, scores the investigation with separate code, and turns failures into reviewed Kiro tasks and regression tests.

**License:** MIT (`LICENSE`). **Third-party notices:** `THIRD_PARTY_NOTICES.md` credits the Amazon PetShop RCA dataset (CC-BY-4.0, with citation) and Loghub (with citation). Only a 3-issue PetShop subset is committed; Loghub is not committed. Confirmed by reading the file on 2026-11-30.

## 10. Hackathon form answers (draft; not submitted)

**What it does.** Section 1 and section 3 (what it does).

**Category: Frankenstein.** The project is assembled from parts that normally live apart: a real language-model investigator, a deterministic evaluator that does not call a model, an evidence graph and X-Ray view, and a Kiro-driven loop that turns evaluated failures into proposals, versioned agent configs, benchmark comparisons and a promotion guard. The parts are connected through saved records. A diagnosis is accepted only through that chain, and the parts were built, and in part checked, with Kiro specs, steering, hooks and custom agents. What ran for real: four saved investigations and one paired benchmark with a free hosted model, each independently evaluated.

**How Kiro was used.** Section 3, including the table of what was and was not observed. Link to [`docs/KIRO_USAGE.md`](KIRO_USAGE.md).

**Challenges.** Keeping the investigator blind to ground truth (label-leak guard hook, neutral evidence aliases); free-model rate limits and variability (capacity check before benchmarks); not overstating a small sample (the guard blocked our own v2).

**What is next.** v3 candidate **[PENDING v3]**; held-out benchmarks; authentication; live connector verification.

**Built with.** Next.js, TypeScript, Tailwind CSS, FastAPI, Python, SQLite, MCP, OpenRouter (free model), Kiro.

**Links.** Repository: not created. Demo video: not recorded (`docs/DEMO_PLAN.md` is a script, not a recording). Test URL: none; no deployment exists.

## 11. Claims not made

- No claim that v2, or any investigator version, is better than v1.
- No claim of root-cause accuracy beyond the four controlled development cases, and none for unlabeled incidents.
- No claim that results generalize beyond n = 4 with one run per version.
- No claim that the stub-derived proposal or any stub run reflects a real model.
- No claim that MCP is connected in Kiro, or that `validate-benchmark-manifests` has fired inside Kiro.
- No claim about v3, held-out, PetShop, live CloudWatch or OpenSearch results.
- No claim of a public deployment, a public demo URL, authentication, or production readiness.
- No claim that X-Ray has been visually accepted by the owner.
- No claim that the Kiro-usage list is complete beyond what the log records.
- No claim of a recorded demo video.
