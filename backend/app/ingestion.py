"""A bounded, minimal evidence ingestion baseline.

Future Kiro tasks should expand format support, provenance and PII handling.
"""
from __future__ import annotations

import hashlib
import json
import math
import re
import uuid
from datetime import datetime, timezone
from typing import Any

from .incidents_mgmt import add_event
from .store import connect

MAX_BYTES = 2 * 1024 * 1024
SUPPORTED_SUFFIXES = (".jsonl", ".json", ".log", ".txt", ".csv")
# Best-effort redaction (regexes cannot find every secret). Applied to every text field before storage and before
# model input; structured attributes are additionally redacted by key name (redact_obj).
SECRET_NAME = r"[A-Za-z0-9_.-]*(?:api[_-]?key|password|passwd|pwd|secret|token|credential|private[_-]?key|access[_-]?key|session[_-]?id|cookie)[A-Za-z0-9_.-]*"
SECRET_NAME_RE = re.compile(rf"(?i)^{SECRET_NAME}$")
SECRET_PATTERN = re.compile(rf"""(?i)((?<![A-Za-z0-9])["']?{SECRET_NAME}["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&}}\]"']+)""")
AUTH_HEADER = re.compile(r"""(?i)(\b(?:proxy-)?authorization["']?\s*[:=]\s*["']?)(?:(?:basic|bearer|digest|token|negotiate)\s+)?[A-Za-z0-9._~+/=-]+""")
BEARER_PATTERN = re.compile(r"(?i)(\bBearer\s+)[A-Za-z0-9._~+\/-]+")
URL_USERINFO = re.compile(r"(?i)\b([a-z][a-z0-9+.-]*://[^/\s:@]+:)[^@\s/]+@")
AWS_KEY_ID = re.compile(r"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b")
JWT = re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}")
PRIVATE_KEY = re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)")


def _secret_value(m: re.Match) -> str:
    value = m.group(2)
    if value[:1] in "\"'" and value[-1:] == value[:1] and len(value) >= 2:
        return f"{m.group(1)}{value[0]}[REDACTED]{value[0]}"  # keep quotes so JSON text stays valid
    return f"{m.group(1)}[REDACTED]"


class InvalidEvidence(ValueError):
    pass


def redact(text: str) -> str:
    text = PRIVATE_KEY.sub("[REDACTED_PRIVATE_KEY]", text)
    text = AUTH_HEADER.sub(r"\1[REDACTED]", text)
    text = BEARER_PATTERN.sub(r"\1[REDACTED]", text)
    text = SECRET_PATTERN.sub(_secret_value, text)
    text = URL_USERINFO.sub(r"\1[REDACTED]@", text)
    text = AWS_KEY_ID.sub("[REDACTED_AWS_KEY_ID]", text)
    return JWT.sub("[REDACTED_JWT]", text)


def redact_obj(obj, depth: int = 0):
    """Redact a parsed structure: values under secret-looking keys are replaced; strings are text-redacted."""
    if depth > 20:
        return "[TRUNCATED]"
    if isinstance(obj, dict):
        return {k: ("[REDACTED]" if isinstance(k, str) and SECRET_NAME_RE.match(k) and v not in (None, "") else redact_obj(v, depth + 1)) for k, v in obj.items()}
    if isinstance(obj, list):
        return [redact_obj(v, depth + 1) for v in obj]
    if isinstance(obj, str):
        return redact(obj)
    return obj


METRIC_NAME = re.compile(r"^[A-Za-z0-9_.:/-]{1,100}$")


def _metric_message(item: dict, number: int) -> tuple[str, dict[str, Any]]:
    """Validate a metric record: {"metric": name, "value": finite number, "unit": optional}."""
    name = item.get("metric")
    if not isinstance(name, str) or not METRIC_NAME.match(name):
        raise InvalidEvidence(f"Line {number}: metric must be a name of 1-100 letters, digits or _.:/-")
    value = item.get("value")
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise InvalidEvidence(f"Line {number}: metric '{name}' needs a finite numeric value")
    unit = str(item.get("unit", ""))[:20]
    shown = str(int(value)) if float(value).is_integer() and abs(value) < 1e15 else repr(float(value))
    return f"{name}={shown}{unit}", {"metric": name, "value": value, "unit": unit}


def normalize_timestamp(stamp: str | None) -> tuple[str | None, bool]:
    """Return (UTC ISO string or None, tz_assumed). Naive timestamps are assumed UTC and flagged."""
    if not stamp:
        return None, False
    parsed = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    assumed = parsed.tzinfo is None
    if assumed:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"), assumed


