"""Importer for a provider's public status updates, pasted as text. No scraping: links are kept as references only.

Input: one update per line (or per block), each starting with its time. A line without a time at its start continues the update above it.
Accepted times: ISO ("2026-11-12T18:05:00Z", "2026-11-12 18:05 UTC"), "Nov 12, 2026 18:05 GMT", "12 Nov 2026 6:05 PM UTC", and "18:05 UTC" or
"Nov 12 18:05 UTC" when the outage date (`date_hint`) is given. Zones: UTC, GMT, Z, +HH:MM, and the unambiguous PST PDT MST MDT EST EDT CET CEST.
A time without a zone is taken as UTC and flagged. Every parsed row is a preview row with its own problems; rows with a problem are not imported.
Nothing here guesses a time or a service that the text does not state.
"""
from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone

MAX_TEXT = 100_000
MAX_ROWS = 500
MAX_MESSAGE = 600
MAX_LINKS = 10
SOURCE_FILE = "status-updates.txt"
REPORTS_FILE = "user-reports.txt"

MONTHS = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}
ZONES = {"UTC": 0, "GMT": 0, "Z": 0, "PST": -480, "PDT": -420, "MST": -420, "MDT": -360, "EST": -300, "EDT": -240, "CET": 60, "CEST": 120}
UNSUPPORTED_ZONES = {"IST", "CST", "BST", "JST", "AEST", "AEDT", "NZST", "SGT", "HKT", "KST", "MSK", "SAST", "WAT", "EAT", "PKT", "WIB"}

_ZONE = r"(?P<zone>Z\b|UTC\b|GMT\b|[+-]\d{2}:?\d{2}\b|[A-Z]{2,4}\b)?"
_CLOCK = r"(?P<h>\d{1,2}):(?P<mi>\d{2})(?::(?P<s>\d{2}))?(?:\.\d+)?\s*(?P<ampm>[AaPp][Mm])?\s*"
_MON = r"(?P<mon>jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?"
_LEAD = re.compile(r"^[\s\-\*\u2022\[\(]*")
ISO_RE = re.compile(r"^(?P<y>\d{4})-(?P<mo>\d{2})-(?P<d>\d{2})[T ,]\s*" + _CLOCK + _ZONE)
DMY_RE = re.compile(r"^(?P<d>\d{1,2})\s+" + _MON + r",?\s+(?P<y>\d{4})[,\s]+(?:at\s+)?" + _CLOCK + _ZONE, re.I)
MDY_RE = re.compile(r"^" + _MON + r"\s+(?P<d>\d{1,2})(?:st|nd|rd|th)?,?(?:\s+(?P<y>\d{4}))?[,\s]+(?:at\s+)?" + _CLOCK + _ZONE, re.I)
CLOCK_RE = re.compile(r"^" + _CLOCK + _ZONE)
URL_RE = re.compile(r"https?://[^\s<>\"')\]]+")

LEVEL_ERROR = re.compile(r"\b(outage|unable to|cannot|can't|couldn't|failing|failed|failure|down|unavailable|not working|disruption)\b", re.I)
LEVEL_WARN = re.compile(r"\b(degrad|delay|slow|intermittent|investigating|impact|issue|reports? of|affected)", re.I)


def _zone_minutes(zone: str | None) -> tuple[int | None, str | None, str | None]:
    """(offset minutes, warning, problem)."""
    if not zone:
        return 0, "No time zone given: UTC assumed.", None
    z = zone.upper()
    if z in ZONES:
        return ZONES[z], None, None
    if re.fullmatch(r"[+-]\d{2}:?\d{2}", zone):
        sign = -1 if zone[0] == "-" else 1
        digits = zone[1:].replace(":", "")
        return sign * (int(digits[:2]) * 60 + int(digits[2:])), None, None
    if z in UNSUPPORTED_ZONES:
        return None, None, f"The time zone {z} is ambiguous. Write the time in UTC or as an offset such as +05:30."
    return 0, "No time zone given: UTC assumed.", "NOT_A_ZONE"


