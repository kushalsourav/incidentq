"""The fixed list of ten incidents IncidentIQ ships with, from four public sources. Nothing else from those datasets is shown anywhere in the product.
Each entry has a human title, the dataset it comes from, the kind of data, whether it has an answer key, whether it is one of the six samples a visitor can run,
and the learning set it belongs to: `practice` (the agent may learn from it) or `unseen` (the agent has never been tuned on it and never sees its answer).
The answer key itself stays with the referee. Entries 2 and 3 were picked from the saved runs of version 4 (see docs/DEPLOYMENT.md)."""
from __future__ import annotations
import json
from .store import connect, get_incident
DATASETS = [
    {"id": "petshop", "name": "Amazon PetShop", "data": "metrics", "licence": "CC BY 4.0 (Hardt et al., 2024)", "source": "Real AWS metrics"},
    {"id": "rcaeval", "name": "RCAEval", "data": "metrics and logs", "licence": "CC BY 4.0 (Pham et al., WWW 2025)", "source": "Open microservice benchmark"},
    {"id": "loghub", "name": "LogHub", "data": "logs", "licence": "Free for research and academic use (Zhu et al., ISSRE 2023)", "source": "Real server logs"},
    {"id": "example", "name": "Example cases", "data": "logs", "licence": "Written for this project", "source": "Example logs"},
]
ENTRIES: list[dict] = [
    {"n": 1, "id": "petshop_high_traffic_test_issue_6", "title": "PetSite got slow, and the cause was two services away", "dataset": "petshop", "replay": "petshop", "answer": "known", "sample": True, "learning": "unseen",
     "shows": "A proven cause, found from metrics and the service map."},
    {"n": 2, "id": "petshop_high_traffic_test_issue_3", "title": "Another PetSite slowdown", "dataset": "petshop", "replay": "petshop", "answer": "known", "sample": False, "learning": "unseen",
     "shows": "A case where a wrong cause can slip in, and the referee checks it."},
    {"n": 3, "id": "petshop_high_traffic_train_issue_0", "title": "A practice slowdown from the same shop", "dataset": "petshop", "replay": "petshop", "answer": "known", "sample": False, "learning": "practice",
     "shows": "A practice case the agent may learn from."},
    {"n": 4, "id": "rcaeval_re1_ob_checkoutservice_delay_1", "title": "Online Boutique slowed down", "dataset": "rcaeval", "replay": "rcaeval", "answer": "known", "sample": True, "learning": "unseen",
     "shows": "A slowdown in a demo shop, read from metrics across a dozen services."},
    {"n": 5, "id": "rcaeval_re3_ss_carts_f1_1", "title": "A code bug in Sock Shop", "dataset": "rcaeval", "replay": "rcaeval", "answer": "known", "sample": True, "learning": "practice",
     "shows": "A code-level fault, with metrics and log lines."},
    {"n": 6, "id": "loghub_openssh_2k", "title": "Real server logs, no answer key", "dataset": "loghub", "replay": "loghub", "answer": "none", "sample": True, "learning": None,
     "shows": "Real OpenSSH logs with no known answer: \u201cnot proven\u201d, then you can confirm the cause yourself."},
    {"n": 7, "id": "sample_checkout", "title": "Checkout timed out", "dataset": "example", "replay": "controlled", "answer": "known", "sample": True, "learning": "practice",
     "shows": "A proven cause, read from log records."},
    {"n": 8, "id": "hold_d", "title": "Nothing was actually wrong", "dataset": "example", "replay": "controlled", "answer": "known", "sample": True, "learning": "unseen",
     "shows": "An alert with no failure behind it. The honest answer names no cause."},
    {"n": 9, "id": "ctrl_misleading", "title": "The evidence points the wrong way", "dataset": "example", "replay": "controlled", "answer": "known", "sample": False, "learning": "practice",
     "shows": "Loud evidence that blames the wrong service. The referee stops a confident wrong answer."},
    {"n": 10, "id": "hold_c", "title": "The logs do not say why", "dataset": "example", "replay": "controlled", "answer": "known", "sample": False, "learning": "unseen",
     "shows": "Not enough evidence: the honest answer is to say so."},
]
IDS = {e["id"] for e in ENTRIES}
BATCH = [2, 4, 10]  # "Train it on 3 unseen incidents"
def by_id(incident_id: str) -> dict | None:
    return next((e for e in ENTRIES if e["id"] == incident_id), None)
