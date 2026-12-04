"""Live replay: a saved dataset issue streamed into a NEW incident, point by point, in time order.

The stream is the real data, only delivered in order and at a chosen speed (1x means one dataset minute per second). Labels are never read here:
the new incident carries `replay_of` in its provenance, and only the referee uses that to find the label of the issue being replayed.
Stored rows keep their original file and line, so a label that points to "file line N" resolves on the replayed incident too.
"""
from __future__ import annotations
import json
import threading
import time
import uuid
from datetime import datetime, timezone
from ..ingestion import _INSERT_EVIDENCE, _evidence_row
from ..store import connect, get_incident

ALARM_PREFIX = "Observed symptom"
DEFAULT_INVESTIGATE_AFTER_MINUTES = 10.0
def investigate_after_minutes() -> float:
    """How many minutes of data after the alert have to have arrived before the investigator starts (INCIDENTIQ_INVESTIGATE_AFTER_MINUTES, default 10): an on-call engineer
    does not start the moment the pager goes off. The stream also ends there when the incident's data does. 0 starts right away; the value is held between 0 and 120."""
    import os
    try:
        value = float(os.environ.get("INCIDENTIQ_INVESTIGATE_AFTER_MINUTES", DEFAULT_INVESTIGATE_AFTER_MINUTES))
    except ValueError:
        return DEFAULT_INVESTIGATE_AFTER_MINUTES
    return max(0.0, min(120.0, value)) if value == value else DEFAULT_INVESTIGATE_AFTER_MINUTES
def data_time(incident_id: str) -> str | None:
    """The latest data time that has arrived in the incident (not the clock): what "now" is for the stream."""
    with connect() as conn:
        row = conn.execute("SELECT MAX(ts_utc) AS t FROM evidence WHERE incident_id=? AND ts_utc IS NOT NULL AND kind != 'structure'", (incident_id,)).fetchone()
    return row["t"] if row else None
MIN_SPEED, MAX_SPEED = 1.0, 120.0
LOG_ROWS_PER_SECOND = 40.0
_threads: dict[str, threading.Thread] = {}
_hooks: dict[str, "object"] = {}
_ready: dict[str, threading.Event] = {}
READY_WAIT_S = 30.0


def register_hook(rid: str, hook) -> None:
    """The detector registers a function that runs after every batch inside the streaming thread, so streaming and detection stay in step. It returns True to stop the stream
    (a finding), and registering also lets a waiting stream begin."""
    _hooks[rid] = hook
    ev = _ready.get(rid)
    if ev is not None:
        ev.set()


class ReplayError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def get(rid: str) -> dict | None:
    with connect() as conn:
        r = conn.execute("SELECT * FROM live_replays WHERE id=?", (rid,)).fetchone()
    return dict(r) if r else None


def list_replays(limit: int = 30) -> list[dict]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM live_replays ORDER BY created_at DESC LIMIT ?", (limit,)).fetchall()
    return [dict(r) for r in rows]


def _update(rid: str, **fields) -> None:
    sets = ", ".join(f"{k}=?" for k in fields)
    with connect() as conn:
        conn.execute(f"UPDATE live_replays SET {sets} WHERE id=?", (*fields.values(), rid))


def request_stop(rid: str) -> None:
    _update(rid, stop_requested=1)


def _stop_requested(rid: str) -> bool:
    row = get(rid)
    return bool(row and row["stop_requested"])


DATASETS = ("petshop", "loghub", "controlled", "rcaeval")
def source_candidates(dataset: str, scenario: str | None = None) -> list[dict]:
    """Incidents of a dataset that can be replayed. PetShop and the controlled cases: held-out ones only, so the replay is an unseen case.
    `scenario` (PetShop traffic scenario, for example high_traffic) narrows the list."""
    from ..dataset_catalog import scenario_of
    from ..evaluation import service as evaluation_service
    out = []
    kind = "controlled-synthetic" if dataset == "controlled" else "public-dataset"
    with connect() as conn:
        rows = conn.execute("SELECT id, title, provenance_json, event_count FROM incidents WHERE source_kind=? ORDER BY id", (kind,)).fetchall()
    for r in rows:
        prov = json.loads(r["provenance_json"] or "{}")
        if prov.get("replay_of") or (dataset != "controlled" and prov.get("dataset") != dataset):
            continue
        if dataset in ("petshop", "controlled") and not evaluation_service.is_heldout_incident(r["id"]):
            continue
        if scenario and scenario_of(prov) != scenario:
            continue
        out.append({"id": r["id"], "title": r["title"], "event_count": r["event_count"], "provenance": prov})
    return out
