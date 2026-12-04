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
from .metric_analysis import MIN_POINTS, RANK_RULE, WINDOW_RULE, Point, analyse_series, build_series, change_row, rank_key

MAX_RESULT_CHARS = 24000
MAX_COMPARE_SERIES = 20
MAX_COMPARE_POINTS = 12
MAX_NEIGHBORS = 40
STRUCTURE_NOTE = ("Observed structure from the public component graph; edges are as recorded (row -> column). "
                  "It shows what is connected, not what caused anything.")
def _row_ids(row: Any) -> list[str]:
    """Evidence ids carried by one result row: `id`, or any `*evidence_id(s)` key, including nested lists of points."""
    out: list[str] = []
    if isinstance(row, dict):
        for key, value in row.items():
            if key == "id" or key.endswith("evidence_id"):
                if isinstance(value, str):
                    out.append(value)
            elif key.endswith("evidence_ids") and isinstance(value, list):
                out.extend(v for v in value if isinstance(v, str))
            elif isinstance(value, (list, dict)):
                out.extend(_row_ids(value))
    elif isinstance(row, list):
        for item in row:
            out.extend(_row_ids(item))
    return list(dict.fromkeys(out))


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


class RankArgs(_Args):
    limit: int = Field(default=10, ge=1, le=20)
    metric_prefix: str | None = Field(default=None, max_length=50)
class CompareArgs(_Args):
    component: str = Field(max_length=200)
    metric: str | None = Field(default=None, max_length=50)
