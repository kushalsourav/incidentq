"""The cause a person confirms after their own postmortem. Real incidents come with no answer key; this is how one becomes a test case with a known answer.
Like a benchmark label it is evaluator-only: the investigator never reads it. The referee grades saved answers against it, and the gate tests every
new version on the incidents that have one, next to the public test sets."""
from __future__ import annotations
import hashlib
import json
import re
from datetime import datetime, timezone
from .store import connect, get_incident
KINDS = ("component", "nothing", "other")
class ConfirmError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
def get(incident_id: str) -> dict | None:
    with connect() as conn:
        r = conn.execute("SELECT * FROM confirmed_causes WHERE incident_id=?", (incident_id,)).fetchone()
    return {"incident_id": r["incident_id"], "confirmed_at": r["created_at"], "kind": r["kind"], "component": r["component"], "text": r["text"]} if r else None
def save(incident_id: str, kind: str, component: str | None, text: str | None) -> dict:
    inc = get_incident(incident_id)
    if inc is None:
        raise ConfirmError("not_found", "Unknown incident")
    if inc["source_kind"] in ("controlled-synthetic", "public-dataset"):
        raise ConfirmError("invalid", "This incident already has a known answer from its dataset.")
    if kind not in KINDS:
        raise ConfirmError("invalid", "Say what the cause was: a component, nothing, or something else.")
    component = re.sub(r"\s+", " ", component or "").strip()[:200] or None
    text = re.sub(r"\s+", " ", text or "").strip()[:500] or None
    if kind == "component" and not component:
        raise ConfirmError("invalid", "Pick the component that caused it.")
    if kind == "other" and (not text or len(text) < 8):
        raise ConfirmError("invalid", "Describe the cause in a few words.")
    with connect() as conn:
        conn.execute("INSERT OR REPLACE INTO confirmed_causes (incident_id, created_at, kind, component, text) VALUES (?,?,?,?,?)",
                     (incident_id, datetime.now(timezone.utc).isoformat(), kind, component if kind == "component" else None, text if kind != "nothing" else None))
    return get(incident_id)  # type: ignore[return-value]
def remove(incident_id: str) -> None:
    with connect() as conn:
        conn.execute("DELETE FROM confirmed_causes WHERE incident_id=?", (incident_id,))
def incident_ids() -> list[str]:
    """Incidents with a confirmed cause that are the person's own (not replays of a dataset issue, which carry their own answer)."""
    with connect() as conn:
        rows = conn.execute("SELECT c.incident_id, i.provenance_json FROM confirmed_causes c JOIN incidents i ON i.id = c.incident_id ORDER BY c.incident_id").fetchall()
    return [r["incident_id"] for r in rows if not (json.loads(r["provenance_json"] or "{}").get("replay_of"))]
def label_for(incident_id: str):
    """The referee's label built from the confirmed cause, or None. Imported lazily by evaluation.labels."""
    c = get(incident_id)
    if not c:
        return None
    from .evaluation.labels import Label, RootCauseLabel
    digest = hashlib.sha256(json.dumps(c, sort_keys=True).encode("utf-8")).hexdigest()
    common = dict(case_id=f"confirmed:{incident_id}", incident_id=incident_id, kind="confirmed", supporting=(), contradicting=(), context=(), digest=digest, suite="confirmed", split="dev", provenance={})
    if c["kind"] == "nothing":
        return Label(expected_outcome="healthy", root_cause=None, **common)
    if c["kind"] == "component":
        comp = (c["component"] or "").casefold()
        return Label(expected_outcome="root_cause", root_cause=RootCauseLabel(text=c["component"] or "", component=comp, aliases=(), mechanism_groups=(), match_policy="component_only"), **common)
    words = tuple(sorted({w.casefold() for w in re.findall(r"[A-Za-z0-9_.-]{4,}", c["text"] or "")}))[:8]
    return Label(expected_outcome="root_cause", root_cause=RootCauseLabel(text=c["text"] or "", component="", aliases=(), mechanism_groups=(words,) if words else (), match_policy="keywords"), **common)
def grade(incident_id: str) -> list[dict]:
    """Judge every saved answer of the incident again against the confirmed cause. Evaluations are append-only: the old ones stay."""
    from .official_report import grade as _grade
    return _grade(incident_id)
