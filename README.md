# Kiro IncidentIQ

**AI agents that investigate production incidents and have to prove it.**

When something breaks, IncidentIQ's investigator agent reads the metrics, logs and traces, follows the service map and names a root cause. A referee written as plain rules (no AI) checks every claim against the real evidence. If the evidence is not there, the honest answer is "not enough evidence", never a guess. A repair agent proposes fixes (simulated; nothing real is changed). After every run the agent tries to learn from its mistakes, and an upgrade goes live only when it proves it is better on incidents it has never seen and a person approves it.

Kiroween 2026 entry, Frankenstein category. Built with Kiro.

- **Live app:** https://incidentq.vercel.app
- **Demo video (2:15):** https://youtu.be/5ZOs6E-joNM

## How it works

Every run goes through the whole loop:

```
investigate → referee → repair plan → improver → validator → test → gate → you approve → re-run
     AI         rules        AI           AI        rules      rules  rules     person
```

| Step | Who | What it does |
|---|---|---|
| Investigate | AI agent (LangGraph) | Uses read-only tools on metrics, logs, traces and the service map. Every claim cites real evidence. |
| Referee | Rules, no AI | Checks each claim and citation, caps the score when the agent guessed, and gives a verdict: proven, wrong, or not enough evidence. |
| Repair | AI agent within general rules | Proposes the cheapest reversible fix for a proven cause. Risky fixes need a person. All repairs are simulated. |
| Improver | AI agent (LangChain) | Reads what went wrong (data type, tools used, tools available) and drafts an upgrade to the investigator. |
| Validator, test, gate | Rules, no AI | Validates the draft, runs it on unseen incidents, and blocks it unless it is better with no regressions. |
| Approve | A person | Nothing goes live without approval. |

The "How it works" page in the app shows the same loop and labels each part as AI, rules or a person.

## Data

10 incidents, 6 samples on the Investigate page, from 4 sources:

- **Amazon PetShop** root cause analysis dataset: real AWS microservice metrics (CC BY 4.0).
- **RCAEval** benchmark: Online Boutique and Sock Shop failures (CC BY 4.0, Zenodo 14504481).
- **LogHub**: OpenSSH logs (free for research use; no labels, so not scored).
- **Example cases** written for this project, including a healthy system and a misleading one.

Ground-truth labels live in the dataset manifests and are read only by the referee. The investigator never sees them, and a Kiro hook blocks any edit that would leak them.

## Results (honest)

From the latest runs, one run per case with free models:

- PetSite (PetShop): cause found two services away and **proven** by the referee.
- Checkout example: **proven**.
- Healthy system and gateway example: correctly declined to name a cause.
- Sock Shop (RCAEval): narrowed to the right area but could not prove it, so it answered **not enough evidence**.
- Online Boutique (RCAEval): **wrong** cause.
- LogHub: not scored (no labels).

These are small samples and not a benchmark claim. In the demo the agent's own upgrade draft failed the checks, so the gate kept the current version. That is the point: upgrades must prove themselves.

## How Kiro was used

Everything is in the root [`.kiro/`](.kiro) folder.

- **6 specs** (`.kiro/specs/`), each with requirements, design and tasks, built task by task: incident investigation, evidence graph, detection and correlation, observability data, the improvement loop, and submission readiness.
- **8 steering files** (`.kiro/steering/`): trust rules (never fabricate logs, scores or ground truth; every claim cites real evidence; deterministic, versioned scoring; correlation is not causation), plus rules for the investigator, evaluator, runtime agents, frontend and product voice.
- **4 hooks** (`.kiro/hooks/`):
  - Guard label leak (PreToolUse): blocks investigator edits that touch ground truth.
  - Validate benchmark manifests: re-validates them on save.
  - Evaluator change check: runs the evaluator tests and requires versioned scoring changes.
  - Checks after a spec task: runs backend, manifest and frontend checks after each task.
- **3 custom agents** (`.kiro/agents/`): investigator engineer, evaluation engineer, and a read-only reliability reviewer that checks agent changes before promotion.
- **MCP server** (`backend/mcp_server/`): 10 read-only tools that expose runs, evaluations and benchmarks to Kiro.
- **Property-based tests** with Hypothesis, for example `backend/tests/test_readonly.py`.

More detail: [`docs/KIRO_USAGE.md`](docs/KIRO_USAGE.md) and [`docs/KIRO_BUILD_LOG.md`](docs/KIRO_BUILD_LOG.md).

## Stack and deployment

- Backend: FastAPI, LangGraph, LangChain, SQLite (`backend/`).
- Frontend: Next.js App Router, TypeScript, Tailwind (`frontend/`).
- Models: OpenRouter, falling back to Gemini Flash-Lite with key rotation on rate limits.
- Hosting: backend on Render (free plan, Docker), frontend on Vercel.
- **Judge mode** (`INCIDENTIQ_JUDGE_MODE=on`): anyone can read, but starting a run needs the judge code (`INCIDENTIQ_JUDGE_CODE`), with daily limits shared by all judges. The demo database is seeded from a snapshot on start.
- **Keep-alive**: on Render the backend pings its own `/ping` every 5 to 10 minutes (`backend/app/keepalive.py`), and the frontend shows "Waking the server…" while it starts.

## Quick start (local)

Requirements: Python 3.12+, Node.js 20.19+ or 22.12+.

```bash
# Backend
cd backend
python -m venv .venv && source .venv/bin/activate
python -m pip install -r requirements.txt
export INCIDENTIQ_MODEL_PROVIDER=openai_compatible
export INCIDENTIQ_MODEL_BASE_URL=https://openrouter.ai/api/v1
export INCIDENTIQ_MODEL_ID=nvidia/nemotron-3.5-super-vl:free
export INCIDENTIQ_MODEL_API_KEY=your-openrouter-key
uvicorn app.main:app --reload --port 8000

# Frontend (second terminal)
cd frontend
npm install
npm run dev     # http://localhost:3000
```

Or start both with `scripts/start.sh`. Without a model key the app still opens and replays saved runs. Never commit keys; use environment variables (see `backend/.env.example`).

Tests:

```bash
cd backend && python -m pytest -q
cd frontend && npm test && npm run typecheck
```

## Disclosure

The first scaffold (ingestion, SQLite store, basic UI) and the first draft of one spec were written with ChatGPT. Everything else was built in Kiro from the specs in `.kiro/specs/` during the hackathon.

## License

MIT, see [`LICENSE`](LICENSE). Datasets keep their own licences: see [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).