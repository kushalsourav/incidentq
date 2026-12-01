"""The known cause of a case, from a post-incident report written by the people who ran the system (for a public outage: the provider's own report).

It is evaluator-only, like a benchmark label: the investigator never reads it. It becomes the label the referee grades answers against.
The person adding it marks what the report says: the service it blames and the key words for what went wrong. Those must appear in the report text
itself, so the check cannot be steered by words the report never used.
"""
from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime, timezone

from .store import connect, get_incident

MAX_TEXT = 20_000


class ReportError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _groups(mechanism: list[str] | None) -> list[list[str]]:
    """Each entry is one idea the answer must express. Alternatives within an idea are separated by `|` ("health check|health probe")."""
    out = []
    for entry in (mechanism or [])[:8]:
        alts = [re.sub(r"\s+", " ", a).strip()[:60] for a in str(entry).split("|")]
        alts = [a for a in alts if a]
        if alts:
            out.append(alts)
    return out


def save(incident_id: str, text: str, url: str | None, component: str | None, mechanism: list[str] | None) -> dict:
    if get_incident(incident_id) is None:
        raise ReportError("not_found", "Unknown case")
    text = (text or "").strip()
    if len(text) < 20:
        raise ReportError("invalid", "Paste the report text (at least a few sentences).")
    if len(text) > MAX_TEXT:
        raise ReportError("invalid", f"The report is too long (maximum {MAX_TEXT:,} characters). Paste the part that names the cause.")
    if url and not re.fullmatch(r"https?://[^\s<>\"']{3,300}", url.strip()):
        raise ReportError("invalid", "The link must start with http:// or https://.")
    component = re.sub(r"\s+", " ", component or "").strip()[:100] or None
    groups = _groups(mechanism)
    if not component and not groups:
        raise ReportError("invalid", "Say which service the report blames, or give a few key words for what went wrong. The referee needs something to compare the answer with.")
    low = text.lower()
    if component and component.lower() not in low:
        raise ReportError("invalid", f"“{component}” does not appear in the report text. Use the name as the report writes it.")
    for alts in groups:
        if not any(a.lower() in low for a in alts):
            raise ReportError("invalid", f"None of “{' | '.join(alts)}” appears in the report text. Use words the report itself uses.")
    from .ingestion import redact
    now = datetime.now(timezone.utc).isoformat()
    with connect() as conn:
        conn.execute("INSERT OR REPLACE INTO official_reports (incident_id, created_at, text, url, component, mechanism_json) VALUES (?,?,?,?,?,?)",
                     (incident_id, now, redact(text), (url or "").strip() or None, component, json.dumps(groups)))
    return get(incident_id)  # type: ignore[return-value]


def get(incident_id: str) -> dict | None:
    with connect() as conn:
        row = conn.execute("SELECT * FROM official_reports WHERE incident_id=?", (incident_id,)).fetchone()
    if not row:
        return None
    return {"incident_id": row["incident_id"], "added_at": row["created_at"], "text": row["text"], "url": row["url"], "component": row["component"], "mechanism": json.loads(row["mechanism_json"])}


def public_view(incident_id: str) -> dict | None:
    """What the screen may show. The report is the case owner's own input, so it is shown back to them; agents never receive it."""
    return get(incident_id)


def label_for(incident_id: str):
    """The referee's label built from the report, or None. Imported lazily by evaluation.labels."""
    rep = get(incident_id)
    if not rep:
        return None
    from .evaluation.labels import Label, RootCauseLabel
    groups = tuple(tuple(a.casefold() for a in g) for g in rep["mechanism"])
    comp = (rep["component"] or "").casefold()
    policy = "keywords" if groups else "component_only"
    first = re.split(r"(?<=[.!?])\s+", rep["text"].strip())[0][:300]
    digest = hashlib.sha256(json.dumps({"text": rep["text"], "component": comp, "mechanism": [list(g) for g in groups]}, sort_keys=True).encode("utf-8")).hexdigest()
    return Label(case_id=f"official-report:{incident_id}", incident_id=incident_id, kind="official-report", expected_outcome="root_cause",
                 root_cause=RootCauseLabel(text=first, component=comp, aliases=(), mechanism_groups=groups, match_policy=policy),
                 supporting=(), contradicting=(), context=(), digest=digest, suite="official-report", split="dev", provenance={"url": rep["url"]})


def grade(incident_id: str) -> list[dict]:
    """Judge every saved answer of the case again, now that a known cause exists. Evaluations are append-only: the old ones stay."""
    from . import runs_store as rs
    from .evaluation import service as ev
    out = []
    for run in rs.list_runs(incident_id):
        if run["status"] not in rs.TERMINAL or not run.get("answer"):
            continue
        try:
            e = ev.evaluate_run(run["id"])
        except ev.EvaluationError as exc:
            out.append({"run_id": run["id"], "error": str(exc)})
            continue
        status = {m["id"]: m["status"] for m in e["metrics"]}.get("root_cause_accuracy")
        out.append({"run_id": run["id"], "evaluation_id": e["id"], "accuracy": status, "overall_score": e["overall_score"]})
    return out
