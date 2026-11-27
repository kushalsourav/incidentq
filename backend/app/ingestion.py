"""A bounded, minimal evidence ingestion baseline.

Future Kiro tasks should expand format support, provenance and PII handling.
"""
from __future__ import annotations

import hashlib
import json
import re
import uuid
from datetime import datetime, timezone
from typing import Any

from .store import connect

MAX_BYTES = 2 * 1024 * 1024
SUPPORTED_SUFFIXES = (".jsonl", ".json", ".log", ".txt")
SECRET_PATTERN = re.compile(r"(?i)(\b(?:api[_-]?key|password|secret|token)\s*[:=]\s*)[^\s,}\"']+")
BEARER_PATTERN = re.compile(r"(?i)(\bBearer\s+)[A-Za-z0-9._~+\/-]+")


class InvalidEvidence(ValueError):
    pass


def redact(text: str) -> str:
    return BEARER_PATTERN.sub(r"\1[REDACTED]", SECRET_PATTERN.sub(r"\1[REDACTED]", text))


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
        message = str(item.get("message", "")).strip()
        if not message:
            raise InvalidEvidence(f"Line {number} must have a non-empty message")
        stamp = item.get("timestamp")
        level = str(item.get("level") or item.get("severity") or "INFO").upper()
        service = str(item.get("service") or item.get("source") or "unknown")
    else:
        item = {}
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
    return {"timestamp": stamp, "service": service[:100], "level": level[:20], "message": redact(message)[:4000], "source_file": filename, "source_line": number}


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
        for item in records:
            key = f"{incident_id}|{item['source_file']}|{item['source_line']}|{item['message']}"
            evidence_id = "ev_" + hashlib.sha256(key.encode("utf-8")).hexdigest()[:20]
            conn.execute("INSERT INTO evidence (id, incident_id, timestamp, service, level, message, source_file, source_line) VALUES (?,?,?,?,?,?,?,?)", (evidence_id, incident_id, item["timestamp"], item["service"], item["level"], item["message"], item["source_file"], item["source_line"]))
    return {"id": incident_id, "title": title[:200], "status": "detected" if severe_count else "imported", "severity": severity, "event_count": len(records), "source_kind": source_kind, "created_at": created_at}
