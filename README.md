# Kiro IncidentIQ

**Find the failure. Prove the cause. Improve the investigator.**

A Kiroween 2026 Frankenstein-category project combining infrastructure incident investigation, evidence-grounded AI, independent evaluation and a Kiro improvement loop.

## Current status: M1 and M2 implemented, real-model run pending

The original scaffold (ingestion, SQLite store, basic UI) and the first draft of the M1 spec were authored by ChatGPT. Everything below was implemented in Kiro from specs in `.kiro/specs/` (`incident-investigation-vertical-slice`, `incident-detection-and-correlation`). The exact work, commands and results are in [`docs/KIRO_BUILD_LOG.md`](docs/KIRO_BUILD_LOG.md).

M2 (detection and incident management):
- Metric records (`{"metric": "cpu_pct", "value": 97, "unit": "%"}`) are ingested as metric evidence next to logs.
- Deterministic detector (no model): error bursts, error-rate and metric baselines (skipped with a reason when history is too short), repeated errors, pattern families (timeout, resource, dependency, crash, TLS/auth, latency, change), metric thresholds. Every anomaly cites stored evidence ids. Runs are versioned and append-only, and run automatically after upload.
- Cross-service correlation by time proximity or shared trace/request id, with the earliest observed signal and preceding changes marked. Correlation is explicitly labeled as not establishing causation.
- Incident lifecycle (imported, detected, investigating, diagnosed, reviewed, resolved, plus reopen), severity, affected services, notes, duplicate merge, and an append-only history. The actor is "local-user" until authentication exists.
- Time-series API and a chart drawn from stored evidence, with clickable anomaly windows.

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

**Not verified yet:** no investigation has been run against a real model, because no credentials were available when this was built. The adapter is tested against a local HTTP protocol stub and a scripted test provider only. Until someone runs one, the app contains no real investigation results and no real scores.

**Not implemented:** improvement loop and run comparison, benchmark batch runner, CloudWatch, OpenSearch, OpenTelemetry, distributed-trace ingestion, alert-payload import, authentication, MCP server, custom agents, Crew, deployment. See [`docs/ROADMAP.md`](docs/ROADMAP.md).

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
export INCIDENTIQ_MODEL_PROVIDER=openai_compatible
export INCIDENTIQ_MODEL_ID=<model name>
export INCIDENTIQ_MODEL_API_KEY=<key>
export INCIDENTIQ_MODEL_BASE_URL=https://api.openai.com/v1   # or another OpenAI-compatible endpoint

uvicorn app.main:app --reload --port 8000
```

Open http://localhost:8000/docs. Four controlled cases are seeded on first start; existing incidents are never modified. Without the model variables the app still works for browsing, and starting an investigation returns `503` naming the missing variables.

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

### Running an investigation (once a model is configured)

```bash
curl -X POST http://localhost:8000/api/incidents/sample_checkout/investigations   # returns the run id
curl http://localhost:8000/api/investigations/<run_id>                            # status, answer, citations
curl http://localhost:8000/api/investigations/<run_id>/steps                      # tool trace
curl -X POST http://localhost:8000/api/investigations/<run_id>/evaluations        # independent evaluation
```

The same flow is available in the AI Investigation and Evaluation Lab screens.

## Integrity and provenance

The built-in incidents are **synthetic and controlled**, not AWS or production data. Their labels live in `datasets/controlled/*_manifest.json` and are read only by the evaluator. The investigator sees neutral source aliases (`file-1:3`), never file names, titles that state the answer, or labels. Real benchmark cases come later with attribution and permissions. No evaluation score is precomputed or hardcoded.

## Hackathon checklist

Submit before December 4, 2026 at 2:00 PM Pacific. Submission needs a public GitHub repository including source and a visible open-source license, the root `.kiro/` folder, a functional application or test URL, a public YouTube demo under 3 minutes, and a truthful Kiro-usage writeup. An MIT LICENSE file is included with generic contributor attribution; review it before publication.