def parse_time(line: str, date_hint: str | None = None) -> tuple[datetime | None, int, list[str], list[str]]:
    """Read a time at the start of `line`. Returns (UTC datetime or None, characters used, warnings, problems). 0 characters used means no time was found."""
    start = _LEAD.match(line).end()  # type: ignore[union-attr]
    text = line[start:]
    hint = None
    if date_hint:
        try:
            hint = datetime.strptime(date_hint, "%Y-%m-%d")
        except ValueError:
            hint = None
    for rx, kind in ((ISO_RE, "iso"), (DMY_RE, "dmy"), (MDY_RE, "mdy"), (CLOCK_RE, "clock")):
        m = rx.match(text)
        if not m:
            continue
        g = m.groupdict()
        warnings: list[str] = []
        problems: list[str] = []
        used = m.end()
        zone = g.get("zone")
        offset, warn, prob = _zone_minutes(zone)
        if prob == "NOT_A_ZONE":  # an ordinary word that merely looks like a zone: it belongs to the message
            used = m.end() - len(zone or "")
            zone, offset, warn, prob = None, 0, "No time zone given: UTC assumed.", None
        if prob:
            problems.append(prob)
        if warn:
            warnings.append(warn)
        try:
            hour, minute, second = int(g["h"]), int(g["mi"]), int(g.get("s") or 0)
            ampm = (g.get("ampm") or "").lower()
            if ampm:
                if not 1 <= hour <= 12:
                    raise ValueError
                hour = hour % 12 + (12 if ampm == "pm" else 0)
            if kind == "iso":
                day = datetime(int(g["y"]), int(g["mo"]), int(g["d"]))
            elif kind in ("dmy", "mdy"):
                year = int(g["y"]) if g.get("y") else (hint.year if hint else None)
                if year is None:
                    return None, used, warnings, ["The year is missing. Add it, or fill in the outage date."]
                day = datetime(year, MONTHS[g["mon"][:3].lower()], int(g["d"]))
            else:
                if hint is None:
                    return None, used, warnings, ["The date is missing. Add it to the line, or fill in the outage date."]
                day = hint
            local = day.replace(hour=hour, minute=minute, second=second)
        except (ValueError, KeyError):
            return None, used, warnings, ["That time is not a real time."]
        if offset is None:
            return None, used, warnings, problems
        return (local - timedelta(minutes=offset)).replace(tzinfo=timezone.utc), used, warnings, problems
    return None, 0, [], []


def _level(message: str) -> str:
    if re.search(r"\b(resolved|restored|recovered|back to normal)\b", message, re.I) and not LEVEL_ERROR.search(message):
        return "INFO"
    if LEVEL_ERROR.search(message):
        return "ERROR"
    if LEVEL_WARN.search(message):
        return "WARN"
    return "INFO"


def _services_in(message: str, names: list[str]) -> list[str]:
    """Names the user listed, in the order they first appear in the message. Nothing is inferred beyond the user's list."""
    found = []
    low = message.lower()
    for name in names:
        pos = low.find(name.lower())
        if pos >= 0:
            found.append((pos, name))
    return [n for _, n in sorted(found)]


def _clean_names(raw: list[str] | None) -> list[str]:
    out: list[str] = []
    for n in raw or []:
        n = re.sub(r"\s+", " ", str(n)).strip()[:60]
        if n and n.lower() not in {x.lower() for x in out}:
            out.append(n)
    return out[:40]


def _clean_links(links: list[str] | None) -> tuple[list[str], list[str]]:
    ok, bad = [], []
    for raw in (links or [])[:MAX_LINKS]:
        raw = str(raw).strip()
        if not raw:
            continue
        (ok if re.fullmatch(r"https?://[^\s<>\"']{3,300}", raw) else bad).append(raw[:300])
    return ok, bad


