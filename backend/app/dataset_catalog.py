"""The dataset catalog for the Start page: what the app can replay or open, built from the incidents that are actually in the database.

Nothing here is hard-coded as a count. A number is read from the stored incidents, and a dataset with none says why in plain words ("Not imported yet").
`unseen` is the number of held-out incidents: cases the investigator has never been tuned on. Their labels are never read here, only the split.
"""
from __future__ import annotations
import json
from .store import connect
SCENARIO_NAMES = {"high_traffic": "High traffic", "low_traffic": "Low traffic", "temporal_traffic1": "Temporal traffic 1", "temporal_traffic2": "Temporal traffic 2", "temporal_traffic_1": "Temporal traffic 1", "temporal_traffic_2": "Temporal traffic 2"}
REPLAYABLE = ("petshop", "controlled", "loghub")
def scenario_of(provenance: dict) -> str | None:
    """The PetShop traffic scenario of an incident, from its stored dataset path (dataset/<scenario>/<split>/issue_N)."""
    parts = str(provenance.get("path") or "").split("/")
    return parts[1] if len(parts) >= 3 and parts[0] == "dataset" else None
def scenario_name(scenario: str) -> str:
    return SCENARIO_NAMES.get(scenario, scenario.replace("_", " ").capitalize())
def _rows() -> list[dict]:
    with connect() as conn:
        rows = conn.execute("SELECT id, source_kind, provenance_json FROM incidents").fetchall()
    out = []
    for r in rows:
        prov = json.loads(r["provenance_json"] or "{}")
        if prov.get("replay_of"):
            continue  # a live copy of a saved case is not a case of its own
        out.append({"id": r["id"], "kind": r["source_kind"], "prov": prov})
    return out
def _is_unseen(incident_id: str) -> bool:
    from .evaluation import service as evaluation_service
    return evaluation_service.is_heldout_incident(incident_id)
def dataset_of(row: dict) -> str | None:
    if row["kind"] == "public-dataset":
        return row["prov"].get("dataset")
    if row["kind"] == "controlled-synthetic":
        return "controlled"
    if row["kind"] in ("public-report",):
        return "outage"
    if row["kind"] == "user-upload":
        return "upload"
    return None
def members(dataset: str) -> list[dict]:
    return [r for r in _rows() if dataset_of(r) == dataset]
def replayable_counts() -> dict[str, int]:
    """How many unseen (held-out) cases each replayable dataset has right now. LogHub has no split, so every imported sample counts."""
    out = {}
    for name in REPLAYABLE:
        rows = members(name)
        out[name] = len(rows) if name == "loghub" else sum(1 for r in rows if _is_unseen(r["id"]))
    return out
def catalog() -> list[dict]:
    rows = _rows()
    by: dict[str, list[dict]] = {}
    for r in rows:
        by.setdefault(dataset_of(r) or "other", []).append(r)
    items: list[dict] = []
    # --- Amazon PetShop
    ps = by.get("petshop", [])
    scenarios: dict[str, dict] = {}
    for r in ps:
        sid = scenario_of(r["prov"]) or "other"
        s = scenarios.setdefault(sid, {"id": sid, "name": scenario_name(sid), "incidents": 0, "unseen": 0})
        s["incidents"] += 1
        s["unseen"] += 1 if _is_unseen(r["id"]) else 0
    unseen = sum(s["unseen"] for s in scenarios.values())
    items.append({"id": "petshop", "name": "Amazon PetShop", "summary": "Public AWS metrics from a running shop, with a fault injected into one component.",
                  "source": "Real AWS data (public PetShop dataset)", "licence": "CC-BY-4.0, Hardt et al.", "data_type": "metrics", "incidents": len(ps), "unseen": unseen,
                  "scenarios": sorted(scenarios.values(), key=lambda s: s["id"]), "replayable": unseen > 0,
                  "reason": None if unseen > 0 else ("Not imported yet" if not ps else "Only training issues are imported, so there is no unseen case to stream"),
                  "browse": "real"})
    # --- Controlled cases
    cc = by.get("controlled", [])
    cc_unseen = sum(1 for r in cc if _is_unseen(r["id"]))
    items.append({"id": "controlled", "name": "Training cases", "summary": "Cases written for this project, including ones where nothing is wrong, the evidence misleads, or there is not enough to say.",
                  "source": "Training case (synthetic, written for this project)", "licence": "Project data", "data_type": "logs", "incidents": len(cc), "unseen": cc_unseen, "scenarios": [],
                  "replayable": cc_unseen > 0, "reason": None if cc_unseen > 0 else ("Not imported yet" if not cc else "Only the visible cases are loaded, so there is no unseen case to stream"), "browse": "training"})
    # --- LogHub
    lh = by.get("loghub", [])
    items.append({"id": "loghub", "name": "LogHub samples", "summary": "Two thousand real log lines each from systems such as Apache, HDFS and OpenSSH.",
                  "source": "Real log samples (public LogHub dataset)", "licence": "Research use, see the project terms", "data_type": "logs", "incidents": len(lh), "unseen": None, "scenarios": [],
                  "replayable": len(lh) > 0, "reason": None if lh else "Not imported yet", "browse": "real"})
    # --- Public outage and your own files: opened from the first row of cards, listed here so the catalog is complete
    items.append({"id": "outage", "name": "Public outage", "summary": "Status updates you paste in.", "source": "What you paste", "licence": None, "data_type": "status updates",
                  "incidents": len(by.get("outage", [])), "unseen": None, "scenarios": [], "replayable": False, "reason": "Paste the updates instead of streaming them", "browse": None})
    items.append({"id": "upload", "name": "Your files", "summary": "Logs or metrics you upload.", "source": "What you upload", "licence": None, "data_type": "logs or metrics",
                  "incidents": len(by.get("upload", [])), "unseen": None, "scenarios": [], "replayable": False, "reason": "Upload the files instead of streaming them", "browse": None})
    return items
