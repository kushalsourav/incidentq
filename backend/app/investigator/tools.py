"""Bounded, read-only investigation tools.

The incident id comes from the run context, never from model-supplied arguments. Models cannot pass a path,
file name or incident id. Unknown tools and extra arguments are rejected.
"""
from __future__ import annotations
import hashlib
import json
from dataclasses import dataclass, field
from typing import Any, Callable
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from ..evidence_repo import EvidenceRepository, SqliteEvidenceRepository
from ..ingestion import normalize_timestamp, redact

MAX_RESULT_CHARS = 24000


class ToolError(Exception):
    """Raised for rejected or failed tool calls. The message is safe to show to the model and to store."""


class _Args(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SearchArgs(_Args):
    query: str | None = Field(default=None, max_length=200)
    service: str | None = Field(default=None, max_length=100)
    level: str | None = Field(default=None, max_length=20)
    since: str | None = Field(default=None, max_length=40)
    until: str | None = Field(default=None, max_length=40)
    limit: int = Field(default=20, ge=1, le=50)


class GetArgs(_Args):
    evidence_id: str = Field(max_length=64)


class NoArgs(_Args):
    pass


class ServiceArgs(_Args):
    service: str = Field(max_length=100)


@dataclass
class ToolResult:
    data: Any
    evidence_ids: list[str] = field(default_factory=list)
    truncated: bool = False


def canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def arguments_hash(tool: str, arguments: Any) -> str:
    return hashlib.sha256(f"{tool}|{canonical_json(arguments)}".encode("utf-8")).hexdigest()[:16]


def _ts(value: str | None, name: str) -> str | None:
    if value is None:
        return None
    try:
        parsed, _ = normalize_timestamp(value)
    except ValueError as exc:
        raise ToolError(f"Invalid {name} timestamp; use ISO 8601") from exc
    return parsed


class ToolRegistry:
    def __init__(self, incident_id: str, repo: EvidenceRepository | None = None, allowlist: list[str] | None = None):
        self.incident_id = incident_id
        self.repo = repo or SqliteEvidenceRepository()
        self._tools: dict[str, tuple[str, type[_Args], Callable[[Any], ToolResult]]] = {
            "search_evidence": ("Search this incident's evidence by text, service, level and time range. Returns at most 50 rows.", SearchArgs, self._search),
            "get_evidence": ("Fetch one evidence record of this incident by id.", GetArgs, self._get),
            "list_services": ("List services in this incident with event and error counts.", NoArgs, self._list_services),
            "service_summary": ("Summarize one service's events: level counts, time span, severe evidence ids.", ServiceArgs, self._summary),
        }
        if allowlist is not None:
            self._tools = {k: v for k, v in self._tools.items() if k in allowlist}

    def names(self) -> list[str]:
        return list(self._tools)

    def schemas(self) -> list[dict]:
        return [{"name": name, "description": desc, "parameters": model.model_json_schema()} for name, (desc, model, _) in self._tools.items()]

    def execute(self, name: str, raw_arguments: Any) -> ToolResult:
        if name not in self._tools:
            raise ToolError(f"Tool '{name}' is not permitted. Permitted tools: {', '.join(self._tools)}")
        _, model, fn = self._tools[name]
        if raw_arguments is None:
            raw_arguments = {}
        if not isinstance(raw_arguments, dict):
            raise ToolError("Tool arguments must be a JSON object")
        try:
            args = model.model_validate(raw_arguments)
        except ValidationError as exc:
            problems = "; ".join(f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in exc.errors())
            raise ToolError(f"Invalid arguments: {problems}") from exc
        result = fn(args)
        result.data = json.loads(redact(canonical_json(result.data)))
        if len(canonical_json(result.data)) > MAX_RESULT_CHARS and isinstance(result.data, dict) and "rows" in result.data:
            while result.data["rows"] and len(canonical_json(result.data)) > MAX_RESULT_CHARS:
                result.data["rows"].pop()
            result.evidence_ids = [row["id"] for row in result.data["rows"]]
            result.truncated = True
        return result

    def _search(self, a: SearchArgs) -> ToolResult:
        rows = self.repo.search(self.incident_id, query=a.query, service=a.service, level=a.level,
                                since=_ts(a.since, "since"), until=_ts(a.until, "until"), limit=a.limit)
        return ToolResult({"count": len(rows), "rows": rows}, [r["id"] for r in rows])

    def _get(self, a: GetArgs) -> ToolResult:
        row = self.repo.get(self.incident_id, a.evidence_id)
        if row is None:
            raise ToolError("No evidence with that id exists in this incident")
        return ToolResult({"rows": [row]}, [row["id"]])

    def _list_services(self, _: NoArgs) -> ToolResult:
        return ToolResult({"services": self.repo.list_services(self.incident_id)})

    def _summary(self, a: ServiceArgs) -> ToolResult:
        summary = self.repo.service_summary(self.incident_id, a.service)
        if summary is None:
            raise ToolError(f"No events for service '{a.service}' in this incident")
        # Ids listed here were not read, so they do not count as retrieved evidence for citation purposes.
        return ToolResult(summary, [])
