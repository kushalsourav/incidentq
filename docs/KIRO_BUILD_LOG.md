# Kiro build log

Record, for each entry: date and feature/task, Kiro surface, related spec or steering file, what Kiro actually wrote/refactored/tested, hook/MCP use, commands and actual results, where other tools helped, and surprises or decisions.

Do not fabricate test results, feature completion or Kiro usage.

---

## 2026-11-24: Spec review of the M1 vertical slice
- **Surface:** Kiro IDE agent session (Autopilot).
- **Spec/steering:** `.kiro/specs/incident-investigation-vertical-slice/`, `.kiro/steering/product.md`, `.kiro/steering/engineering.md`.
- **Read:** `docs/product-vision.md` (full), `docs/ROADMAP.md`, `docs/FIRST_KIRO_PROMPT.md`, steering files, the three spec files, all backend modules and tests, `frontend/src/main.tsx`, the controlled dataset and manifest.
- **Commands run:**
  - `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt` in `backend/` (succeeded).
  - `.venv/bin/python -m pytest -q` in `backend/`: **6 passed**, 1 deprecation warning (starlette TestClient/httpx).
  - Not run: frontend install or build; no frontend tests exist.
- **Files changed by Kiro:** rewrote `requirements.md`, `design.md`, `tasks.md` (rev 2); this log. No application code changed.
- **Findings recorded in `design.md` section 1:** the sample's evidence file name states the answer (leak to the investigator); manifest marks the "database healthy" line as supporting evidence; `/health` hardcodes the investigator as unavailable; no schema versioning; evidence lacks kind/attributes/normalized UTC time; frontend build unverified.
- **Not done:** no investigator, evaluator, persistence tables or UI exist yet. No model call has been made. No scores exist.
- **Authorship note:** the original scaffold and the rev 1 spec draft were written by ChatGPT, not Kiro.