def parse_updates(text: str, *, source_name: str, services: list[str] | None = None, date_hint: str | None = None) -> list[dict]:
    """Preview rows, in the order written. Each row: line, at (UTC ISO or None), message, service, services, level, url, warnings, problems."""
    names = _clean_names(services)
    blocks: list[dict] = []
    current: dict | None = None
    for number, raw in enumerate(text.splitlines(), start=1):
        if not raw.strip():
            if current is not None and current["message"]:
                current = None  # a blank line ends an update that already has text; a lone time line may still continue below it
            continue
        when, used, warnings, problems = parse_time(raw, date_hint)
        if used and (when is not None or problems):
            current = {"line": number, "at": when.isoformat().replace("+00:00", "Z") if when else None, "message": "", "warnings": warnings, "problems": problems}
            blocks.append(current)
            rest = _LEAD.sub("", raw)[used:]
            rest = re.sub(r"^[\s:\-\u2013\u2014|,]+", "", rest).strip()
            current["message"] = rest
        elif current is not None:
            current["message"] = (current["message"] + " " + raw.strip()).strip()
        else:
            current = {"line": number, "at": None, "message": raw.strip(), "warnings": [], "problems": ["No time at the start of this line."]}
            blocks.append(current)
        if len(blocks) > MAX_ROWS:
            raise ValueError(f"Too many updates (maximum {MAX_ROWS}).")
    seen: set[tuple[str | None, str]] = set()
    rows = []
    for b in blocks:
        msg = re.sub(r"\s+", " ", b["message"]).strip()
        problems = list(b["problems"])
        if not msg:
            problems.append("This update has a time but no text.")
        key = (b["at"], msg.lower())
        if b["at"] and msg and key in seen:
            problems.append("The same update appears twice.")
        seen.add(key)
        if len(msg) > MAX_MESSAGE:
            b["warnings"].append(f"Shortened to {MAX_MESSAGE} characters.")
            msg = msg[:MAX_MESSAGE].rstrip()
        found = _services_in(msg, names)
        url = URL_RE.search(msg)
        rows.append({"line": b["line"], "at": b["at"], "message": msg, "service": found[0] if found else source_name, "services": found, "level": _level(msg),
                     "url": url.group(0)[:300] if url else None, "warnings": b["warnings"], "problems": problems})
    return rows


def parse_reports(lines: list[str] | None, *, source_name: str, date_hint: str | None = None) -> list[dict]:
    """Outage-tracker counts typed by the user, one per entry: a time, then a count ("18:10 UTC 12,400"). Rows: line, at, count, problems."""
    out = []
    for number, raw in enumerate((lines or [])[:MAX_ROWS], start=1):
        raw = str(raw)
        if not raw.strip():
            continue
        when, used, warnings, problems = parse_time(raw, date_hint)
        problems = list(problems)
        count = None
        if when is None and not problems:
            problems.append("No time at the start of this line.")
        rest = _LEAD.sub("", raw)[used:] if used else raw
        m = re.search(r"(\d[\d,.\s]*)\s*(?:k\b)?\s*(?:reports?)?\s*$", rest.strip(), re.I)
        if m and not problems:
            digits = re.sub(r"[,\s]", "", m.group(1))
            try:
                count = int(float(digits) * (1000 if re.search(r"k\s*(?:reports?)?\s*$", rest.strip(), re.I) else 1))
            except ValueError:
                problems.append("The count is not a number.")
        elif not problems:
            problems.append("No count after the time.")
        if count is not None and not 0 <= count <= 100_000_000:
            problems.append("The count is out of range.")
        out.append({"line": number, "at": when.isoformat().replace("+00:00", "Z") if when else None, "count": count, "warnings": warnings, "problems": problems})
    return out


def to_records(rows: list[dict], reports: list[dict], *, source_name: str, source_urls: list[str] | None = None) -> list[dict]:
    """Evidence records for the rows without problems. Status updates are kind `status_update`; tracker counts are `metric` rows named user_reports."""
    from ..ingestion import make_record
    records = []
    for r in rows:
        if r["problems"]:
            continue
        attrs = {"source_name": source_name[:100], **({"url": r["url"]} if r["url"] else {}), **({"services": r["services"]} if len(r["services"]) > 1 else {})}
        records.append(make_record(message=r["message"], service=r["service"], level=r["level"], timestamp=r["at"], kind="status_update", attributes=attrs,
                                   source_file=SOURCE_FILE, source_line=r["line"]))
    for r in reports:
        if r["problems"] or r["count"] is None:
            continue
        records.append(make_record(message=f"user_reports={r['count']}", service=f"{source_name[:80]} reports", level="INFO", timestamp=r["at"], kind="metric",
                                   attributes={"metric": "user_reports", "value": r["count"], "unit": "", "source_name": source_name[:100]}, source_file=REPORTS_FILE, source_line=r["line"]))
    return records
