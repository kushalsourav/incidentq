# Design Document

## Overview

This design turns the `submission-freeze-readiness` requirements into a concrete, freeze-safe plan for the existing IncidentIQ codebase (FastAPI backend in `backend/app/`, Next.js App Router frontend in `frontend/`, SQLite store). It adds no module and rewrites no framework. The work is: verify the independent audit, run a real-model v1/v2 paired benchmark and stop at a mandatory gate, add held-out robustness cases without leaking labels, build a sanitized public demo, and produce honest submission materials.

The design is organized around four phases plus an audit-verification step, matching the requirements. Each phase is a procedure (`Readiness_Workflow`) that Kiro executes using existing endpoints, scripts and tests, writing results to `docs/KIRO_BUILD_LOG.md`. Code changes are limited to proven defects, each gated by a failing test first (Requirement 12), and to small additive hardening of leak isolation, the demo snapshot builder and the Docker secret mount.

Key facts the design builds on, read from the current source:

- The only promotion path is `POST /api/agent-versions/{version}/activate`, which calls `versions.activate`; the guard `versions.check_promotion` is pure and can be evaluated read-only (`backend/app/improvement/versions.py:85`).
- Benchmarks run through `benchmark.create` + `benchmark.execute`, one at a time (`one_running_benchmark` partial index, `backend/app/store.py` MIGRATION_005), with a fail-closed capacity check (`benchmark._check_capacity`, `backend/app/improvement/benchmark.py:118`).
- Capacity comes only from OpenRouter's reported counter via `provider.capacity()` → `model_policy.key_capacity` → `free_model_daily_requests {used, limit, remaining}`; the worst case is `estimate_requests(cases, max_steps)` and the reserve is `reserve_requests()` (default 10).
- Read-only/public-demo enforcement already exists in two layers: `ReadOnlyMiddleware` (`backend/app/readonly.py`) and the Next.js proxy `forward` (`frontend/src/server/backend-proxy.ts`). `INCIDENTIQ_PUBLIC_DEMO=on` forces read-only in both; the scheduler is already disabled on read-only (`backend/app/monitoring/scheduler.py:13`).
- Labels are evaluator-only (`backend/app/evaluation/labels.py`), stripped from MCP output by `_strip_labels` (`backend/mcp_server/server.py`) and from the read API by `strip_label_details` / `_hide_heldout` (`backend/app/evaluation/service.py`).

The design also records that several existing strings reveal expected outcomes (for example the incident ids `ctrl_insufficient`/`ctrl_healthy`, and the fixed message "Run claimed a root cause where the labeled case expects none"). These are handled as Indirect_Leaks under Requirement 10, with the id rename left as a pending user decision (Requirement 10.21).

## Architecture

### Phase flow and the stop-and-report gate

```mermaid
flowchart TD
    A[Audit verification\nR1] --> P1
    subgraph P1[Phase 1 — real-model paired benchmark]
      B[Capacity + catalog check\nR2] --> C[Confirm prior runs + backup DB\nR3]
      C --> D[v1 benchmark\nR4]
      D --> E[v2 benchmark\nR4]
      E --> F[Compare + inspect traces\nR5]
      F --> G[check_promotion read-only\nR5.7]
      G --> RR[reliability-reviewer review\nR19.4]
      RR --> GATE{{Stop-and-report GATE\nR6 — mandatory}}
    end
    GATE -->|User decision only| H[activate v2 via endpoint if allowed\nR6.6]
    GATE --> P2[Phase 2 — held-out robustness\nR8, R9, R10, R11]
    P2 --> P3[Phase 3 — public demo\nR13..R17]
    P3 --> P4[Phase 4 — Kiro + submission proof\nR18..R23, R25]
    H -.-> P2
```

The gate (Requirement 6) is the architectural centre. Until the User gives an explicit promotion decision, the workflow:

- makes no call to `activate` or `rollback` (no `/api/agent-versions/*/activate`, no `/api/agent-versions/rollback`);
- never passes `force: true` and never supplies a `reason` purely to satisfy `no_improvement_needs_reason`;
- creates or modifies no `backend/agent_config/investigator.v*.{json,system.md}` file;
- leaves `active_agent_version` unset/at `v1`.

The guard verdict is computed by calling `check_promotion(active, candidate, baseline_bm, cand_bm, comparison, reason)` directly (a pure read), never through `activate`. This is safe because `check_promotion` touches no database and has no side effects.

