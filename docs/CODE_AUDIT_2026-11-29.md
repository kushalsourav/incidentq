IncidentIQ source audit and final delivery plan
Audit date: 2026-11-29
Source: user-uploaded incidentq-review.zip (309 archive entries, ~1.48 MiB uncompressed, all rooted at incidentq/).
Method: inspected project documentation, Kiro specifications and artifacts, FastAPI ingestion/investigation/evaluation/benchmark/security/MCP code, Next.js UI/proxy/routing, tests, Docker configurations, and Kiro's recorded verification results; ran static compilation, independent tests and FastAPI smoke checks. The archived code does not contain the runtime SQLite database or model credentials.
Executive verdict
Keep the current architecture. Freeze broad feature development and prioritize reproducible real-model comparison and a safe, publicly accessible read-only demo. The repository is substantially implemented and testable. The high-leverage remaining work is (1) measure whether v2 improves over v1 without damaging correct diagnoses, (2) use unseen, relevant benchmark cases and authenticate reported evidence, (3) prepare and deploy a sanitized persistent demo, and (4) demonstrate Kiro's actual contribution within three minutes.
Independent verification
- Python source and tests compiled with compileall (PASS).
- Ran backend tests with PYTHONPATH=. pytest -q -p no:cacheprovider --ignore=tests/test_mcp_server.py: 410 passed, 2 failed in ~35 seconds. Both failures are caused by backend/.env.example being missing from the uploaded archive. The user's ZIP exclusion '*/.env.*' also excluded the nonsecret template. This is an archive artifact, not evidence of an app defect.
- Three MCP tests excluded because the sandbox lacks the mcp dependency (mcp>=1.20,<2), and package installation was blocked by unavailable DNS/network. Kiro's own report says these passed in WSL, but we could not independently reproduce them here.
- Independently ran a live FastAPI TestClient smoke check against a temporary SQLite DB with INCIDENTIQ_PUBLIC_DEMO=on: /health HTTP 200 with read_only=true; four controlled cases seeded; incident graph, timeline, detection, time-series and model-status GETs HTTP 200; investigation POST HTTP 403.
- Frontend automated tests and build not independently re-run: the archive excludes node_modules and this sandbox cannot install dependencies. Kiro reports 115 Vitest and 35 Playwright tests, plus a clean Next.js build.
- Kiro's latest build log reports 415 backend tests, consistent with our 410 passes + two missing-template tests + three excluded MCP tests, but those five remain unverified in this environment.
- The ZIP contains no .env and no apparent live OpenRouter credentials. Pattern scans found AWS credential and private-key test fixtures in backend/tests/test_security_hardening.py, not independently identified live secrets. Do not treat pattern scans as a complete secret audit.
- The archive omits .kiro/settings/mcp.json. It may be uncreated or may have been excluded in local workspace; MCP registration inside Kiro is not verified by this ZIP.
Product map (12 modules)
Module	Source evidence	Status
1. Ingestion	backend/app/ingestion.py, importers/, datasets/, connectors/	Implemented; external/live validation partial
2. Detection and management	detection/, incidents_mgmt.py, api_incidents.py	Implemented and tested
3. AI investigator	investigator/, runs_store.py	Implemented; four real OpenRouter runs logged
4. Evidence graph	graph/, api_graph.py, Next.js graph route	Implemented; claims tagged by epistemic status
5. Independent evaluation	evaluation/, scoring_config/	Implemented; keyword matching is a documented limitation
6. Kiro improvement loop	improvement/, versioned agent configs	Implemented; real v1-v2 benchmark remains undone
7. Benchmark lab	PetShop/Loghub parsers, split-aware labels and benchmarks	Implemented; full external data import and held-out run pending
8. Live monitoring	monitoring/, notifications, read-only connector sync	Implemented with fakes; real cloud services unverified
9. Dashboard	Next.js App Router incident/detection/investigation/evaluation/graph/improvements/sources/notifications pages	Implemented; UX needs final demo rehearsal
10. Kiro native work	5 specs, 6 steering files, 4 hooks, 3 agents, MCP server with 10 tools	Artifacts present; MCP registration not verified here
11. Security and access	read-only middleware, redaction, proxy, source allowlists	Read-only demo possible; authentication/roles absent
12. Testing, delivery and public demo	tests, Dockerfiles, compose, docs	Test-heavy; not deployed or published per archived docs


Real AI result, as recorded in docs/KIRO_BUILD_LOG.md
The build log documents four genuine v1 Nemotron nvidia/nemotron-3.5-super-vl:free investigations, all zero reported cost, with persisted tool traces and evaluations. These are log-derived, not independently replayed here (database not in ZIP):
Incident	Score	Result
sample_checkout	90.91	Correct root-cause diagnosis
ctrl_insufficient	40.00 capped	Incorrect diagnosis when evidence was insufficient
ctrl_misleading	92.42	Correct diagnosis, one bad evidence-ID tool request
ctrl_healthy	40.00 capped	Incorrect confident diagnosis of a transient/recovered event


