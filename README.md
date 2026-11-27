# Kiro IncidentIQ

**Find the failure. Prove the cause. Improve the investigator.**

A Kiroween 2026 Frankenstein-category project combining infrastructure incident investigation, evidence-grounded AI, independent evaluation and a Kiro improvement loop.

## Current status (starter, NOT finished application)

This is a **ChatGPT-authored initial scaffold**. Kiro has **not** yet executed or implemented the supplied spec. Do not claim Kiro built the scaffold or that the full product works. This starter implements:

- FastAPI with an SQLite-backed incident/evidence database.
- A controlled, clearly labeled sample incident loaded on first start.
- JSONL, JSON, and text log upload, with a 2 MiB upload limit, basic secret masking, permanent event IDs, and provenance fields.
- Incident/evidence read endpoints and a basic React UI for viewing incidents, searching evidence and uploading logs.
- Automated backend tests.

**Not implemented yet:** AI investigation, verification scoring, improvement loop, production-ready auth, CloudWatch, OpenSearch, OpenTelemetry, live monitoring, custom Kiro MCP server, Crew and deployment. The project is not ready for public deployment. See [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Quick start (local development)

Requirements: Python 3.12+, Node.js 20.19+ or 22.12+, Kiro IDE.

### Backend

```bash
cd backend
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# macOS/Linux: source .venv/bin/activate
python -m pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Open http://localhost:8000/docs. A controlled demo scenario will be seeded on first start.

### Frontend (separate terminal)

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. The frontend uses `http://localhost:8000` by default. To change it, copy `.env.example` to `.env` and edit `VITE_API_URL`.

### Tests

```bash
cd backend
python -m pytest -q
```

## API quick reference

- `GET /health` — health check.
- `GET /api/incidents` — list incidents.
- `GET /api/incidents/{incident_id}` — incident details.
- `GET /api/incidents/{incident_id}/evidence?query=...` — evidence rows.
- `POST /api/incidents/upload` — multipart upload (`file` plus optional `title`) for log evidence.

Do not expose this unauthenticated development API publicly. It is a local scaffold only.

## First real Kiro task

1. Open this folder in Kiro IDE.
2. Read `docs/product-vision.md` and `.kiro/specs/incident-investigation-vertical-slice/`.
3. In Kiro Spec mode, ask Kiro to **review and improve** the supplied requirements/design/tasks. Ensure that Kiro performs meaningful work and record that work accurately.
4. Have Kiro implement the investigator and independent evaluator under the tasks, with tests. See `docs/FIRST_KIRO_PROMPT.md` for a copyable prompt.
5. Commit `.kiro/` with Git. Never add it to `.gitignore`.

## Integrity & provenance

The built-in incident is **synthetic/controlled**, not AWS production data. Its ground truth is in `datasets/controlled/checkout_manifest.json`. Real benchmark cases will be added later with attribution and permissions. No evaluation scores are precomputed or fabricated.

## Hackathon checklist

Submit before December 4, 2026 at 2:00 PM Pacific. Submission needs a public GitHub repository including source and visible open-source license, the root `.kiro/` folder, functional application/test URL, public YouTube demo under 3 minutes, and a truthful Kiro-usage writeup. An MIT LICENSE file is included with generic contributor attribution; review it before publication.