class NeighborArgs(_Args):
    component: str = Field(max_length=200)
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
    def __init__(self, incident_id: str, repo: EvidenceRepository | None = None, allowlist: list[str] | None = None,
                 graph_loader: Callable[[str], dict | None] | None = None, specs: tuple | list = ()):
        self.incident_id = incident_id
        self.repo = repo or SqliteEvidenceRepository()
        self._graph_loader = graph_loader
        self._tools: dict[str, tuple[str, type[_Args], Callable[[Any], ToolResult]]] = {
            "search_evidence": ("Search this incident's evidence by text, service, level and time range. Returns at most 50 rows. A search that finds nothing returns a record of that search (its own evidence id, in absence_record), which can be cited for a claim that something does not exist, for example that no ERROR records exist.", SearchArgs, self._search),
            "get_evidence": ("Fetch one evidence record of this incident by id.", GetArgs, self._get),
            "list_services": ("List services in this incident with event and error counts.", NoArgs, self._list_services),
            "service_summary": ("Summarize one service's events: level counts, time span, severe evidence ids.", ServiceArgs, self._summary),
            "rank_metric_changes": (
                "For metric evidence: rank every component's metric series (3+ points) by the size of change between a baseline and the incident window, "
                "up or down. " + WINDOW_RULE + " " + RANK_RULE + " Optional metric_prefix (e.g. 'latency') and limit (max 20). "
                "Returns rows with component, metric, onset, baseline, peak, ratio, direction and the evidence ids of the points used. "
                "It describes how numbers moved; it does not say what caused them.", RankArgs, self._rank),
            "compare_windows": (
                "For metric evidence: baseline versus incident-window values of one component's metrics (optional metric name or prefix), "
                "with the evidence id of every point shown. Same rule as rank_metric_changes. Changes are not causes.", CompareArgs, self._compare),
            "component_neighbors": (
                "Components directly connected to one component in the public component graph: upstream (recorded edge into it) and downstream "
                "(recorded edge out of it). Observed structure only, not a cause. Fails if this incident has no component graph.", NeighborArgs, self._neighbors),
        }
        if allowlist is not None:
            self._tools = {k: v for k, v in self._tools.items() if k in allowlist}
        self._spec_names: dict[str, Any] = {}
        for spec in specs:  # declarative tools from the version's tool_specs; they run only vetted primitives (tool_specs.py)
            from .tool_specs import spec_args_model
            self._spec_names[spec.name] = spec
            self._tools[spec.name] = (spec.description + " (A tool defined by this version's spec; it reads this incident's evidence only.)",
                                      spec_args_model(spec), self._spec_runner(spec))

    def _spec_runner(self, spec):
        def run(args) -> ToolResult:
            from .tool_specs import run_spec
            data, ids, truncated = run_spec(spec, self, args.model_dump(exclude_none=True))
            return ToolResult(data, ids, truncated)
        return run
    def sources(self) -> dict[str, str]:
        """Tool name -> where it comes from ('built-in' or 'spec')."""
        return {n: ("spec" if n in self._spec_names else "built-in") for n in self._tools}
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
            result.evidence_ids = list(dict.fromkeys(i for row in result.data["rows"] for i in _row_ids(row)))
            if "count" in result.data:
                result.data["count"] = len(result.data["rows"])
            result.truncated = True
        return result

    def _search(self, a: SearchArgs) -> ToolResult:
        since, until = _ts(a.since, "since"), _ts(a.until, "until")
        rows = self.repo.search(self.incident_id, query=a.query, service=a.service, level=a.level, since=since, until=until, limit=a.limit)
        record = getattr(self.repo, "record_empty_search", None)
        if not rows and record is not None:  # nothing found is a finding: it gets an id of its own, so "no ERROR records exist" can be cited
            absence = record(self.incident_id, query=a.query, service=a.service, level=a.level, since=since, until=until)
            return ToolResult({"count": 0, "rows": [], "absence_record": absence}, [absence["id"]])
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
    def _series(self) -> dict:
        points = getattr(self.repo, "metric_points", None)
        if points is None:
            raise ToolError("This evidence source cannot provide metric series")
        return build_series(points(self.incident_id))
    def _rank(self, a: RankArgs) -> ToolResult:
        series = self._series()
        prefix = (a.metric_prefix or "").lower()
        analysed = [analyse_series(c, m, pts) for (c, m), pts in series.items() if m.lower().startswith(prefix)]
        analysed = [x for x in analysed if x is not None]
        tiny = [x for x in analysed if x.tiny]  # both levels are too small to mean anything for this kind of metric
        analysed = [x for x in analysed if not x.tiny]
        changed = sorted((x for x in analysed if x.changed), key=rank_key)
        rows = [change_row(x) for x in changed[:a.limit]]
        data = {"rule": WINDOW_RULE + " " + RANK_RULE, "series_compared": len(analysed), "series_changed": len(changed), "series_too_small": len(tiny),
                "count": len(rows), "rows": rows}
        if not series:
            data["note"] = "This incident has no metric evidence."
        elif not analysed:
            have = max(len(pts) for pts in series.values())
            data["note"] = f"Not enough readings yet: each series has {have}, {MIN_POINTS} are needed."
        return ToolResult(data, list(dict.fromkeys(i for r in rows for i in _row_ids(r))))
    def _compare(self, a: CompareArgs) -> ToolResult:
        series = {k: v for k, v in self._series().items() if k[0] == a.component}
        if not series:
            raise ToolError(f"No metric evidence for component '{a.component}' in this incident")
        prefix = (a.metric or "").lower()
        keys = sorted(k for k in series if k[1].lower().startswith(prefix))
        if not keys:
            raise ToolError(f"Component '{a.component}' has no metric starting with '{a.metric}'")
        rows, truncated = [], len(keys) > MAX_COMPARE_SERIES
        for comp, metric in keys[:MAX_COMPARE_SERIES]:
            pts = sorted(series[(comp, metric)], key=lambda p: (p.ts, p.id))
            res = analyse_series(comp, metric, pts)
            shown = pts[:MAX_COMPARE_POINTS]
            truncated = truncated or len(pts) > len(shown)
            row: dict = {"component": comp, "metric": metric, "points": len(pts),
                         "values": [{"evidence_id": p.id, "timestamp": p.ts, "value": float(f"{p.value:.6g}")} for p in shown]}
            if res is None:
                row.update(changed=None, note=(f"Not enough readings yet: this series has {len(pts)}, {MIN_POINTS} are needed." if len(pts) < MIN_POINTS else "all values are zero; no comparison"))
            else:
                row.update(change_row(res))
                row["changed"] = res.changed
                row["points"] = len(pts)
            rows.append(row)
        return ToolResult({"rule": WINDOW_RULE, "count": len(rows), "rows": rows}, list(dict.fromkeys(i for r in rows for i in _row_ids(r))), truncated)
    def _neighbors(self, a: NeighborArgs) -> ToolResult:
        if self._graph_loader is not None:
            graph = self._graph_loader(self.incident_id)
        else:
            from ..component_graph import load_incident_graph
            graph = load_incident_graph(self.incident_id)
        if not graph:
            raise ToolError("This incident has no component graph")
        if a.component not in graph["nodes"]:
            raise ToolError(f"Component '{a.component}' is not in this incident's component graph")
        upstream = sorted({s for s, d in graph["edges"] if d == a.component})
        downstream = sorted({d for s, d in graph["edges"] if s == a.component})
        shown_up, shown_down = upstream[:MAX_NEIGHBORS], downstream[:MAX_NEIGHBORS]
        data = {"component": a.component, "upstream": shown_up, "downstream": shown_down, "note": STRUCTURE_NOTE}
        # Citable structure: the stored rows for the recorded edges touching this component (empty for an incident whose edges were never stored).
        stored = getattr(self.repo, "structure_edges", None)
        by_edge = {(e["source"], e["target"]): e["id"] for e in (stored(self.incident_id, a.component) if stored else [])}
        edges = [{"from": src, "to": dst, "evidence_id": by_edge[(src, dst)]}
                 for src, dst in [(u, a.component) for u in shown_up] + [(a.component, d) for d in shown_down] if (src, dst) in by_edge]
        data["edges"] = edges
        data["evidence_ids"] = list(dict.fromkeys(e["evidence_id"] for e in edges))
        return ToolResult(data, list(data["evidence_ids"]), len(upstream) > MAX_NEIGHBORS or len(downstream) > MAX_NEIGHBORS)
