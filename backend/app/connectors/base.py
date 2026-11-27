"""Shared connector types. Connectors are read-only and never store credentials."""
from __future__ import annotations
import json
import re
from dataclasses import dataclass, field

ERROR_CODES = ("no_credentials", "access_denied", "not_found", "throttled", "timeout", "unreachable", "invalid_config", "bad_response", "unknown")


class SourceError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code if code in ERROR_CODES else "unknown"


@dataclass
class FetchResult:
    records: list[dict]
    fetched: int
    cursor_ms: int | None  # newest event time seen (ms); None when nothing was fetched
    truncated: bool = False  # True when the event cap stopped the fetch before the source was exhausted
    notes: list[str] = field(default_factory=list)


LEVEL_WORDS = re.compile(r"\b(FATAL|CRITICAL|ERROR|WARN(?:ING)?|INFO|DEBUG)\b", re.IGNORECASE)


def structured_fields(message: str) -> tuple[dict, str | None, str | None, str]:
    """If the message is a JSON object, return (attributes, level, service, text). Otherwise infer the level from a
    level word in the text."""
    text = message.strip()
    if text.startswith("{"):
        try:
            obj = json.loads(text)
        except json.JSONDecodeError:
            obj = None
        if isinstance(obj, dict):
            level = obj.get("level") or obj.get("severity") or obj.get("log.level")
            service = obj.get("service") or obj.get("service.name") or obj.get("app")
            body = obj.get("message") or obj.get("msg") or text
            attrs = {k: v for k, v in obj.items() if k not in ("message", "msg", "level", "severity", "service")}
            return attrs, str(level).upper() if level else None, str(service) if service else None, str(body)
    m = LEVEL_WORDS.search(text[:200])
    level = m.group(1).upper() if m else None
    return {}, ("WARN" if level == "WARNING" else level), None, text