### Capacity budgeting

```mermaid
sequenceDiagram
    participant W as Readiness_Workflow
    participant MP as model_probe --capacity-only
    participant OR as OpenRouter key endpoint
    participant BM as benchmark.create / _check_capacity
    W->>MP: run before each benchmark
    MP->>OR: GET key limits (no completions)
    OR-->>MP: free_model_daily_requests {used, limit, remaining}
    MP-->>W: Remaining_Allowance (report names/lengths only, never the key)
    W->>W: Request_Budget = probe + catalog + Σ(cases×max_steps) + reserve
    alt remaining >= needed + reserve
        W->>BM: POST /api/benchmarks
        BM->>BM: _check_capacity re-verifies, fails closed
    else insufficient
        W->>W: record skip + day-by-day schedule, wait for User
    end
```

`max_steps` per version comes from each agent config's `limits.max_steps` (`versions.config_for(version).limits.max_steps`). The spec records v1 worst case 4×8=32 and v2 4×10=40 for the controlled dev suite; the design reads the live value rather than assuming it.

### Label-isolation boundary

The investigator and MCP clients see only Observed_Symptom_Data and non-label identifiers; the evaluator alone sees Labels. The existing one-way import rule (`test_evaluation_never_imports_into_investigator_direction_is_one_way`) and the `guard-label-leak` PreToolUse hook enforce the code boundary. This design extends the *output* boundary: it hardens the fixed strings that currently paraphrase expected outcomes, and adds provenance-based leak tests for PetShop (title/metadata derived only from telemetry) plus indirect-leak tests for MCP.

```mermaid
flowchart LR
    subgraph Evaluator-only
      L[Labels: expected_outcome, root_cause,\nnotes, match policy]
    end
    subgraph Investigator / MCP visible
      T[Incident title, file aliases file-1..N,\nsource metadata, evidence rows]
    end
    L -. never crosses .-> T
    T -->|Observed_Symptom_Data: PetShop target node/metric,\nmetric cells| T
```

## Components and Interfaces

This section lists the components the workflow uses or changes, by phase. Existing files are referenced with paths; new artifacts are additive.

### Audit verification (Requirement 1)

- Uses: `git rev-parse HEAD`, `git status`, `.venv/bin/python -m pytest -q` (backend), `npm run typecheck` + `npm test` (frontend).
- Produces: the **Audit_Verification_Record** section of `docs/KIRO_BUILD_LOG.md`, classifying each P0/P1/P2 finding as confirmed / refuted / partially confirmed / not checkable / Deferred_Finding, each with file+line, command output or commit evidence.
- For audit finding P1-8 (deadline vs. 429 pacing), adds a **failing-first** test in `backend/tests/test_runner.py` using a synthetic clock and scripted 429 responses against `runner.execute_run` + `openai_compatible.complete`, confirming or refuting before any code change (Requirement 1.4, 1.8). The adapter's `_pace`/`_retry_wait`/`complete` are the surface under test; the runner computes `remaining = limits.total_timeout_s - (time.monotonic() - started)` and passes `timeout=min(model_call_timeout_s, remaining)`, so the test checks whether retry/pace sleeps can push total wall-clock past `total_timeout_s`.
- Commits `docs/CODE_AUDIT_2026-11-29.md` with a message identifying it as an independent audit not authored by Kiro (Requirement 1.7).

### Phase 1 — model and capacity (Requirement 2, 3)

- `model_probe.probe(capacity_only=True)` → records `free_model_daily_requests` limit/used/remaining. Credentials are reported as variable name + value length only; the probe already never prints the key, label or base URL.
- `model_policy.verify_model` (Catalog_Verification) → confirms Primary_Model listed, all prices 0, `tools` supported; stores an append-only `model_verifications` row and endpoint snapshot names.
- `model_probe.probe()` (full) → records requested vs served model, finish reasons, tokens, cost, retries, latency, counter before/after.
- `GET /api/model/capacity` and `benchmark.reserve_requests()` → inputs to the Request_Budget record.
- Persistence check (Requirement 3): read the four runs and eight evaluations through the read API (`GET /api/investigations/...`, `GET /api/evaluations/{id}`), compare scores/failure codes/hashes to the 2026-11-28 Build_Log entry. Back up `backend/data/incidentiq.sqlite` with the **SQLite backup API** (`sqlite3.Connection.backup`) before any benchmark.

