"""A timeline of the text evidence of a case (status updates and logs) in service lanes, with first-report, acknowledged, mitigated and resolved markers.
Markers come from simple wording rules over the text, nothing else; a marker says what a line says, not that it is true. User-report counts are returned as a series.
Metric evidence is not drawn here: the health board and the charts cover it."""
from __future__ import annotations

import json
import re

from .store import connect, get_incident

MAX_EVENTS = 400
NEGATING = re.compile(r"(not|until|once|before|when|unless|if|will be|to be|until we)\s+(?:yet\s+|fully\s+|been\s+)?$", re.I)

RULES: list[tuple[str, re.Pattern]] = [
    ("resolved", re.compile(r"\b(?:has|have|had|is|are|was|were)\s+(?:now\s+|been\s+)*(?:fully\s+)?(?:resolved|restored|recovered)\b|\bfully\s+(?:resolved|restored|recovered)\b|\bservice\s+(?:is\s+)?(?:now\s+)?restored\b|\b(?:incident|issue|outage)\s+(?:is\s+)?(?:now\s+)?resolved\b", re.I)),
    ("mitigated", re.compile(r"\bmitigat\w*|\brolled?\s*back\b|\brollback\b|\breverted?\b|\bworkaround\b|\bfix\s+(?:has\s+been\s+|was\s+)?(?:applied|deployed|rolled out)\b|\brecovery\s+(?:is\s+)?(?:in progress|underway)\b|\bseeing\s+(?:an\s+)?improvement\b|\bimproving\b|\brebalanc\w*|\bredirect\w*\s+traffic\b", re.I)),
    ("acknowledged", re.compile(r"\binvestigat\w*|\baware\s+of\b|\blooking\s+into\b|\backnowledg\w*|\banalys\w*", re.I)),
]
MARKER_ORDER = ["first_report", "acknowledged", "mitigated", "resolved"]


def _matches(kind: str, rx: re.Pattern, text: str) -> bool:
    for m in rx.finditer(text):
        before = text[max(0, m.start() - 24):m.start()]
        if kind in ("resolved", "mitigated") and NEGATING.search(before):
            continue
        return True
    return False


def build(incident_id: str) -> dict | None:
    inc = get_incident(incident_id)
    if inc is None:
        return None
    with connect() as conn:
        rows = [dict(r) for r in conn.execute(
            "SELECT id, ts_utc, service, level, message, kind, attributes, source_line FROM evidence WHERE incident_id=? ORDER BY (ts_utc IS NULL), ts_utc, source_line, id LIMIT 6000", (incident_id,))]
    mix = {"metrics": 0, "reports": 0, "status_updates": 0, "logs": 0, "structure": 0}
    text_rows, reports = [], []
    for r in rows:
        attrs = json.loads(r["attributes"] or "{}")
        if r["kind"] == "structure":
            mix["structure"] += 1
        elif r["kind"] == "metric":
            if attrs.get("metric") == "user_reports":
                mix["reports"] += 1
                if r["ts_utc"] and isinstance(attrs.get("value"), (int, float)):
                    reports.append({"id": r["id"], "at": r["ts_utc"], "count": attrs["value"]})
            else:
                mix["metrics"] += 1
        elif r["kind"] == "status_update":
            mix["status_updates"] += 1
            text_rows.append((r, attrs))
        elif r["kind"] in ("log", "event", "change", "trace", "span"):
            mix["logs"] += 1
            text_rows.append((r, attrs))
    timed = [(r, a) for r, a in text_rows if r["ts_utc"]]
    events = []
    for r, a in timed[:MAX_EVENTS]:
        services = a.get("services") if isinstance(a.get("services"), list) and a["services"] else [r["service"]]
        events.append({"id": r["id"], "at": r["ts_utc"], "service": r["service"], "services": services, "level": r["level"], "text": r["message"][:240], "kind": r["kind"],
                       "url": a.get("url"), "source_name": a.get("source_name")})
    markers = []
    if timed:
        first = timed[0][0]
        markers.append({"kind": "first_report", "evidence_id": first["id"], "at": first["ts_utc"]})
        for kind in ("acknowledged", "mitigated", "resolved"):
            for r, _ in timed:
                if _matches(kind, dict(RULES)[kind], r["message"]):
                    markers.append({"kind": kind, "evidence_id": r["id"], "at": r["ts_utc"]})
                    break
    times = [e["at"] for e in events] + [x["at"] for x in reports]
    lanes: dict[str, int] = {}
    for e in events:
        for s in e["services"]:
            lanes[s] = lanes.get(s, 0) + 1
    return {"incident_id": incident_id, "source_kind": inc["source_kind"], "mix": mix, "events": events, "lanes": [{"service": s, "count": n} for s, n in sorted(lanes.items(), key=lambda kv: -kv[1])],
            "markers": markers, "reports": reports, "start": min(times) if times else None, "end": max(times) if times else None,
            "untimed": len(text_rows) - len(timed), "truncated": len(timed) > MAX_EVENTS,
            "note": "Markers come from simple wording rules over the text. A marker says what a line says; it is not proof that it happened."}