The most valuable next proof is whether v2 reduces false diagnoses without sacrificing the two correct results. Do not claim a quality improvement before a real, comparable benchmark. The 4 controlled cases are small and v2 was influenced by their failures; treat them as a development suite, not proof of generalization.
Priority findings
P0: before deployment/submission
1. Run comparable v1 vs v2 inference using the updated key. Run cd backend && .venv/bin/python -m app.model_probe --capacity-only and verify the actual quota (the previous account was 50/day; a newly installed key may be on a different allowance). Run the tool-calling probe, then both versions sequentially against the same labeled cases, with the same fixed model, evaluator, scoring config, source data and model snapshot. Check failed/timeout cases, evidence citations, abstention and tool correctness; do not auto-promote. Key source files: backend/app/api_model.py, improvement/benchmark.py, improvement/versions.py.
2. Add genuinely unseen abstention/healthy cases. The current PetShop component-only root-cause labels help test root-cause localization but are not a held-out test of the exact failure mode seen on ctrl_insufficient and ctrl_healthy. Create a separate held-out set designed independently from v2 (do not put hidden answers in titles, prompts or investigator code). Preserve labels exclusively in the evaluator.
3. Create and verify a sanitized demo database. The ZIP excludes databases, so genuine investigations are currently evidenced by the log, not a deployable artifact. Copy selected real-model investigation/evaluation traces using SQLite backup, remove all user uploads/live-source data and secret-bearing content, verify ground-truth access rules, preserve hashes and scores, and test the copy after a cold restart. Show "saved real-model run" vs "live investigation" accurately.
4. Public deployment is not complete. Make an authorized HTTPS deployment of Next.js + FastAPI using a persistent volume and INCIDENTIQ_PUBLIC_DEMO=on on both layers. Keep it strictly read-only and without model/connector credentials. No public write API until auth/rate limiting/roles are in place. Add external health checks and a rate limit on expensive GETs. Reference docs/SECURITY_REVIEW.md, docs/DEPLOYMENT.md.
5. Verify MCP actually connected inside Kiro (workspace config .kiro/settings/mcp.json is absent from the archive), invoke a read-only tool, capture screenshot/log evidence. Confirm hook triggers and custom agent invocation independently from the earlier test reports.
6. Update stale project documentation. README.md, docs/ROADMAP.md and docs/DEMO_PLAN.md still say no real-model runs, contradicted by the newer docs/KIRO_BUILD_LOG.md. Preserve the caveat that no real v1-v2 or PetShop held-out comparison exists. Write an honest demo script reflecting that distinction.
P1: high return if P0 is done
7. Improve evaluator validity. backend/app/evaluation/metrics.py uses keyword/component and negation heuristics; PetShop uses weaker component-only matching. Treat scores as deterministic benchmark heuristics, not independently proven causal truth. Add adversarial tests for negation, aliases and superficially matching wrong answers. Report accuracy separately from process score and by dataset.
8. Guard strict wall-clock limits. backend/app/investigator/runner.py checks total time between turns, but the adapter in openai_compatible.py can pace and retry 429 requests before returning; this can exceed a run's intended timeout. Add deadline-aware retry/pacing and tests with synthetic clock and 429 responses.
9. Finish deployment reproducibility. docker-compose.yml mounts a 0600 .env.compose secret into a non-root backend container, and docs/DEPLOYMENT.md confirms that the backend user couldn't read it. For a public read-only demo, omit credentials entirely; for authenticated future deployments, explicitly verify secret ownership/read access without relaxing host secret protections. Pin image/dependency versions and run a clean build.
10. Test third-party data at demo scale. Fetch pinned PetShop/Loghub data; verify checksums, attribution, ingestion counts, tool retrieval and label isolation. Avoid claiming live CloudWatch/OpenSearch support beyond their local fakes until an actual service can be checked.
11. Make comparison claims statistically modest. Four development cases and deterministic keyword evaluation are not sufficient to claim a general quality win. If daily quota permits, repeat only selected held-out cases and report distributions and failures, not just a single aggregate score.
P2: after submission or only if spare capacity
12. Authentication/OIDC, role-based access, persistent user-specific quotas and safe writable public investigation endpoints.
13. Direct Anthropic/OpenAI/Bedrock adapters, Crew and expanded observability support beyond the current OpenRouter free-model strategy.
14. Larger live monitoring and polished dashboards beyond those necessary for the demonstration.
Day-by-day freeze schedule (IST)
- Nov 29: confirm the new free-tier quota; tool-calling probe; controlled v1-v2 pair; audit results; freeze investigator behavior unless a demonstrated regression requires a fix.
- Nov 30: independently prepared held-out ambiguous/healthy tests; small PetShop held-out pair; fix only P0 regressions; run complete tests and evaluate performance.
- Dec 1: construct sanitized persistent demo snapshot; Docker/Next.js build and container smoke; keep public API read-only.
- Dec 2: authorized public HTTPS deployment; test links, cold restart, CORS/proxy, response times and public security controls.
- Dec 3: GitHub README and proof of Kiro usage; 2:45-minute real-screen recording; rehearsal; prepare submission fields.
- Dec 4: final URL/video/repository checks and submit well ahead of deadline. Avoid risky new features.
Verification commands for Kiro in WSL
cd /home/ashborn/hackathons/kiroween/incidentq
cd backend
.venv/bin/python -m app.model_probe --capacity-only
.venv/bin/python -m app.model_probe
.venv/bin/python -m pytest -q
cd ../frontend
npm run typecheck
npm test
npm run e2e
The probe performs real requests; the --capacity-only call does not request completions. Benchmarks also consume free-tier requests and must be planned from the real remaining quota. Do not copy model keys into logs, prompts or the frontend.
Archive/reproducibility note
The normal ZIP command excluded backend/.env.example because the pattern '*/.env.*' is too broad. For a future source-only share, explicitly include .env.example while continuing to exclude actual .env, .env.compose, build outputs, databases, downloaded public datasets and dependencies. Do not re-upload secrets to fix this; the supplied source was sufficient for the audit.