### Phase 1 — paired benchmark and comparison (Requirement 4, 5, 6, 7)

- `POST /api/benchmarks` with `{agent_version, suite:"controlled", split:"dev", model_id:Primary_Model}` for v1, then v2. `benchmark.create` enforces `_check_capacity` (fail-closed) and the single-running-benchmark index.
- `GET /api/benchmarks/{bid}` and `GET /api/benchmarks/compare?baseline&candidate` → per-case outcomes via `compare.compare`.
- Per-run trace inspection via `GET /api/investigations/{run_id}` (steps, citations, served model, cost, tokens, failure reason) and the run's `served_models_json`, `cost_total`, `upstream_providers_json`.
- Guard verdict: call `versions.check_promotion` directly with the two benchmark dicts and the comparison. No write.
- **reliability-reviewer** custom agent (read-only, `tools: ["read"]`) reviews Phase 1 results before the Phase1_Report (Requirement 19.4); its verdict is included in the report.
- Output: **Phase1_Report** to the User + a Build_Log entry with all ids, per-case scores, guard reasons, requests used, model id, snapshot names, evaluator version, scoring config hash. Marked real-model / Stub_Run / not-run.

### Phase 2 — held-out robustness (Requirement 8, 9, 10, 11)

- `scripts/datasets/fetch_petshop.py` at commit `2e96f937...` → **Heldout_PetShop_Subset** (explicit upstream `test`-split issue paths; SHA-256 per file recorded). Imported by `datasets/petshop.import_petshop` (split `test`→`heldout`).
- New **Heldout_Controlled_Cases** under `datasets/controlled/` with `kind:"controlled-synthetic"`, `split:"heldout"`, `schema_version:2`, written from a scenario description recorded before the evidence, using services/wording distinct from `case_002`/`case_004` and from `investigator.v2.system.md`.
- `benchmark.create(suite, split="heldout")` → held-out paired benchmarks, subject to `_check_capacity`.
- Leak hardening (code changes, each additive and test-gated):
  - `backend/app/evaluation/metrics.py`: the `root_cause_accuracy` NA note (`"Label expects '{expected_outcome}'..."`, line 112) and the `insufficient_evidence_handling` FAIL message/`details.expected|claimed` (line 239) carry label-derived outcome words into metric JSON that the MCP/read API return for *every* case. The design replaces the outcome-naming text with a fixed, outcome-neutral string for metric `criteria`/`details`, keeping the metric *status* and evidence refs (which the evaluator needs) intact. The label-derived value stays only in the ground-truth path.
  - `backend/mcp_server/server.py` `_strip_labels` and `backend/app/evaluation/service.py` `strip_label_details`: the replacement message "Run claimed a root cause where the labeled case expects none." itself states the expected outcome (Indirect_Leak). Replace with a fixed code-only message (e.g. the failure code with no outcome wording), and for `split=="heldout"` withhold the `insufficient_evidence_handling` status and the `INSUFFICIENT_EVIDENCE` code entirely (Requirement 10.29).
  - `backend/app/improvement/proposals.py` TEMPLATES `INSUFFICIENT_EVIDENCE.weakness` ("expects none") — reworded to describe the failure code without naming the expected outcome, preserving provenance between the Stub_Derived_Proposal and new Real_Model_Proposals (Requirement 25).
  - `backend/app/datasets/petshop.py`: confirm title and source metadata derive only from `target.target` (observed node/metric/agg/timestamp) and dataset identifiers, never from `root_cause`/`metadata`. No change to telemetry content; observed symptom nodes are kept verbatim even when they coincide with the root-cause component (counted and reported, Requirement 10.9, 10.11).
- New tests (Requirement 10.3, 10.7, 10.8, 10.12, 10.14–10.20): provenance tests in `test_datasets.py`, indirect-leak tests in `test_mcp_server.py`, title/id leak tests in `test_boundaries.py`.
- Separate reporting (Requirement 11): controlled-dev, controlled-heldout and PetShop-heldout in separate tables naming the match policy (`keywords` vs `component_only`) and label source; root-cause accuracy per suite; small-sample caveat under 10 cases.

### Phase 3 — public demo (Requirement 13, 14, 15, 16, 17)