def normalize_line(raw: str, filename: str, number: int) -> dict[str, Any] | None:
    raw = raw.strip()
    if not raw:
        return None
    raw = redact(raw)
    if filename.endswith((".jsonl", ".json")):
        try:
            item = json.loads(raw)
        except RecursionError as exc:
            raise InvalidEvidence(f"Line {number}: JSON nesting is too deep") from exc
        except json.JSONDecodeError as exc:
            raise InvalidEvidence(f"Invalid JSON at line {number}: {exc.msg}") from exc
        if not isinstance(item, dict):
            raise InvalidEvidence(f"Line {number} must be a JSON object")
        kind = "log"
        metric_attrs: dict[str, Any] = {}
        if "metric" in item:
            message, metric_attrs = _metric_message(item, number)
            kind = "metric"
        else:
            message = str(item.get("message", "")).strip()
        if not message:
            raise InvalidEvidence(f"Line {number} must have a non-empty message")
        stamp = item.get("timestamp")
        level = str(item.get("level") or item.get("severity") or "INFO").upper()
        service = str(item.get("service") or item.get("source") or "unknown")
    else:
        item = {}
        kind = "log"
        metric_attrs = {}
        message = raw
        stamp = None
        level = "ERROR" if "error" in raw.lower() else "WARN" if "warn" in raw.lower() else "INFO"
        service = "unknown"
    if stamp is not None:
        if not isinstance(stamp, str):
            raise InvalidEvidence(f"Line {number} timestamp must be a string")
        try:
            datetime.fromisoformat(stamp.replace("Z", "+00:00"))
        except ValueError as exc:
            raise InvalidEvidence(f"Invalid timestamp at line {number}") from exc
    extra = {k: v for k, v in item.items() if k not in {"message", "timestamp", "level", "severity", "service", "source"}}
    attributes = {**extra, **metric_attrs}
    ts_utc, tz_assumed = normalize_timestamp(stamp)
    if tz_assumed:
        attributes = {**attributes, "tz_assumed": "UTC"}
    attr_json = json.dumps(redact_obj(attributes), ensure_ascii=False, default=str)
    if len(attr_json) > 2000:
        attr_json = json.dumps({"truncated": True})
    return {"timestamp": stamp, "ts_utc": ts_utc, "service": redact(service)[:100], "level": level[:20], "message": redact(message)[:4000], "kind": kind, "attributes": attr_json, "source_file": filename, "source_line": number}


def parse_evidence(content: bytes, filename: str) -> list[dict]:
    if len(content) > MAX_BYTES:
        raise InvalidEvidence("File exceeds 2 MiB local-development limit")
    filename = filename.rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    if not filename.lower().endswith(SUPPORTED_SUFFIXES):
        raise InvalidEvidence("Supported file types: .jsonl, .json, .log, .txt, .csv (OTLP/JSON traces and metrics as .json)")
    try:
        decoded = content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise InvalidEvidence("Only UTF-8 evidence is supported") from exc
    if filename.lower().endswith(".csv"):
        from .importers.csv_import import CSVError, parse_csv
        try:
            return parse_csv(decoded, filename)
        except CSVError as exc:
            raise InvalidEvidence(str(exc)) from exc
    if filename.lower().endswith(".json"):
        try:
            root = json.loads(decoded)
        except json.JSONDecodeError as exc:
            raise InvalidEvidence(f"Invalid JSON file: {exc.msg}") from exc
        except RecursionError as exc:
            raise InvalidEvidence("JSON nesting is too deep") from exc
        from .importers.otlp import OTLPError, is_otlp, parse_otlp
        if is_otlp(root):
            try:
                return parse_otlp(root, filename)  # values are redacted per record by make_record
            except OTLPError as exc:
                raise InvalidEvidence(f"OTLP/JSON: {exc}") from exc
        root = json.loads(redact(decoded))
        if isinstance(root, dict):
            root = [root]
        if not isinstance(root, list):
            raise InvalidEvidence("JSON root must be an object or array of objects")
        lines = [json.dumps(item, ensure_ascii=False) for item in root]
        parser_filename = filename + "l"  # normalized JSON objects parsed as JSONL
    else:
        lines = decoded.splitlines()
        parser_filename = filename
    if len(lines) > 10000:
        raise InvalidEvidence("Too many lines (maximum 10,000)")
    records = []
    for number, line in enumerate(lines, start=1):
        result = normalize_line(line, parser_filename, number)
        if result:
            result["source_file"] = filename
            records.append(result)
    if not records:
        raise InvalidEvidence("File contains no usable evidence")
    return records


def _evidence_row(incident_id: str, item: dict, alias: str) -> tuple:
    key = f"{incident_id}|{item['source_file']}|{item['source_line']}|{item['message']}"
    evidence_id = "ev_" + hashlib.sha256(key.encode("utf-8")).hexdigest()[:20]
    content_hash = hashlib.sha256(f"{item['service']}|{item['level']}|{item['message']}".encode("utf-8")).hexdigest()
    return (evidence_id, incident_id, item["timestamp"], item["ts_utc"], item["service"], item["level"], item["message"], item["kind"], item["attributes"],
            alias, content_hash, item["source_file"], item["source_line"], item.get("external_id"))