def entry_service(source_incident_id: str) -> str | None:
    """The user-facing service the page comes from, like an SLO alarm: the service of the case's own alert record (for PetShop, the dataset's symptom service of the scenario).
    It is read from the alert row's service field, never from a label or a root cause. Cases with no alert record return None: any service may then page.
    The alert row itself is never streamed."""
    with connect() as conn:
        row = conn.execute("SELECT service FROM evidence WHERE incident_id=? AND (kind='alert' OR message LIKE ?) ORDER BY COALESCE(ts_utc, '') LIMIT 1", (source_incident_id, f"{ALARM_PREFIX}%")).fetchone()
    svc = row["service"] if row else None
    return svc if svc and svc != "unknown" else None
def required_series(source_incident_id: str) -> set[tuple[str, str]]:
    """The metric series the investigator must have enough readings of before the stream pauses: the ones that are present from the first reading and that
    will reach the number of readings its tools need. A series that only starts later, or that never has enough readings, does not hold the stream back."""
    from ..evidence_repo import SqliteEvidenceRepository
    from ..investigator.metric_analysis import MIN_POINTS
    first: dict[tuple[str, str], str] = {}
    total: dict[tuple[str, str], int] = {}
    for p in SqliteEvidenceRepository().metric_points(source_incident_id):
        if not p["ts"]:
            continue
        k = (p["service"], p["metric"])
        total[k] = total.get(k, 0) + 1
        if k not in first or p["ts"] < first[k]:
            first[k] = p["ts"]
    start = min(first.values(), default=None)
    return {k for k, n in total.items() if n >= MIN_POINTS and first[k] == start}
def has_enough_readings(incident_id: str, required: set[tuple[str, str]]) -> bool:
    """True when every required series has at least the readings the investigator's metric tools need (they skip shorter series; MIN_POINTS comes from there, so the two cannot drift apart)."""
    if not required:
        return True
    from ..evidence_repo import SqliteEvidenceRepository
    from ..investigator.metric_analysis import MIN_POINTS
    counts: dict[tuple[str, str], int] = {}
    for p in SqliteEvidenceRepository().metric_points(incident_id):
        k = (p["service"], p["metric"])
        counts[k] = counts.get(k, 0) + 1
    return all(counts.get(k, 0) >= MIN_POINTS for k in required)
def _next_unreplayed(dataset: str, scenario: str | None = None) -> dict | None:
    used = {r["source_incident_id"] for r in list_replays(500)}
    cands = source_candidates(dataset, scenario)
    fresh = [c for c in cands if c["id"] not in used]
    return (fresh or cands or [None])[0]


