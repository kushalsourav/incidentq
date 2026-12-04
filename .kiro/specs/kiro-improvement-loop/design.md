# Design: M4 Kiro integration and improvement loop

## Data (migration 004)
```sql
CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE agent_version_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, version TEXT NOT NULL,
  kind TEXT NOT NULL,            -- activated | rolled_back | promotion_blocked | forced
  actor TEXT NOT NULL, data_json TEXT NOT NULL);
CREATE TABLE improvement_proposals (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  source_run_id TEXT NOT NULL REFERENCES investigation_runs(id) ON DELETE CASCADE, source_evaluation_id TEXT NOT NULL,
  source_agent_version TEXT NOT NULL, incident_id TEXT NOT NULL, failure_codes TEXT NOT NULL, body_json TEXT NOT NULL,
  generator_version TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending','applied','rejected','rolled_back')), applied_version TEXT);
CREATE TABLE proposal_events (id INTEGER PRIMARY KEY AUTOINCREMENT, proposal_id TEXT NOT NULL REFERENCES improvement_proposals(id) ON DELETE CASCADE,
  at TEXT NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL, data_json TEXT NOT NULL);
CREATE TABLE benchmark_runs (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, finished_at TEXT, agent_version TEXT NOT NULL, agent_config_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running','completed','failed')), error TEXT, provider TEXT NOT NULL, model_id TEXT NOT NULL);
CREATE TABLE benchmark_cases (benchmark_id TEXT NOT NULL REFERENCES benchmark_runs(id) ON DELETE CASCADE, incident_id TEXT NOT NULL,
  status TEXT NOT NULL, run_id TEXT, evaluation_id TEXT, error TEXT, PRIMARY KEY (benchmark_id, incident_id));
```
Append-only triggers on both event tables. `benchmark_cases` rows are updated only while the benchmark is running (status `pending` to `done`/`skipped`/`error`).

## Modules
- `app/improvement/versions.py`: discover `agent_config/investigator.*.json`, hash, active version get/set, history, activation guard, rollback.
- `app/improvement/proposals.py`: deterministic templates per failure code (generator `1.0.0`), create, transition, Kiro task Markdown. Never reads label text.
- `app/improvement/benchmark.py`: evaluator-side (it may list labeled incidents via `evaluation.labels`; it passes no label to the investigator). Creates runs with an explicit `AgentConfig`, executes them sequentially with `runner.execute_run`, evaluates, records per case.
- `app/improvement/compare.py`: pure comparison of two benchmark views.
- `app/api_improvement.py`: routers.
- `backend/mcp_server/`: FastMCP stdio server calling the read functions above. Runs with `INCIDENTIQ_DB_PATH` like the API.
- `api_investigations.start_investigation` uses the active version instead of the environment variable.

## Activation guard (pure function)
`check_promotion(active, candidate, baseline_bm, candidate_bm, comparison) -> list[reason]`. Reasons: `baseline_missing`, `candidate_missing`, `not_completed`, `baseline_version_mismatch`, `candidate_version_mismatch`, `regressions:<n>`, `no_improvement_needs_reason`. Same version as active returns `already_active`.

## Frontend
Final build: `/improvements` redirects to the Your agent page (`FamilyTree`, `SwitchDialog`, `TestedOn`, `InUse`, `WaitingApproval`). One Run on the Investigate page now does the whole loop through `POST /api/loops` (`backend/app/shift/driver.py`, LangGraph graph in `backend/app/orchestrator/graph.py`): investigate, referee, repair (only for a proven cause), improver (always), validator, test on the practice and unseen cases, gate, approval (the only human step), re-run of this sample and the practice cases the old version got wrong. Under 250 model requests left, only the first steps run. Under 15, a recording plays. The repair step is an LLM agent (`backend/app/repair/agent.py`, up to 8 model calls) bound by general rules in `repair/rules.py`; `planner.py` is the fixed-list fallback, and nothing is executed. Original plan: `/improvements` page (`ImprovementScreen`) with `VersionsPanel`, `ProposalsPanel`, `BenchmarksPanel`, `ComparisonTable`; Evaluation Lab button "Create improvement proposal".

## Kiro artifacts
- `.kiro/settings/mcp.json` (not in the repository; the ready config is `backend/mcp_server/kiro-mcp.json`): `incidentiq` server, `backend/.venv/bin/python backend/mcp_server/run.py`, `autoApprove` for the read-only tools.
- `.kiro/hooks/*.json` created with the Kiro hook tool; commands call `scripts/hooks/*.sh|py`.
- `.kiro/steering/{investigator,evaluator,detection-graph,frontend}.md` with `inclusion: fileMatch`.
- `.kiro/agents/`: three custom agents created with Kiro's custom-agent creator.