_INSERT_EVIDENCE = ("INSERT INTO evidence (id, incident_id, timestamp, ts_utc, service, level, message, kind, attributes, source_alias, content_hash, source_file, source_line, external_id) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)")


def insert_incident(title: str, source_kind: str, records: list[dict], incident_id: str | None = None, provenance: dict | None = None) -> dict:
    if not records:
        raise InvalidEvidence("Cannot create an empty incident")
    incident_id = incident_id or f"inc_{uuid.uuid4().hex[:16]}"
    severe_count = sum(1 for item in records if item["level"] in {"ERROR", "CRITICAL", "FATAL"})
    severity = "high" if severe_count else "unknown"
    created_at = datetime.now(timezone.utc).isoformat()
    with connect() as conn:
        conn.execute("INSERT INTO incidents (id, title, source_kind, status, severity, created_at, event_count, provenance_json) VALUES (?,?,?,?,?,?,?,?)",
                     (incident_id, title[:200], source_kind, "detected" if severe_count else "imported", severity, created_at, len(records), json.dumps(provenance or {}, sort_keys=True)))
        aliases: dict[str, str] = {}
        for item in records:
            alias = aliases.setdefault(item["source_file"], f"file-{len(aliases) + 1}")
            conn.execute(_INSERT_EVIDENCE, _evidence_row(incident_id, item, alias))
        add_event(conn, incident_id, "created", "system", {"source_kind": source_kind, "event_count": len(records)})
    return {"id": incident_id, "title": title[:200], "status": "detected" if severe_count else "imported", "severity": severity, "event_count": len(records), "source_kind": source_kind, "created_at": created_at}


def append_evidence(incident_id: str, records: list[dict], *, keep_source_lines: bool = False) -> tuple[int, int]:
    """Append records to an existing incident (live sources). Records with an `external_id` already stored for this
    incident are skipped. Source lines continue after the incident's last line per source file, unless
    `keep_source_lines` is set (the records' own lines are kept, so ids match those of a fresh import). Returns
    (inserted, duplicates)."""
    inserted = duplicates = 0
    with connect() as conn:
        aliases = {r["source_file"]: r["source_alias"] for r in conn.execute("SELECT DISTINCT source_file, source_alias FROM evidence WHERE incident_id=?", (incident_id,))}
        last = {r["source_file"]: r["n"] for r in conn.execute("SELECT source_file, MAX(source_line) AS n FROM evidence WHERE incident_id=? GROUP BY source_file", (incident_id,))}
        known = {r["external_id"] for r in conn.execute("SELECT external_id FROM evidence WHERE incident_id=? AND external_id IS NOT NULL", (incident_id,))}
        for item in records:
            ext = item.get("external_id")
            if ext is not None and ext in known:
                duplicates += 1
                continue
            alias = aliases.setdefault(item["source_file"], f"file-{len(aliases) + 1}")
            line = item["source_line"] if keep_source_lines else last.get(item["source_file"], 0) + 1
            last[item["source_file"]] = max(line, last.get(item["source_file"], 0))
            conn.execute(_INSERT_EVIDENCE, _evidence_row(incident_id, {**item, "source_line": line}, alias))
            if ext is not None:
                known.add(ext)
            inserted += 1
        conn.execute("UPDATE incidents SET event_count = (SELECT COUNT(*) FROM evidence WHERE incident_id=?) WHERE id=?", (incident_id, incident_id))
    return inserted, duplicates


def make_record(*, message: str, service: str = "unknown", level: str = "INFO", timestamp: str | None = None, kind: str = "log",
                attributes: dict | None = None, source_file: str, source_line: int = 0, external_id: str | None = None) -> dict:
    """Build a normalized evidence record from importer or connector fields (redacted, bounded, timestamp normalized)."""
    try:
        ts_utc, assumed = normalize_timestamp(timestamp)
    except ValueError:
        ts_utc, assumed = None, False
        attributes = {**(attributes or {}), "timestamp_unparsed": str(timestamp)[:60]}
    attrs = dict(attributes or {})
    if assumed:
        attrs["tz_assumed"] = "UTC"
    attr_json = json.dumps(redact_obj(attrs), ensure_ascii=False, default=str)
    if len(attr_json) > 2000:
        attr_json = json.dumps({"truncated": True})
    return {"timestamp": timestamp, "ts_utc": ts_utc, "service": redact(service or "unknown")[:100], "level": (level or "INFO").upper()[:20],
            "message": redact(str(message))[:4000] or "(empty)", "kind": kind, "attributes": attr_json, "source_file": source_file[:200],
            "source_line": source_line, "external_id": external_id}