def start(dataset: str, issue: str | None, speed: float, scenario: str | None = None) -> dict:
    """Creates the new incident (structure rows only) and starts the streaming thread. Returns the replay row.
    With no `issue`, the next unseen case of the dataset (and scenario) that has not been replayed yet is used."""
    if dataset not in DATASETS:
        raise ReplayError("invalid", "dataset must be petshop, loghub or controlled")
    speed = max(MIN_SPEED, min(MAX_SPEED, float(speed or 1)))
    source = None
    if issue:
        from .. import catalog
        source = next((c for c in source_candidates(dataset, scenario) if c["id"] == issue), None) or catalog.source_for(issue)
        if source is None:
            raise ReplayError("not_found", "That issue cannot be replayed")
    else:
        source = _next_unreplayed(dataset, scenario)
    if source is None:
        raise ReplayError("not_found", f"No unseen {dataset} case is imported" + (" for that scenario" if scenario else "") + ", so there is nothing to replay. Import the dataset first.")
    with connect() as conn:
        rows = [dict(r) for r in conn.execute("SELECT * FROM evidence WHERE incident_id=? ORDER BY source_file, source_line", (source["id"],))]
    static = [r for r in rows if r["kind"] == "structure"]  # the recorded dependencies: production systems have a service map
    # The dataset's own alarm row ("Observed symptom (dataset target)") comes from target.json, which is evaluator-only. It is never streamed.
    points = sorted((r for r in rows if r["kind"] != "structure" and not (r.get("message") or "").startswith(ALARM_PREFIX)), key=lambda r: ((r["ts_utc"] or "9999"), r["source_file"], r["source_line"]))
    if not points:
        raise ReplayError("invalid", "The source incident has no rows to stream")
    aliases: dict[str, str] = {}
    for r in rows:
        aliases.setdefault(r["source_file"], r["source_alias"])
    rid = f"replay_{uuid.uuid4().hex[:12]}"
    new_id = f"live_{uuid.uuid4().hex[:12]}"
    # Agents never read provenance, but the record still carries only what the screen needs: no split, no label note, no target.
    keep = ("dataset", "upstream", "commit", "path", "license", "citation", "authentic", "system", "architecture")
    prov = {**{k: v for k, v in source["provenance"].items() if k in keep}, "replay_of": source["id"], "live_replay": rid}
    from .. import catalog
    entry = catalog.by_id(source["id"])
    if entry:  # a catalog incident keeps its human title in the history, whatever the detector's sentence says
        prov["sample"] = {"key": str(entry["n"]), "title": entry["title"]}
    if dataset == "controlled":
        prov["dataset"] = "controlled"
    new_kind = "controlled-synthetic" if dataset == "controlled" else "public-dataset"
    first_ts = next((p["ts_utc"] for p in points if p["ts_utc"]), None)
    title = f"Incident started {first_ts[11:16]} UTC" if first_ts else "Incident started"  # neutral until a rule fires: no dataset name, issue, split or target metric
    with connect() as conn:
        conn.execute("INSERT INTO incidents (id, title, source_kind, status, severity, created_at, event_count, provenance_json) VALUES (?,?,?,?,?,?,?,?)",
                     (new_id, title[:200], new_kind, "imported", "unknown", _now(), 0, json.dumps(prov, sort_keys=True)))
        for r in static:
            conn.execute(_INSERT_EVIDENCE, _evidence_row(new_id, r, aliases[r["source_file"]]))
        conn.execute("UPDATE incidents SET event_count=(SELECT COUNT(*) FROM evidence WHERE incident_id=?) WHERE id=?", (new_id, new_id))
        conn.execute("INSERT INTO live_replays (id, created_at, dataset, source_incident_id, incident_id, speed, status, points_total, points_ingested) VALUES (?,?,?,?,?,?,?,?,?)",
                     (rid, _now(), dataset, source["id"], new_id, speed, "running", len(points), 0))
    _ready[rid] = threading.Event()
    t = threading.Thread(target=_stream, args=(rid, new_id, points, aliases, speed, dataset), daemon=True)
    _threads[rid] = t
    t.start()
    return get(rid)  # type: ignore[return-value]


def _seconds(ts: str | None) -> float | None:
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _stream(rid: str, incident_id: str, points: list[dict], aliases: dict[str, str], speed: float, dataset: str) -> None:
    try:
        t0 = next((s for s in (_seconds(p["ts_utc"]) for p in points) if s is not None), None)
        _ready[rid].wait(READY_WAIT_S)  # a run that never reaches the detector must not hang the stream forever
        started = time.monotonic()
        i = 0
        total = len(points)
        while i < total:
            if _stop_requested(rid):
                _update(rid, status="stopped")
                return
            cur = points[i]
            cur_s = _seconds(cur["ts_utc"])
            # all points with the same timestamp arrive together; undated rows (logs) arrive at a steady pace
            if cur_s is not None and t0 is not None:
                due = (cur_s - t0) / 60.0 / speed
                j = i
                while j < total and _seconds(points[j]["ts_utc"]) == cur_s:
                    j += 1
            else:
                due = i / (LOG_ROWS_PER_SECOND * speed)
                j = min(total, i + 10)
            wait = due - (time.monotonic() - started)
            if wait > 0:
                time.sleep(min(wait, 0.25))
                continue
            with connect() as conn:
                for r in points[i:j]:
                    conn.execute(_INSERT_EVIDENCE, _evidence_row(incident_id, r, aliases[r["source_file"]]))
                conn.execute("UPDATE incidents SET event_count=(SELECT COUNT(*) FROM evidence WHERE incident_id=?) WHERE id=?", (incident_id, incident_id))
                conn.execute("UPDATE live_replays SET points_ingested=? WHERE id=?", (j, rid))
            i = j
            hook = _hooks.get(rid)
            if hook is not None and hook(j, i >= total):  # lock-step: the detector sees exactly what has arrived, and can stop the stream on a finding
                _update(rid, status="stopped")
                return
        _update(rid, status="finished")
    except Exception as exc:  # noqa: BLE001 - recorded on the replay
        _update(rid, status="failed", error=f"{type(exc).__name__}: {str(exc)[:300]}")


def recover_interrupted() -> int:
    with connect() as conn:
        cur = conn.execute("UPDATE live_replays SET status='failed', error='interrupted_by_restart' WHERE status='running'")
        return cur.rowcount
