"""Public-outage import, the case timeline and the post-incident report. Local development only: unauthenticated; public read-only mode blocks every POST."""
from __future__ import annotations

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from . import confirmed, official_report, timeline
from .cases import auto_detect
from .importers import status_updates as su
from .ingestion import InvalidEvidence, insert_incident, redact
from .store import get_incident

router = APIRouter()


class _In(BaseModel):
    model_config = ConfigDict(extra="forbid")


class OutageIn(_In):
    title: str = Field(default="", max_length=200)
    source_name: str = Field(min_length=1, max_length=100)
    text: str = Field(max_length=su.MAX_TEXT)
    links: list[str] = Field(default_factory=list, max_length=su.MAX_LINKS)
    reports: list[str] = Field(default_factory=list, max_length=su.MAX_ROWS)
    services: list[str] = Field(default_factory=list, max_length=40)
    date: str | None = Field(default=None, max_length=10)
    public_confirmed: bool = False


class ReportIn(_In):
    text: str = Field(max_length=official_report.MAX_TEXT)
    url: str | None = Field(default=None, max_length=300)
    component: str | None = Field(default=None, max_length=100)
    mechanism: list[str] = Field(default_factory=list, max_length=8)


def _parse(body: OutageIn) -> dict:
    name = body.source_name.strip()
    if not name:
        raise HTTPException(422, "Name the source of these updates, for example the provider's status page.")
    if not body.text.strip():
        raise HTTPException(422, "Paste at least one status update.")
    try:
        rows = su.parse_updates(body.text, source_name=name, services=body.services, date_hint=body.date or None)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    reports = su.parse_reports(body.reports, source_name=name, date_hint=body.date or None)
    links, bad_links = su._clean_links(body.links)
    return {"name": name, "rows": rows, "reports": reports, "links": links, "bad_links": bad_links}


@router.post("/api/incidents/public-outage/preview")
def preview_outage(body: OutageIn):
    """Shows how each line becomes a dated evidence row. Nothing is stored."""
    p = _parse(body)
    ok = [r for r in p["rows"] if not r["problems"]]
    times = sorted(r["at"] for r in ok if r["at"])
    names = sorted({s for r in ok for s in (r["services"] or [])})
    return {"rows": p["rows"], "reports": p["reports"], "links": p["links"], "bad_links": p["bad_links"], "valid": len(ok), "skipped": len(p["rows"]) - len(ok),
            "reports_valid": sum(1 for r in p["reports"] if not r["problems"]), "services": names, "from": times[0] if times else None, "to": times[-1] if times else None}


@router.post("/api/incidents/public-outage", status_code=201)
def create_outage(body: OutageIn):
    """Creates the case from the rows without problems. Links are stored as references and never fetched."""
    if not body.public_confirmed:
        raise HTTPException(422, "Confirm that these updates are public. They may be sent to a free hosted model, which can keep what it receives.")
    p = _parse(body)
    records = su.to_records(p["rows"], p["reports"], source_name=p["name"])
    if not any(r["kind"] == "status_update" for r in records):
        raise HTTPException(422, "None of the lines could be read as a dated update. Fix the lines marked in the preview.")
    title = redact(body.title.strip() or f"{p['name']} outage")[:200]
    prov = {"kind": "public-outage", "source_name": p["name"][:100], "links": p["links"], "public_confirmed": True}
    try:
        created = insert_incident(title, "public-report", records, provenance=prov)
    except InvalidEvidence as exc:
        raise HTTPException(422, str(exc)) from exc
    auto_detect(created["id"])
    return {**(get_incident(created["id"]) or created), "imported": sum(1 for r in records if r["kind"] == "status_update"), "skipped": len(p["rows"]) - sum(1 for r in p["rows"] if not r["problems"])}


@router.get("/api/incidents/{incident_id}/story")
def incident_story(incident_id: str):
    out = timeline.build(incident_id)
    if out is None:
        raise HTTPException(404, "Incident not found")
    return out


class ConfirmIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: str = Field(max_length=20)
    component: str | None = Field(default=None, max_length=200)
    text: str | None = Field(default=None, max_length=500)
@router.get("/api/confirmed-incidents")
def list_confirmed():
    """The person's own incidents with a confirmed cause: the test set that is theirs."""
    out = []
    for iid in confirmed.incident_ids():
        inc = get_incident(iid) or {}
        c = confirmed.get(iid) or {}
        out.append({"incident_id": iid, "title": inc.get("title"), "kind": c.get("kind"), "confirmed_at": c.get("confirmed_at")})
    return {"items": out}
@router.get("/api/incidents/{incident_id}/confirmed-cause")
def read_confirmed(incident_id: str):
    if get_incident(incident_id) is None:
        raise HTTPException(404, "Incident not found")
    return {"confirmed": confirmed.get(incident_id)}
@router.post("/api/incidents/{incident_id}/confirmed-cause", status_code=201)
def confirm_cause(incident_id: str, body: ConfirmIn):
    """The person's own answer after their postmortem. The incident becomes a test case with a known answer, and its saved answers are judged again."""
    try:
        saved = confirmed.save(incident_id, body.kind, body.component, body.text)
    except confirmed.ConfirmError as exc:
        raise HTTPException({"not_found": 404}.get(exc.code, 422), str(exc)) from exc
    return {"confirmed": saved, "graded": confirmed.grade(incident_id)}
@router.delete("/api/incidents/{incident_id}/confirmed-cause")
def unconfirm_cause(incident_id: str):
    if get_incident(incident_id) is None:
        raise HTTPException(404, "Incident not found")
    confirmed.remove(incident_id)
    return {"confirmed": None}
@router.get("/api/incidents/{incident_id}/official-report")
def read_report(incident_id: str):
    if get_incident(incident_id) is None:
        raise HTTPException(404, "Incident not found")
    return {"report": official_report.get(incident_id)}


@router.post("/api/incidents/{incident_id}/official-report", status_code=201)
def add_report(incident_id: str, body: ReportIn):
    """Stores the post-incident report as the case's known cause (evaluator-only) and judges the saved answers again against it."""
    try:
        report = official_report.save(incident_id, body.text, body.url, body.component, body.mechanism)
    except official_report.ReportError as exc:
        raise HTTPException({"not_found": 404}.get(exc.code, 422), str(exc)) from exc
    return {"report": report, "graded": official_report.grade(incident_id)}
