# Kiro IncidentIQ
**The AI SRE that shows its proof and admits when it doesn't know. A proving ground for AI incident agents.**

IncidentIQ investigates an incident the way a careful engineer would, and then checks its own work. An AI investigator reads the evidence with a few read-only tools. Every claim in its answer is footnoted to a real log line or metric reading. An independent judge, plain deterministic code and not another AI, tests each claim, caps the score when the investigator guessed, and stamps the result. The same cases are re-run with each new investigator version, so you can see whether a change helped, and failures become reviewed proposals for the next version, written as Kiro tasks. Real data comes from the public Amazon PetShop dataset of AWS microservice metrics. There is no live AWS connection.

![A saved investigation replaying at double speed: the investigator opens evidence, footnotes appear on the stage, and read but unused evidence dims](docs/media/replay.gif)

*A saved run of investigator v4 on a real AWS (PetShop) case, replayed at 2x. It reads the symptom component, ranks metric changes, walks the component graph and collects footnoted proof. Recorded from a production build (Chapter 2, "The investigation").*

**See it in 60 seconds (read-only, no model or key needed):** build the demo stack as described in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md), or run the app locally ([Quick start](#quick-start-local)). The home page lists cases. Open one and read it as five chapters: the alert, the investigation, the verdict, the cross-examination and getting better.

A Kiroween 2026 Frankenstein-category project combining infrastructure incident investigation, evidence-grounded AI, independent evaluation and a Kiro improvement loop.

## Current status (honest version): M1 to M5, Incident X-Ray and the Case File interface are implemented; real-model runs exist for training cases and for real PetShop cases (small samples); live-service verification and public deployment are not done

The original scaffold (ingestion, SQLite store, basic UI) and the first draft of the M1 spec were authored by ChatGPT. Everything below was implemented in Kiro from specs in `.kiro/specs/` (`incident-investigation-vertical-slice`, `incident-detection-and-correlation`). The exact work, commands and results are in [`docs/KIRO_BUILD_LOG.md`](docs/KIRO_BUILD_LOG.md). Submission text (draft, with marked placeholders): [`docs/SUBMISSION.md`](docs/SUBMISSION.md). Demo script (draft, not recorded): [`docs/DEMO_PLAN.md`](docs/DEMO_PLAN.md).

### What has and has not been run

Each statement below is labeled real-model, stub/test double, verified without a model, or not run. Source for every number: [`docs/KIRO_BUILD_LOG.md`](docs/KIRO_BUILD_LOG.md). All of it was done locally. **No public deployment exists.**

**Real-model runs (done).** Model `nvidia/nemotron-3.5-super-vl:free` through OpenRouter (free-only policy, reported cost 0), investigator version v1.
- **2026-11-28, four investigations of the Controlled_Dev_Suite** (four controlled synthetic cases): `run_91facba9ace846cc` (`sample_checkout`), `run_20c4dcca202346b1` (`ctrl_insufficient`), `run_075f00f749944826` (`ctrl_misleading`), `run_b87a7666b55f48df` (`ctrl_healthy`). Each was evaluated independently (evaluator 1.1.0), and each was re-evaluated after a backend restart with identical hashes, which gives 8 evaluations. `sample_checkout` scored 90.91 and `ctrl_misleading` 92.42, both with root-cause accuracy pass. The runs on `ctrl_insufficient` and `ctrl_healthy` each claimed a specific root cause and were scored 40.0 (capped) with the critical failure `INSUFFICIENT_EVIDENCE`.
- **2026-11-29, paired real-model controlled benchmark, same model, same endpoint snapshot, same evaluator and scoring config:** v1 `bench_064f7d8aeaf34d69` against v2 `bench_274fe7b9b92d4674`. Result: **1 improved, 2 regressed, 1 unchanged.** `ctrl_misleading` improved (v1 stored no answer, v2 scored 93.94). `ctrl_healthy` and `ctrl_insufficient` are the two regressions: v1 scored 40.0 (capped) and v2 stored no answer (one run ended `answer_invalid`, the other hit `max_steps`). `sample_checkout` is unchanged (no answer from either version). The promotion guard blocked v2 (`regressions:2`). **The owner rejected promotion. v1 remains the active version.** The two benchmarks used 67 model requests (31 for v1, 36 for v2); with the 2-request model probe, that day's Phase 1 used 69 of the 1000 free requests per day that the account reported.
- **Limits of these results.** n = 4 cases and one run per version. They are development-suite results: v2 was written after failures on these same cases, so they do not show generalization. The two versions also differ in step and time limits, so the pair measures the version, not the prompt alone. A reliability review found that v2's prompt restates, in general form, notes that exist only in the evaluator manifests for two cases, so v2's results on those two cases are not a clean test. On 2026-11-29 v1, with the same config and prompt hashes, produced **no answer** on `sample_checkout` (tool calls until `max_steps`) and on `ctrl_misleading` (a turn cut at the 2000-token output limit), both of which it had diagnosed correctly on 2026-11-28. No code or config change in Git explains this. Model-side variability or output truncation is the likely explanation, but it was not measured.

**2026-12-01: real AWS (PetShop) data, real-model runs.** Same model and free-only policy. The 68 PetShop issues were imported (36 latency and 32 availability symptoms; the dataset has 5 data points per series, 5 minutes apart, and states no units). Deterministic detection ran on all 68. Investigations of v1 and v3 ran on three cases with clean latency spikes (`petshop_temporal_traffic2_train_issue_0`, `petshop_high_traffic_train_issue_0`, `petshop_temporal_traffic1_train_issue_0`): v1 ran out of steps on all three (no answer); v3 answered "not enough evidence" on all three and scored 55.56, 66.67 and 66.67, with the root-cause check failing. A 16-case sample of the PetShop held-out split (`high_traffic` test issues 0 to 7 and 10 to 17, eight latency and eight availability) was benchmarked: v1 `bench_5444f721b5c04c76` gave no answer in 16 of 16 (out of steps); v3 `bench_79eacbedf10a4215` answered 16 of 16 with "not enough evidence", mean score 63.6, and **named the right root cause in 0 of 16**. The comparison tool labels this "16 improved" because an unscored case became scored; the benchmark page adds that v1 gave no answer and that neither version named a root cause. **Read this as: on real AWS metric data, v1 and v3 do not find the cause.** The data does not support a clean success story. Limits: one model, one run per case, a 16-case sample (high traffic only), and v3 was tuned on controlled synthetic cases, not on PetShop.

**2026-12-01: investigator v4 (metric-aware tools).** Added three read-only tools (`rank_metric_changes`, `compare_windows`, `component_neighbors`) and `investigator.v4.*` (see the build log). Real-model results, one run per case: on the same 16 PetShop held-out cases (`bench_6ca9d5e0967d4e8b`) v4 named the right root cause in **1 of 16** (`petshop_high_traffic_test_issue_6`), gave 9 wrong diagnoses (capped at 40 by the judge), 4 "not enough evidence" and 2 failed answers; on the 3 dev PetShop cases it was wrong 3 of 3 (it chose a load-balancer view of the search service that tied with the labelled component on onset and size). On the controlled dev cases it regressed two abstention cases against v3, and on controlled held-out it improved 3 and regressed 1 against v1. v4 is not active and was not promoted. The judge's `tool_use_correctness` check still lists only the original four tools, so v4 runs are marked "Right tools used: Failed" and score lower than they should; that is an evaluator change that has not been made.

**Proposals, kept apart.**
- v2 was written from `prop_4af6fa5772bd4e1b`, a proposal created from a **protocol-stub run** in the `/tmp/iq_m4demo` database, which has since been deleted. It is a stub-derived proposal, not evidence from a real model.
- `prop_0c7f89ebddb3423b` is a separate, **real-model-derived** proposal, created from evaluation `eval_7cec4e00a85a4092` (real-model v1 run `run_27fd846385af4477` of the 2026-11-29 benchmark). It is pending and has not been applied. No investigator version was written from it.

**Stub runs and test doubles (mechanics only, not results).** The browser end-to-end tests use a local protocol stub in place of the model, and its runs show the model id `protocol-stub`. Backend tests use scripted providers. An earlier stub benchmark of v1 against v2 (unchanged on all four cases, because the stub ignores prompts) was blocked by the promotion guard.

**Verified without a model.**
- Read-time sanitization of evaluation output served through MCP and the public API: stored evaluations are not changed, and a read-only scan of all 16 stored evaluations found no outcome-naming phrases in the served output. Failure codes, score caps and numeric scores stay visible.
- Public read-only mode: all 23 non-GET routes return 403 in the backend, the Next.js proxy refuses non-GET requests, and saved real-model runs display as saved runs without model credentials.
- Agent runtime (built 1 Dec): LangGraph orchestrates the loop. The investigator is IncidentIQ's own tool-calling agent (unchanged, so v1 to v5 stay comparable). The improver is a LangChain `create_agent` agent with middleware (nudge on an empty reply, a write-the-draft reminder, call limits, shortening of old tool results). Rules and a person decide: detector, referee, validator, gate and a human approval step. `/live` streams a real dataset issue through it. Agents think; plain code decides; a person approves. The improver agent writes only JSON and text drafts into `backend/agent_config/generated/`. The replay is blind (neutral incident title, the dataset's alarm row is not streamed, detection comes from rules on the metrics), the Live screen shows per-service health, and a rule-based **repair** step plans the cheapest reversible action for a proven cause only, with a gate and a person for risky ones. Repairs are simulated: nothing real is changed. **Not yet run with the real model** (free-model quota); the full graph was exercised only with a scripted test double. See `docs/SUBMISSION.md` section 1a.
- Lab: `/lab` is one animated diagram of the whole product ("the machine"). Pick a case, send it through the eleven stages, and open any stage in a side sheet. The older per-case screens (X-Ray, evidence graph, detection) still have their own URLs. `/about` draws how the parts are stitched together. The proof chain in the verdict chapter links raw data, opened evidence, claims and verdict. The Benchmarks page shows the version lineage and a case-by-version heatmap. Investigator v5 has not been benchmarked (model quota).
- Interface: the Cases, Case File, Benchmarks and Improvement Lab screens use Material Design 3 (seed colour #006A6A, light and dark themes, Roboto Flex, Material Symbols). The other Lab screens are recoloured to the same roles but keep their older layouts. Investigator v5 exists but has not been benchmarked. Tests were not re-run after the Material redesign; the counts below predate it.
- Test counts before the 2026-12-01 interface redesign: backend 501 passed, frontend Vitest 254 passed (typecheck clean), browser end-to-end 44 passed (3 consecutive full runs; the end-to-end suite uses the protocol stub, not a model), `scripts/hooks/check.sh all` PASS.
- **Accepted and disclosed residuals:** the incident ids `ctrl_insufficient` and `ctrl_healthy` hint at the expected outcomes (the runtime investigator does not see ids); score and cap visibility and improved/regressed outcomes remain visible for held-out cases; `GET /api/evaluations/{id}` for a development case returns the ground truth by design. In read-only mode the write controls are disabled in the UI (written, component tests not yet run) and also blocked by the server (403) and by the proxy.

**Not run yet.**
- **v3 promotion.** v3 exists and has dev-suite benchmark results (see the build log, Task 18), but `v1` is still the active version and v3 was not promoted. Repeated v1/v3 pairs have not been run.
- **A complete held-out controlled benchmark of v3.** The stored v3 held-out run failed before finishing. A PetShop held-out benchmark ran on a 16-case sample only (see above); the other 32 held-out PetShop cases and the dev PetShop split were not benchmarked.
- **Interface tests after the redesign.** The Case File interface (`/`, `/case/[id]`, `/benchmarks`) was built without tests, as agreed for that phase. On 2026-12-01 `npx vitest --run` gave 254 passed and 15 failed (the failures expect the old shell text and navigation), typecheck and `next build` pass, and no Playwright run was made. Tests for the new components are still to be written.
- **Live CloudWatch and OpenSearch verification** (no credentials or cluster were available).
- **Public deployment.** Hosting needs the owner's approval and has not been done. The read-only demo stack was built and run on the development machine on 2026-12-01 ([`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)); it is not hosted anywhere.
- **Credentialed Docker secret mount.** The problem recorded in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) (a mode-600 host secret file is unreadable by the container user) is not fixed and not verified; the owner deferred it, and the public demo needs no credentials. A test confirms that an unreadable secrets file is logged by name and error type only and that the backend then starts without a model.
- **Authentication and roles.**

M2 (detection and incident management):
- Metric records (`{"metric": "cpu_pct", "value": 97, "unit": "%"}`) are ingested as metric evidence next to logs.
- Deterministic detector (no model): error bursts, error-rate and metric baselines (skipped with a reason when history is too short), repeated errors, pattern families (timeout, resource, dependency, crash, TLS/auth, latency, change), metric thresholds. Every anomaly cites stored evidence ids. Runs are versioned and append-only, and run automatically after upload.
- Cross-service correlation by time proximity or shared trace/request id, with the earliest observed signal and preceding changes marked. Correlation is explicitly labeled as not establishing causation.
- Incident lifecycle (imported, detected, investigating, diagnosed, reviewed, resolved, plus reopen), severity, affected services, notes, duplicate merge, and an append-only history. The actor is "local-user" until authentication exists.
- Time-series API and a chart drawn from stored evidence, with clickable anomaly windows.

M5 (real observability data and integrations, spec `observability-data-and-integrations`):
- **Public datasets with provenance.**
  - Amazon PetShop RCA (CC-BY-4.0): metrics plus the dataset's original root-cause labels. The labels are evaluator-only, and the dataset's train and test splits become dev and held-out benchmark suites.
  - Loghub samples (Apache, BGL, HDFS, Linux, OpenSSH): no incident labels, so evaluations stay unverified. BGL's alert-label column is removed from the evidence.
  - Pinned fetch scripts: `scripts/datasets/fetch_petshop.py`, `scripts/datasets/fetch_loghub.py`. Only a 3-issue PetShop subset is committed, as test fixtures.
- **Uploads:** CSV, and OTLP/JSON traces and metrics (span parent links become observed dependencies in the graph).
- **Read-only connectors:**
  - AWS CloudWatch Logs (`FilterLogEvents`, default AWS credential chain).
  - OpenSearch (`_search` with `search_after`). The host must be allowlisted, and the password is read from an `INCIDENTIQ_OPENSEARCH_*` environment variable.
  - Both are tested against documented API shapes only. **Live verification is pending: no AWS account or cluster was available.**
- **Monitoring:** sources, bounded syncs with deduplication, freshness (never shown healthy without a successful sync), append-only sync history, persistent notifications, and optional bounded automatic investigation. The scheduler is off by default.
- **Public-demo mode** (`INCIDENTIQ_PUBLIC_DEMO=on`): read-only at both the backend and the proxy. The flag is a separate setting on each process, so set it on **both** the backend and the frontend, and set `INCIDENTIQ_SCHEDULER=off` on the backend. No model key is needed to view saved investigations. In this mode the backend does not seed the five held-out controlled cases. A public-demo compose override (`docker-compose.public-demo.yml`) is written but has not been run. Docker files are prepared. See [`docs/SECURITY_REVIEW.md`](docs/SECURITY_REVIEW.md), [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) and [`docs/DEMO_PLAN.md`](docs/DEMO_PLAN.md). **Nothing is deployed.**

Incident X-Ray V1 (route `/xray/<incidentId>`, tag `xray-v1`; reuses existing read APIs):
- A service-versus-time evidence canvas with clusters, keyboard navigation and an inspector that shows the stored record with full provenance.
- An Investigation tab (saved-run provenance, cited-evidence rings, invalid and missing citations, labeled "saved run, not live") and a Trust tab (verification status, score, cap, failures, flagged evidence; confidence is self-reported and no ground truth is shown).
- Links to and from the Evidence Graph (`?evidence=<id>`) and the evidence chip. One backend change: `GET /api/incidents/{id}/evidence` accepts optional `limit` (1 to 500), `offset` and `order` (`line` or `time`) and returns `total` and `truncated`; defaults are unchanged.
- **Not yet signed off:** the owner has reviewed the layout after fixes but has not given final visual acceptance (no `xray-v1-accepted` tag). At 390 px the timeline is narrow, and widths of 900 to 1100 px were not captured.

M4 (Kiro integration and improvement loop, spec `kiro-improvement-loop`):
- Investigator versions are files in `backend/agent_config/` (`investigator.vN.json` plus `.system.md`). The active version is persisted, used for new runs, and changed only through a guarded activation that needs two completed benchmarks and no regressions (or a stated reason / forced override, both recorded). Rollback is one click and is recorded.
- A failing evaluation can become an improvement proposal: templated suggestion, failure codes, trace steps and evidence ids, a suspected reason marked as a hypothesis, target files, regression cases and a Markdown task for Kiro. Proposals never contain label text.
- Benchmarks rerun every labeled case with a chosen version (one benchmark at a time) and compare case by case (improved, regressed, unchanged, incomparable), with warnings when models or evaluator versions differ or the protocol stub was used.
- Read-only MCP server (`backend/mcp_server/`) with 10 tools for Kiro. Kiro hooks in `.kiro/hooks/` (checks after spec tasks, evaluator checks on save, manifest validation, a PreToolUse guard that blocks label access in investigator code), scoped steering in `.kiro/steering/`, and three custom development agents in `.kiro/agents/`.
- `investigator.v2` was written in this workflow from a **stub-derived** proposal (`prop_4af6fa5772bd4e1b`, from a protocol-stub run). With the protocol stub its benchmark was unchanged on all 4 cases (the stub ignores prompts), so the guard blocked promotion. The real-model benchmark of 2026-11-29 then measured v1 against v2 (1 improved, 2 regressed, 1 unchanged, n = 4), the guard blocked promotion again (`regressions:2`), and the owner rejected it. **v2 is not shown to be better than v1.** See "What has and has not been run" above.

To connect the MCP server to Kiro, copy the ready config (agent writes to `.kiro/settings/` are blocked by a workspace permission rule):

```bash
mkdir -p .kiro/settings && cp backend/mcp_server/kiro-mcp.json .kiro/settings/mcp.json
```

M3 (evidence graph, spec `evidence-graph-and-explorer`):
- `/graph/{incident}` draws services, evidence, anomalies, correlation groups, change events, AI hypotheses and the diagnosis from persisted records only. Every link has a provenance and one of four classes: observed (stated by a record), correlated (deterministic grouping, not causal), AI-inferred (model claim), verified (a saved labeled evaluation matched the diagnosis).
- Service dependencies are drawn only from `span_id`/`parent_span_id` fields in uploaded evidence; none are guessed from log text. There is no "causes" link type.
- Clicking a node opens the stored record (original evidence row, rule details, AI claim with links to its run and evaluation). Filters, an AI-link toggle, a hypothesis explorer and a timeline of evidence, detection, investigations and evaluations are included.

M1 (investigation and evaluation):

Implemented:
- Evidence ingestion with provenance, UTC-normalized timestamps, redaction and versioned SQLite migrations. Four labeled **controlled synthetic** cases, plus user uploads (always unlabeled).
- Evidence-grounded investigator: configurable OpenAI-compatible model adapter, four read-only bounded tools, a typed answer, citation validation (a cited id must exist in the incident and must have been returned by a tool in the same run), run limits, cancellation, restart recovery.
- Durable, append-only run, step, citation and evaluation records.
- Independent deterministic evaluator (no model calls): labeled vs unlabeled behavior, citation integrity, unsupported claims, loop detection, tool use, insufficient-evidence handling, a transparent score with a critical-failure cap. See [`docs/EVALUATION.md`](docs/EVALUATION.md).
- Next.js screens (App Router): Incident Explorer, AI Investigation Studio (polling, report, tool trace, clickable citations), Evaluation Lab (scorecard and history).
- Backend pytest and frontend Vitest suites.

**Real-model status:** this slice was first built and tested against a local HTTP protocol stub and a scripted test provider (no credentials were available at the time). A free OpenRouter model has since been used for real investigations and evaluations, summarized in "What has and has not been run" at the top of this file and recorded in `docs/KIRO_BUILD_LOG.md` and the app's database. Those results are small-sample development-suite results. The stub and scripted providers remain in the tests and in the browser end-to-end suite, and their runs are labeled `protocol-stub`.

**Not implemented:** authentication and roles (required before any writable public deployment), alert-payload import, CloudWatch Metrics and AWS X-Ray, OTLP protobuf and gRPC endpoints, Crew, hosted deployment. See [`docs/ROADMAP.md`](docs/ROADMAP.md).

Local development only. The API is unauthenticated and must not be exposed publicly.

## Quick start (local)

Requirements: Python 3.12+, Node.js 20.19+ or 22.12+, Kiro IDE.

### Backend

```bash
cd backend
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
python -m pip install -r requirements.txt

# Optional: enable the AI investigator. Either export the variables below, or copy backend/.env.example to
# backend/.env (git-ignored; run chmod 600 on it). The backend loads backend/.env at start-up and real
# environment variables take precedence. Only INCIDENTIQ_* names are read. The browser never sees them.
# Model policy: OpenRouter free models only ($0 inference). Paid ids, router ids (openrouter/free, openrouter/auto)
# and other hosts are rejected; the model is checked in the public OpenRouter catalog before investigations start.
export INCIDENTIQ_MODEL_PROVIDER=openai_compatible
export INCIDENTIQ_MODEL_ID=nvidia/nemotron-3.5-super-vl:free
export INCIDENTIQ_MODEL_API_KEY=<openrouter key>
export INCIDENTIQ_MODEL_BASE_URL=https://openrouter.ai/api/v1
python -m app.model_probe          # 2 free requests: tool calling and JSON answer check

uvicorn app.main:app --reload --port 8000
```

Open http://localhost:8000/docs. Four controlled cases are seeded on first start; existing incidents are never modified. Without the model variables the app still works for browsing, and starting an investigation returns `503` naming the missing variables. Uploaded and live-connector incidents are not sent to free remote models (HTTP 403), because free endpoints may log prompts. Free models are limited to 20 requests per minute and 50 or 1000 requests per day, depending on the account. See `docs/REAL_MODEL_VERIFICATION.md` for the policy, limits and runbook.

Both servers start together with `scripts/start.sh` (`--build` for a production build).
### Frontend (separate terminal)

Next.js App Router + TypeScript + Tailwind CSS.

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:3000 (the dev script uses port 3000; free it first if something else is listening). The browser only talks to the Next.js origin. Next.js proxies `/api/*` and `/health` server-side to FastAPI at `INCIDENTIQ_API_URL` (default `http://127.0.0.1:8000`, see `frontend/.env.example`). That variable is read at request time and never sent to the browser.

### Tests

```bash
cd backend && python -m pytest -q
cd frontend && npm test && npm run typecheck && npm run build
# Browser E2E (needs: npx playwright install chromium). Starts its own FastAPI (port 8100, throwaway DB),
# a protocol stub in place of the model (port 4010) and the Next.js build (port 3100).
cd frontend && npm run e2e
```

The E2E stub is not a model: its runs show model id `protocol-stub` and only verify the UI workflow.

## API quick reference

- `GET /health`: status, `ai_investigator_available`, reason, evaluator version.
- `GET /api/incidents`, `GET /api/incidents/{id}`, `GET /api/incidents/{id}/evidence?query=...`, `POST /api/incidents/upload`.
- `GET /api/evidence/{evidence_id}`: one evidence row (used by citation links).
- `POST /api/incidents/{id}/investigations`: start a run (`202`; `404`; `409` if one is active; `503` if no model is configured).
- `GET /api/incidents/{id}/investigations`, `GET /api/investigations/{run_id}`, `GET /api/investigations/{run_id}/steps`, `POST /api/investigations/{run_id}/cancel`.
- `POST /api/investigations/{run_id}/evaluations`, `GET /api/investigations/{run_id}/evaluations`, `GET /api/evaluations/{id}`.
- `POST|GET /api/incidents/{id}/detections`, `GET /api/detections/{run_id}`, `GET /api/incidents/{id}/timeseries?bucket_seconds=&include_merged=`.
- `POST /api/incidents/{id}/status|severity|services|notes|merge`, `GET /api/incidents/{id}/history`.
- `GET /api/incidents/{id}/graph?run_id=&detection_run_id=&service=&min_level=&since=&until=&max_nodes=`, `GET /api/incidents/{id}/timeline?limit=`.
- `GET /api/agent-versions`, `POST /api/agent-versions/{v}/activate`, `POST /api/agent-versions/rollback`.
- `POST /api/evaluations/{id}/proposals`, `GET /api/proposals[/{id}[/kiro-task]]`, `POST /api/proposals/{id}/status`.
- `POST|GET /api/benchmarks` (`suite`: controlled or petshop; `split`: dev or heldout), `GET /api/benchmarks/{id}`, `GET /api/benchmarks/compare?baseline=&candidate=`, `GET /api/regressions`.
- `GET /api/datasets`, `POST /api/datasets/petshop/import`, `POST /api/datasets/loghub/import`.
- `GET|POST /api/sources`, `GET /api/sources/{id}`, `POST /api/sources/{id}/sync|enabled`, `GET /api/sources/{id}/syncs`.
- `GET /api/notifications`, `POST /api/notifications/{id}/read`, `POST /api/notifications/read-all`.

### Running an investigation (once a model is configured)

```bash
curl -X POST http://localhost:8000/api/incidents/sample_checkout/investigations   # returns the run id
curl http://localhost:8000/api/investigations/<run_id>                            # status, answer, citations
curl http://localhost:8000/api/investigations/<run_id>/steps                      # tool trace
curl -X POST http://localhost:8000/api/investigations/<run_id>/evaluations        # independent evaluation
```

The same flow is available in the AI Investigation and Evaluation Lab screens.

## Public datasets (optional)

```bash
python3 scripts/datasets/fetch_petshop.py        # 68 issues + graphs at a pinned commit: 140 files, 2.3 MB (--include-normal adds ~16 MB)
python3 scripts/datasets/fetch_loghub.py         # 5 Loghub 2k samples
# then import from the Data Sources screen, or:
curl -X POST localhost:8000/api/datasets/petshop/import -H 'content-type: application/json' -d '{}'
```
Licenses and citations: [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

## Integrity and provenance

The built-in incidents are **synthetic and controlled**, not AWS or production data. Their labels live in `datasets/controlled/*_manifest.json` and are read only by the evaluator. The investigator sees neutral source aliases (`file-1:3`), never file names, titles that state the answer, or labels. Real benchmark cases come later with attribution and permissions. No evaluation score is precomputed or hardcoded.

## Hackathon checklist

Draft submission text and the list of claims not made: [`docs/SUBMISSION.md`](docs/SUBMISSION.md). Nothing has been pushed, published or submitted.

Submit before December 4, 2026 at 2:00 PM Pacific. Submission needs a public GitHub repository including source and a visible open-source license, the root `.kiro/` folder, a functional application or test URL, a public YouTube demo under 3 minutes, and a truthful Kiro-usage writeup. An MIT LICENSE file is included with generic contributor attribution; review it before publication.