def by_n(n: int) -> dict:
    return next(e for e in ENTRIES if e["n"] == n)
def learning_ids(split: str, exclude=()) -> list[str]:
    """The catalog incidents of one learning set that are in the database. `split` is the internal name: dev (practice) or heldout (unseen)."""
    want = "practice" if split == "dev" else "unseen"
    skip = set(exclude)
    return sorted(e["id"] for e in ENTRIES if e["learning"] == want and e["id"] not in skip and get_incident(e["id"]) is not None)
def batch_ids() -> list[str]:
    return [by_n(n)["id"] for n in BATCH if get_incident(by_n(n)["id"]) is not None]
def source_for(incident_id: str) -> dict | None:
    """A catalog entry as a replay source (the shape `replay.source_candidates` returns), or None. Any entry may be replayed, whatever its learning set:
    the investigator reads only the replayed rows, never the answer."""
    if incident_id not in IDS:
        return None
    inc = get_incident(incident_id)
    return {"id": inc["id"], "title": inc["title"], "event_count": inc["event_count"], "provenance": inc.get("provenance") or {}} if inc else None
def is_visible(incident: dict) -> bool:
    """An incident the product shows: one of the ten, a live copy of one of them, or the person's own (an upload or a pasted outage). Every other incident of the
    public datasets stays in the database for the benchmarks but is never listed."""
    prov = incident.get("provenance") or {}
    if incident["id"] in IDS or prov.get("replay_of") in IDS:
        return True
    return incident.get("source_kind") not in ("public-dataset", "controlled-synthetic")
def _latest_run(incident_id: str) -> dict | None:
    """The newest finished live run of this incident, for the recording a visitor sees when today's free requests are used up."""
    with connect() as conn:
        row = conn.execute("SELECT r.id, r.updated_at, r.active_version, r.state_json, p.incident_id FROM orchestrator_runs r JOIN live_replays p ON p.id = r.replay_id "
                           "WHERE p.source_incident_id=? AND r.status='completed' ORDER BY r.created_at DESC LIMIT 1", (incident_id,)).fetchone()
    if not row:
        return None
    return {"run_id": row["id"], "at": row["updated_at"], "version": row["active_version"], "incident_id": row["incident_id"], "outcome": json.loads(row["state_json"] or "{}").get("outcome")}
def latest_investigation(incident_id: str) -> dict | None:
    """The incident (the original or a live copy of it) with the newest investigation, so the Incidents page can open the latest verdict."""
    with connect() as conn:
        row = conn.execute("SELECT r.incident_id AS iid, r.created_at AS at, r.agent_config_version AS v FROM investigation_runs r JOIN incidents i ON i.id = r.incident_id "
                           "WHERE i.id=? OR json_extract(i.provenance_json, '$.replay_of')=? ORDER BY r.created_at DESC LIMIT 1", (incident_id, incident_id)).fetchone()
    return {"incident_id": row["iid"], "at": row["at"], "version": row["v"]} if row else None
def data_time(incident_id: str) -> str | None:
    """When the incident's own data begins (the first timed reading or log line), not when it was imported or replayed."""
    with connect() as conn:
        row = conn.execute("SELECT MIN(ts_utc) AS t FROM evidence WHERE incident_id=? AND ts_utc IS NOT NULL AND kind NOT IN ('structure','alert')", (incident_id,)).fetchone()
    return row["t"] if row else None
def listing() -> dict:
    """The four datasets with their samples, for the Investigate page, plus all ten entries for the other pages."""
    out_entries = []
    for e in ENTRIES:
        present = get_incident(e["id"]) is not None
        out_entries.append({k: e[k] for k in ("n", "id", "title", "dataset", "replay", "answer", "sample", "learning", "shows")} | {"available": present, "reason": None if present else "Not imported yet",
                           "last_run": _latest_run(e["id"]) if present else None, "latest": latest_investigation(e["id"]) if present else None, "data_at": data_time(e["id"]) if present else None})
    datasets = []
    for d in DATASETS:
        mine = [e for e in out_entries if e["dataset"] == d["id"]]
        datasets.append(d | {"incidents": len(mine), "available": sum(1 for e in mine if e["available"]), "samples": [e for e in mine if e["sample"]]})
    return {"datasets": datasets, "incidents": out_entries}