- **Snapshot_Builder** (new script, e.g. `scripts/demo/build_snapshot.py`): uses `sqlite3` backup API from a source DB; keeps selected real-model runs + steps + citations + evaluations + model metadata + all hashes byte-identical; excludes `sources`, `source_syncs`, user-upload/live-cloudwatch/live-opensearch incidents and their dependents; scans for secret patterns and fails on any match; writes a manifest (included ids + source and snapshot checksums). Deterministic (same source → identical row content). Kept out of Git unless the User authorizes (Requirement 13.9, default).
- **Final build, judge mode and keep-alive** (after this plan): `INCIDENTIQ_JUDGE_MODE` (`backend/app/judge.py`) keeps reading open and requires the shared code in the `X-Judge-Code` header for every non-GET request. The code itself is set only in `INCIDENTIQ_JUDGE_CODE` and never in the repository. Daily limits: `INCIDENTIQ_JUDGE_LOOPS_PER_DAY`, `INCIDENTIQ_JUDGE_SHIFTS_PER_DAY`, `INCIDENTIQ_JUDGE_INVESTIGATIONS_PER_DAY`. `INCIDENTIQ_JUDGE_CHAMPION` names the version the loop starts from (v4). Every start copies `INCIDENTIQ_DEMO_SNAPSHOT_FILE`, built by `scripts/demo/build_snapshot.py --judge` (catalog incidents only, newest finished run per incident, plus runs kept by benchmark cases). `backend/app/keepalive.py` serves `GET /ping` and pings the public https address every 5 to 10 minutes. The demo snapshot is committed under `deploy/snapshot/`. The 10-incident catalog and 6 samples across 4 datasets (PetShop, RCAEval, LogHub, examples) are in `backend/app/catalog.py`.
- **Public read-only** (Requirement 14): already enforced by `ReadOnlyMiddleware` + proxy. New test enumerates every non-GET route on the FastAPI app and asserts 403 under `INCIDENTIQ_PUBLIC_DEMO=on`. Confirm with a search that no `NEXT_PUBLIC_` variable holds a backend address/secret.
- **Docker secret fix** (Requirement 15): Compose bind-mounts `./backend/.env.compose` as a file secret. On non-swarm Compose the `uid`/`gid`/`mode` fields are ignored and the file keeps its host ownership/mode, so a host-side `chmod 600` owned by another uid is unreadable by container uid 10001 ([compose file-based secrets keep the host file's owner and mode](https://github.com/tmatens/compose-lint/blob/main/docs/rules/CL-0020.md); content rephrased for compliance). The fix keeps the host file not world/group-readable and makes it readable by the container user without running as root — by aligning the host file owner to uid 10001 (documented `chown 10001 backend/.env.compose`, already noted in `docs/DEPLOYMENT.md:21`) **or** running the backend service with `user: "<hostuid>:<hostgid>"` matching the host owner. `envfile.load_env_file` already fails safe: unreadable file → warning (name + error type only) → start without a model (Requirement 15.3). Public demo starts with an empty/absent secret and no credentials.
- **Container startup/persistence** (Requirement 16): `docker compose config`, build, start, restart, `/health` (`read_only:true`), incident list on `127.0.0.1`; pin base image digests; re-run `npm audit --omit=dev` and `pip-audit`.
- **HTTPS deployment** (Requirement 17): instructions only in `docs/DEPLOYMENT.md` (TLS, HSTS, GET/HEAD-only `/api/*`, 1 MiB body limit, per-IP rate limiting). No deployment without explicit User approval; described as "prepared, not deployed" everywhere.

### Phase 4 — Kiro and submission proof (Requirement 18, 19, 20, 21, 22, 23, 25)

- MCP: ask the User to create `.kiro/settings/mcp.json` from `backend/mcp_server/kiro-mcp.json` (agent writes to `.kiro/settings/` are denied). Invoke `list_incidents`, `get_investigation`, `get_evaluation`, `compare_benchmarks` from Kiro against real records; record tool names, args, result summaries. If it does not connect, record the error and describe MCP as tested over stdio but not connected (Requirement 18.3).
- Hooks: record firing of `validate-benchmark-manifests` (on held-out manifest save), `checks-after-spec-task` (on task completion), `evaluator-change-check`, `guard-label-leak` (Requirement 19).
- Custom agents: record reliability-reviewer (and any other) invocation, configured vs reported tools, task, outcome; reconcile Build_Log and Submission_Materials (Requirement 19.7).
- Docs: update `README.md`, `docs/ROADMAP.md`, `docs/DEMO_PLAN.md` to state the four real-model v1 runs of 2026-11-28 and remove "no real-model investigation" claims, keeping all twelve modules and M0–M6; `docs/DEMO_PLAN.md` becomes the under-2:50 **Demo_Script**.
- Provenance (Requirement 25): every document describes `prop_4af6fa5772bd4e1b` as a Stub_Derived_Proposal from the deleted `/tmp/iq_m4demo` DB and v2 as written from it, kept separate from any Real_Model_Proposal.
- Submission_Materials (Requirement 23): setup, license, `THIRD_PARTY_NOTICES.md` (PetShop CC-BY-4.0, Loghub), Kiro-usage summary, Frankenstein rationale; `.kiro/` at repo root and tracked; secret scan of Git-tracked files; confirm `.env`, `.env.compose`, SQLite DBs untracked.

### Retroactive gate checks (Requirement 10.23–10.28)

Artifacts (new agent configs, proposals) may be *used* before the three **Gate_Checks** (`test_agent_config_and_prompt_contain_no_labels`, `guard-label-leak`, `proposals.contains_label_text`) finish, but a *result* enters the Phase1_Report, promotion evidence or Submission_Materials only after all three pass for that artifact. A failing retroactive check logs the failing check + artifact + affected run/benchmark/evaluation ids, marks those results invalid in reports (rows stay append-only), and triggers the Requirement 10.5 leak fix before any further held-out benchmark.

## Data Models

No schema migration is required; the design reuses existing tables (`backend/app/store.py`). The relevant records:

- **investigation_runs**: `id, incident_id, status, failure_reason, agent_config_version, agent_config_hash, provider, model_id, served_models_json, upstream_providers_json, cost_total, tokens_in/out, answer_json, content_hash`. Read for trace inspection and prior-run confirmation.
- **evaluations** (append-only, update-blocked by trigger): `id, run_id, evaluator_version, scoring_config_version, scoring_config_hash, run_content_hash, verification_status, label_hash, overall_score, score_cap_applied, metrics_json, failures_json, provider, model_id`.
- **benchmark_runs**: `id, agent_version, agent_config_hash, status, provider, model_id, suite, split, model_verification_id, model_endpoints_json`. **benchmark_cases**: `benchmark_id, incident_id, status, run_id, evaluation_id, error`.
- **agent_version_events** (append-only, update+delete blocked): records `promotion_blocked`, `forced`, `activated`, `activated_without_improvement`, `rolled_back`. The gate keeps this table unchanged until a User decision.
- **model_verifications** (append-only): catalog verification + endpoint snapshot (`details_json.endpoints[].name` carries the dated snapshot).
- **app_settings**: `active_agent_version` (absent ⇒ defaults to v1 via `versions.active_version`).
- **improvement_proposals** / **proposal_events** (append-only): source run/evaluation/version, failure codes, body, status.

Manifest / label model (`backend/app/evaluation/labels.py`, schema_version 2):

- **Label** (evaluator-only): `case_id, incident_id, kind, expected_outcome ∈ {root_cause, insufficient_evidence, healthy}, root_cause: RootCauseLabel|None, supporting/contradicting/context refs, suite, split ∈ {dev, heldout}, provenance, digest`.
- **RootCauseLabel**: `text, component, aliases, mechanism_groups, match_policy ∈ {keywords, component_only}`.
- **Observed_Symptom_Data** (investigator-visible): incident title, file aliases `file-1..N`, evidence rows (`id ev_<hash>, ts_utc, service, level, message, kind, source_alias, source_line`), and for PetShop the `target.target` node/metric/agg/timestamp and metric cells.
- **Label_Field** (never investigator-visible): manifest `expected_outcome`, `ground_truth` (incl. PetShop `target.json` `root_cause` + `metadata`), fault-type names, expected-outcome values.

New artifacts (no schema change):

- Heldout_PetShop_Subset: upstream raw files under `datasets/external/petshop/raw/...` + generated manifests under `datasets/external/petshop/manifests/`.
- Heldout_Controlled_Cases: `datasets/controlled/case_00N.jsonl` + `case_00N_manifest.json` (split `heldout`).
- Demo_Snapshot: standalone SQLite file + JSON manifest, outside Git by default.
- Audit_Verification_Record, Phase1_Report entry, provenance notes: sections appended to `docs/KIRO_BUILD_LOG.md`.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Most of this spec is a development-time procedure whose criteria are integration, smoke or record-keeping obligations (see Testing Strategy). The properties below cover the pure, deterministic logic where "for all inputs" is meaningful: the capacity gate, the promotion guard and stop-and-report gate, label-leak isolation, the snapshot builder and public-demo route blocking.

### Property 1: Capacity gate boundary and request-estimate monotonicity

*For any* reported remaining free-request count `r`, case count `n ≥ 0`, step limit `s ≥ 1` and reserve `k ≥ 0`, `benchmark._check_capacity` starts a benchmark if and only if `r ≥ estimate_requests(n, s) + k`, and refuses (fails closed) whenever capacity is unavailable; furthermore `estimate_requests` is non-decreasing in both `n` and `s`.

**Validates: Requirements 2.12, 4.2**

### Property 2: The stop-and-report gate takes no activation action before a User decision

*For any* pair of stored benchmarks and any comparison state (including missing, failed, incomparable, improved or regressed), computing the Phase 1 guard verdict and producing the Phase1_Report invokes neither `versions.activate` nor `versions.rollback`, writes no `agent_version_events` row, leaves `active_agent_version` equal to its prior value (defaulting to `v1`), and creates or modifies no `backend/agent_config/investigator.v*` file.

**Validates: Requirements 6.1, 6.4, 6.7, 6.9, 6.10, 6.11, 6.12**

### Property 3: Promotion-guard verdict invariants

*For any* active version, candidate version, baseline/candidate benchmark dicts, comparison and reason, `versions.check_promotion` returns `["already_active"]` exactly when candidate equals active; returns a non-empty reason list whenever either benchmark's model id is a stub (`protocol-stub`), whenever the comparison reports any regressed or incomparable case, or whenever a forced/no-improvement condition applies without a stated reason; and returns an empty list only when two completed, same-model, same-snapshot, same-case-set, consistently-scored benchmarks show at least one improved and zero regressed cases.

**Validates: Requirements 5.7, 6.5**

### Property 4: "v2 is better" wording predicate

*For any* comparison summary, the Phase1_Report describes v2 as better than v1 if and only if the summary reports at least one improved case and zero regressed and zero incomparable cases.

**Validates: Requirements 6.3**

### Property 5: Investigator-visible PetShop text is invariant under label replacement and names no expected outcome

*For any* PetShop issue, rebuilding the incident and manifest with the `target.json` `root_cause` object and `metadata` object (the Label_Fields) replaced by arbitrary different values leaves the incident title, source metadata and every evidence record byte-identical; and none of the title, source metadata or evidence contains an expected-outcome word (`insufficient`, `healthy`, `false alarm`, `transient`, `root cause`) unless that exact text is Observed_Symptom_Data from the issue's own telemetry.

**Validates: Requirements 10.1, 10.2, 10.3, 10.7, 10.8, 10.9, 10.10**

### Property 6: The leak detector flags injected label-derived text

*For any* Label-derived string (a fault-type name, "root cause" wording, or expected-outcome phrasing) injected into an incident title, source metadata field or evidence record, the label-leak test reports a Label_Leak; while any string equal to Observed_Symptom_Data injected into the same field does not.

**Validates: Requirements 10.12**

### Property 7: MCP output carries no indirect leak and is invariant under label replacement

*For any* case of any split and *for any* MCP tool, the tool output contains none of the phrases "expects", "expected", "expects none" or "should find no root cause"; the words "healthy", "transient" and "insufficient" appear only inside verbatim evidence content or investigator-produced answer text; every error and failure message equals the fixed text for its code with no label-chosen wording; and when the cases' Label_Fields are replaced by different values, every count, flag, result ordering and set of returned field names (other than evaluation metric values and scores) stays identical. For a case with split `heldout`, the output withholds every metric status and failure code that names an expected outcome or exists for only one expected outcome, including the `insufficient_evidence_handling` status and the `INSUFFICIENT_EVIDENCE` code.

**Validates: Requirements 10.13, 10.14, 10.15, 10.16, 10.17, 10.18, 10.19, 10.20, 10.29**

### Property 8: Snapshot determinism and included-row byte-identity

*For any* source database, running the Snapshot_Builder twice produces Demo_Snapshot files with identical row content, and every included real-model run, step, citation and evaluation row — together with its run content hash, scoring config hash and label hash — is byte-identical to the corresponding source row.

**Validates: Requirements 13.2, 13.8**

### Property 9: Snapshot exclusion and secret-freedom

*For any* source database, the Demo_Snapshot contains no incident whose provenance is `user-upload`, `live-cloudwatch` or `live-opensearch` (nor that incident's evidence, runs, evaluations or notifications), no row of `sources` or `source_syncs` and no stored credential; and the builder fails whenever any secret pattern (API-key formats, AWS keys, private keys, bearer tokens) matches content that would be included.

**Validates: Requirements 13.3, 13.4, 13.5**

### Property 10: Every non-GET route is blocked in public-demo mode

*For any* route registered on the FastAPI application whose method is not GET, HEAD or OPTIONS, a request while `INCIDENTIQ_PUBLIC_DEMO=on` returns HTTP 403; and the Frontend_Proxy refuses every `/api/*` request whose method is not GET or HEAD before forwarding it to the Backend.

**Validates: Requirements 14.1, 14.2, 14.3**

## Error Handling

- **Capacity unavailable or insufficient.** `_check_capacity` raises `BenchmarkError("capacity", ...)` and fails closed when the counter cannot be read. The workflow records remaining vs needed, reports the earliest run time (after 00:00 UTC reset) and a day-by-day schedule, and waits for the User rather than retrying (Requirement 2.13, 4.4).
- **Policy breach.** If the probe or a benchmark run reports a served model other than the Primary_Model or cost > 0, Phase 1 stops and the run id is reported as a policy breach (Requirement 2.6, 5.5). Catalog verification failure stops Phase 1 with the model unchanged (Requirement 2.4).
- **Benchmark failure/abort.** `benchmark.execute` records per-case status and aborts on `policy_violation`/`rate_limited`, marking the benchmark `failed`; the workflow reports the abort and per-case statuses and starts no replacement (Requirement 4.7). Snapshot mismatch between v1 and v2 marks the pair not comparable (Requirement 4.8).
- **Gate with no comparison.** If Phase 1 ends without a recorded comparison (capacity refusal, failed benchmark, or a not-comparable pair), the Phase1_Report lists the steps that did not complete and waits for a User decision; the gate is never skipped (Requirement 6.7, 6.8).
- **Label leak detected.** A failing leak test (direct or retroactive Gate_Check) blocks further held-out benchmarks until the leak source is fixed; affected results are marked invalid in reports while stored rows stay append-only (Requirement 10.5, 10.25, 10.27, 10.28).
- **Secret in snapshot.** The Snapshot_Builder aborts with a non-zero exit and names the matched pattern category (not the secret) if any secret pattern is found (Requirement 13.5).
- **Unreadable Docker secret.** `envfile.load_env_file` logs the file name and error type only (never content) and the Backend starts without a model (Requirement 15.3).
- **Proxy/backend reachability.** The proxy maps timeouts to 504, unreachable backend to 502, oversized bodies to 413 and non-GET/POST to 405 (existing `forward` behavior); none of these weaken the read-only 403.
- **Append-only integrity.** Any attempt to update or delete `evaluations`, `*_events`, `detection_runs`, `model_verifications` is aborted by existing triggers; the workflow never issues such writes and records invalidity only in the Build_Log and reports.
- **Destructive/authorized actions.** The workflow asks the User before deleting databases/rows, changing secret-file permissions or `.kiro/settings/`, any paid-model use, and any public deployment (Requirement 24.3–24.5, 17.2).

## Testing Strategy

### Property-based tests

The backend currently uses `pytest` and has no property-based library installed. Add **Hypothesis** (`hypothesis`) to `backend/requirements.txt` for Python properties, and **fast-check** (dev dependency) for the frontend proxy property. Do not implement PBT from scratch. Each property test runs a minimum of **100 iterations** and is tagged with a comment:

`# Feature: submission-freeze-readiness, Property N: <property text>`

Mapping of properties to test locations:

| Property | Library | Location |
| --- | --- | --- |
| 1 Capacity gate + monotonicity | Hypothesis | `backend/tests/test_improvement.py` (patch `provider.capacity`, drive `_check_capacity`; assert `estimate_requests` monotonic) |
| 2 Gate takes no activation action | Hypothesis | `backend/tests/test_improvement.py` (spy on `versions.activate`/`rollback`; assert never called, `active_version` and agent_config dir unchanged) |
| 3 check_promotion verdict invariants | Hypothesis | `backend/tests/test_improvement.py` (generate benchmark/comparison dicts) |
| 4 "v2 better" wording predicate | Hypothesis | `backend/tests/test_improvement.py` (pure predicate over summaries) |
| 5 PetShop text label-swap invariance | Hypothesis | `backend/tests/test_datasets.py` (generate `target.json` root_cause/metadata) |
| 6 Leak detector flags injected text | Hypothesis | `backend/tests/test_boundaries.py` |
| 7 MCP indirect-leak absence + invariance | Hypothesis | `backend/tests/test_mcp_server.py` (generate Label_Fields; call each tool) |
| 8 Snapshot determinism + byte-identity | Hypothesis | `backend/tests/test_store_and_cases.py` or new `test_demo_snapshot.py` |
| 9 Snapshot exclusion + secret-free | Hypothesis | same snapshot test module |
| 10 Non-GET routes blocked (backend) | Hypothesis | `backend/tests/test_readonly.py` (enumerate `app.routes`) |
| 10 Non-GET `/api/*` blocked (proxy) | fast-check | `frontend/src/server/backend-proxy.test.ts` |

Property 7 runs only in the environment where the `mcp` dependency is installed; where it is absent (the audit sandbox), it is skipped and the equivalent assertions are exercised directly against `evaluation_service.get_evaluation(..., include_ground_truth=False)` / `strip_label_details` and `proposals` output, which are the functions MCP wraps.

### Unit and example tests

- **Audit deadline finding (Requirement 1.4):** a failing-first example test in `test_runner.py` with a synthetic clock and scripted 429 responses, confirming or refuting whether retry/pacing can exceed `total_timeout_s` before any code change.
- **Prior-run/evaluation confirmation (Requirement 3):** example reads of the four runs and eight evaluations, asserting scores/failure codes/hashes equal the 2026-11-28 record; DB backup via the SQLite backup API.
- **PetShop metric count (Requirement 8.3):** per-issue example asserting imported record count equals non-empty `metrics.csv` cells plus one symptom record, on the committed fixtures (`high_traffic/{train,test}` issues).
- **Re-evaluation identity on the snapshot (Requirement 13.7):** example asserting re-evaluating an included run on the Demo_Snapshot yields identical metrics/score/hashes (determinism is already guarded by the existing `test_deterministic_for_identical_inputs`).
- **Leak-message regression:** example tests asserting the reworded metric/MCP/proposal messages contain no expected-outcome wording for each affected failure code.
- **Existing mandatory tests** for parsers, evidence references, duplicate detection and deterministic evaluator logic must keep passing after every phase (Requirement 24.7).

### Integration and smoke tests

- **Model probe + catalog verification (Requirement 2):** real OpenRouter calls run manually (`.venv/bin/python -m app.model_probe [--capacity-only]`); 1–2 representative executions, not iterated. Served-model/cost/counter recorded.
- **Paired benchmark (Requirement 4, 5):** real-model benchmark execution through `POST /api/benchmarks`; a mocked/stub provider exercises the pipeline mechanics in CI (`protocol-stub`), which the guard correctly refuses as evidence.
- **Container stack (Requirement 15, 16):** `docker compose config/build/up`, `/health` with `read_only:true`, restart persistence, secret-readability as container uid 10001 without root — run manually and recorded in `docs/DEPLOYMENT.md` and the Build_Log. These are infrastructure checks with 1–2 executions, not property tests.
- **MCP/hooks/agents in Kiro (Requirement 18, 19):** observed invocations recorded as evidence; not automatable here.

### Why PBT is not used for the rest

Audit verification, benchmark execution against the real model, container startup, MCP/hook/agent observation, documentation and schedule obligations are either one-shot infrastructure/configuration checks, real external-service calls (expensive, non-varying with input), or record-keeping. Running them 100× would not surface more bugs. They are covered by example-based integration and smoke tests with 1–3 representative executions, as the property-selection guidance prescribes.

### Validation gates per phase

At the end of every phase the full existing suite runs — backend `pytest`, frontend `npm run typecheck`, `npm test`, `npm run e2e` — with counts recorded in the Build_Log (Requirement 24.9). `scripts/hooks/check.sh evaluator` runs after any evaluator/scoring/detection/graph/improvement change; `scripts/hooks/check.sh manifests` after any manifest/case-file save. Any failure is fixed under Requirement 12 before the phase commit.
