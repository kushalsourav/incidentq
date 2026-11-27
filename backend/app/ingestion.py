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
SUPPORTED_SUFFIXES = (".jsonl", ".json", ".log", ".txt")
SECRET_PATTERN = re.compile(r"(?i)(\b(?:api[_-]?key|password|secret|token)\s*[:=]\s*)[^\s,}\"']+")
BEARER_PATTERN = re.compile(r"(?i)(\bBearer\s+)[A-Za-z0-9._~+\/-]+")


class InvalidEvidence(ValueError):
    pass


def redact(text: str) -> str:
    return BEARER_PATTERN.sub(r"\1[REDACTED]", SECRET_PATTERN.sub(r"\1[REDACTED]", text))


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
    attr_json = redact(json.dumps(attributes, ensure_ascii=False, default=str))
    if len(attr_json) > 2000:
        attr_json = json.dumps({"truncated": True})
    return {"timestamp": stamp, "ts_utc": ts_utc, "service": service[:100], "level": level[:20], "message": redact(message)[:4000], "kind": kind, "attributes": attr_json, "source_file": filename, "source_line": number}


def parse_evidence(content: bytes, filename: str) -> list[dict]:
    if len(content) > MAX_BYTES:
        raise InvalidEvidence("File exceeds 2 MiB local-development limit")
    filename = filename.rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    if not filename.lower().endswith(SUPPORTED_SUFFIXES):
        raise InvalidEvidence("Supported file types: .jsonl, .json, .log, .txt")
    try:
        decoded = content.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise InvalidEvidence("Only UTF-8 evidence is supported") from exc
    if filename.lower().endswith(".json"):
        try:
            root = json.loads(redact(decoded))
        except json.JSONDecodeError as exc:
            raise InvalidEvidence(f"Invalid JSON file: {exc.msg}") from exc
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


def insert_incident(title: str, source_kind: str, records: list[dict], incident_id: str | None = None) -> dict:
    if not records:
        raise InvalidEvidence("Cannot create an empty incident")
    incident_id = incident_id or f"inc_{uuid.uuid4().hex[:16]}"
    severe_count = sum(1 for item in records if item["level"] in {"ERROR", "CRITICAL", "FATAL"})
    severity = "high" if severe_count else "unknown"
    created_at = datetime.now(timezone.utc).isoformat()
    with connect() as conn:
        conn.execute("INSERT INTO incidents (id, title, source_kind, status, severity, created_at, event_count) VALUES (?,?,?,?,?,?,?)", (incident_id, title[:200], source_kind, "detected" if severe_count else "imported", severity, created_at, len(records)))
        aliases: dict[str, str] = {}
        for item in records:
            alias = aliases.setdefault(item["source_file"], f"file-{len(aliases) + 1}")
            key = f"{incident_id}|{item['source_file']}|{item['source_line']}|{item['message']}"
            evidence_id = "ev_" + hashlib.sha256(key.encode("utf-8")).hexdigest()[:20]
            content_hash = hashlib.sha256(f"{item['service']}|{item['level']}|{item['message']}".encode("utf-8")).hexdigest()
            conn.execute("INSERT INTO evidence (id, incident_id, timestamp, ts_utc, service, level, message, kind, attributes, source_alias, content_hash, source_file, source_line) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", (evidence_id, incident_id, item["timestamp"], item["ts_utc"], item["service"], item["level"], item["message"], item["kind"], item["attributes"], alias, content_hash, item["source_file"], item["source_line"]))
    with connect() as conn:
        add_event(conn, incident_id, "created", "system", {"source_kind": source_kind, "event_count": len(records)})
    return {"id": incident_id, "title": title[:200], "status": "detected" if severe_count else "imported", "severity": severity, "event_count": len(records), "source_kind": source_kind, "created_at": created_at}
