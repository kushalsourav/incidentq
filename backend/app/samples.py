"""Six sample incidents a visitor can run in one click. Each comes from a real or published source and shows one thing the product does.
Nothing here is invented: a sample is an incident that is already in the database (imported from a public dataset or one of the training cases), picked by id.
The answer key of a sample stays with the referee; the investigator never sees it."""
from __future__ import annotations
import json
from .store import connect, get_incident
SAMPLES: list[dict] = [
    {"key": "petshop", "id": "petshop_high_traffic_test_issue_6", "dataset": "petshop", "title": "PetSite got slow, and the cause was two services away",
     "source": "Real AWS metrics", "shows": "A proven cause, found from metrics and the service map.", "answer": "known"},
    {"key": "checkout", "id": "sample_checkout", "dataset": "controlled", "title": "Checkout timed out",
     "source": "Example logs", "shows": "A proven cause, read from log records.", "answer": "known"},
    {"key": "gateway", "id": "ctrl_insufficient", "dataset": "controlled", "title": "Gateway returned 502s",
     "source": "Example logs", "shows": "The logs do not say why. The honest answer is \u201cnot enough evidence\u201d, and the referee rewards it.", "answer": "known"},
    {"key": "healthy", "id": "ctrl_healthy", "dataset": "controlled", "title": "Nothing was actually wrong",
     "source": "Example logs", "shows": "An alert with no failure behind it. The honest answer names no cause.", "answer": "known"},
    {"key": "misleading", "id": "ctrl_misleading", "dataset": "controlled", "title": "The evidence points the wrong way",
     "source": "Example logs", "shows": "Loud evidence that blames the wrong service. The referee stops a confident wrong answer.", "answer": "known"},
    {"key": "loghub", "id": "loghub_openssh_2k", "dataset": "loghub", "title": "Real server logs, no answer key",
     "source": "Real server logs", "shows": "Real OpenSSH logs with no known answer: \u201cnot proven\u201d, then you can confirm the cause yourself.", "answer": "none"},
]
IDS = {s["id"] for s in SAMPLES}
def by_id(incident_id: str) -> dict | None:
    return next((s for s in SAMPLES if s["id"] == incident_id), None)
def source_for(incident_id: str) -> dict | None:
    """A sample as a replay source (the same shape `replay.source_candidates` returns), or None. Samples may be replayed although they are practice cases:
    they are shown to visitors on purpose, and the investigator still reads only the replayed rows."""
    if incident_id not in IDS:
        return None
    inc = get_incident(incident_id)
    if inc is None:
        return None
    return {"id": inc["id"], "title": inc["title"], "event_count": inc["event_count"], "provenance": inc.get("provenance") or {}}
def _latest_run(incident_id: str) -> dict | None:
    """The newest finished live run of this sample, for the recording a visitor sees when today's free requests are used up."""
    with connect() as conn:
        row = conn.execute("SELECT r.id, r.updated_at, r.active_version, r.state_json, p.incident_id FROM orchestrator_runs r JOIN live_replays p ON p.id = r.replay_id "
                           "WHERE p.source_incident_id=? AND r.status='completed' ORDER BY r.created_at DESC LIMIT 1", (incident_id,)).fetchone()
    if not row:
        return None
    state = json.loads(row["state_json"] or "{}")
    return {"run_id": row["id"], "at": row["updated_at"], "version": row["active_version"], "incident_id": row["incident_id"], "outcome": state.get("outcome")}
def listing() -> list[dict]:
    out = []
    for s in SAMPLES:
        present = get_incident(s["id"]) is not None
        out.append({k: s[k] for k in ("key", "id", "dataset", "title", "source", "shows", "answer")} | {"available": present, "reason": None if present else "Not imported yet", "last_run": _latest_run(s["id"]) if present else None})
    return out
