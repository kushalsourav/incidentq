"""Declarative tool specs: new investigator tools written as JSON over a small set of vetted, read-only primitives.

Nothing in a spec is executed as code. A spec names up to four primitive calls; arguments are literals, the spec tool's own
parameters, or a field of an earlier step's first row. Every primitive is bounded, scoped to the run's incident (the model never
supplies an incident id) and returns rows that carry evidence ids, so a spec tool can only return evidence that exists.

Spec format (validated by `ToolSpec`):
{
  "name": "peak_latency_by_component",            # lowercase, 3-40 chars, must not reuse a built-in tool name
  "description": "...",
  "parameters": {"type": "object", "properties": {"metric": {"type": "string", "description": "..."}}, "required": ["metric"]},
  "steps": [{"primitive": "rank_changes", "args": {"metric_prefix": {"param": "metric"}, "top_n": 5}},
            {"primitive": "neighbors", "args": {"component": {"from_step": 0, "field": "component"}, "direction": "both"}}],
  "output": {"fields": ["component", "ratio"], "limit": 10}
}
"""
from __future__ import annotations
import json
import re
from dataclasses import dataclass
from typing import Any, Callable, Literal
from pydantic import BaseModel, ConfigDict, Field, ValidationError, create_model, field_validator
from .metric_analysis import Point, analyse_series, build_series

MAX_STEPS = 4
MAX_SPEC_BYTES = 6000
MAX_SPECS_PER_VERSION = 6
MAX_OUTPUT_ROWS = 30
MAX_SERIES_POINTS = 30
NAME_RE = re.compile(r"^[a-z][a-z0-9_]{2,39}$")
FIELD_RE = re.compile(r"^[a-z_][a-z0-9_]{0,40}$")
PARAM_TYPES = {"string": str, "integer": int, "number": float, "boolean": bool}
BUILTIN_TOOLS = frozenset({"search_evidence", "get_evidence", "list_services", "service_summary", "rank_metric_changes", "compare_windows", "component_neighbors"})


class SpecError(ValueError):
    """A tool spec is invalid. The message is safe to show to the improver agent and in the UI."""


# ---------------------------------------------------------------- primitives
class _P(BaseModel):
    model_config = ConfigDict(extra="forbid")


class FilterEvidence(_P):
    service: str | None = Field(default=None, max_length=100)
    level: str | None = Field(default=None, max_length=20)
    text: str | None = Field(default=None, max_length=200)
    start: str | None = Field(default=None, max_length=40)
    end: str | None = Field(default=None, max_length=40)
    limit: int = Field(default=20, ge=1, le=50)


class MetricSeries(_P):
    component: str = Field(max_length=200)
    metric: str = Field(max_length=50)
    start: str | None = Field(default=None, max_length=40)
    end: str | None = Field(default=None, max_length=40)


class WindowStats(_P):
    component: str = Field(max_length=200)
    metric: str = Field(max_length=50)
    window: Literal["baseline", "incident"]
    stat: Literal["mean", "max", "p95"] = "mean"


class CompareWindows(_P):
    component: str = Field(max_length=200)
    metric: str | None = Field(default=None, max_length=50)


class RankChanges(_P):
    metric_prefix: str | None = Field(default=None, max_length=50)
    top_n: int = Field(default=10, ge=1, le=20)


class Neighbors(_P):
    component: str = Field(max_length=200)
    direction: Literal["up", "down", "both"] = "both"


@dataclass(frozen=True)
class Primitive:
    description: str
    model: type[_P]
    run: Callable[[Any, Any], tuple[list[dict], dict]]  # (registry, args) -> (rows, extra top-level keys)


def _p95(values: list[float]) -> float:
    s = sorted(values)
    return s[min(len(s) - 1, max(0, int(round(0.95 * (len(s) - 1)))))]


def _prim_filter(reg, a: FilterEvidence):
    from .tools import SearchArgs
    res = reg._search(SearchArgs(query=a.text, service=a.service, level=a.level, since=a.start, until=a.end, limit=a.limit))
    return res.data["rows"], {}


def _series_for(reg, component: str, metric: str) -> list[Point]:
    pts = reg._series().get((component, metric))
    if not pts:
        from .tools import ToolError
        raise ToolError(f"No metric '{metric}' for component '{component}' in this incident")
    return sorted(pts, key=lambda p: (p.ts, p.id))


def _prim_series(reg, a: MetricSeries):
    pts = [p for p in _series_for(reg, a.component, a.metric) if (not a.start or p.ts >= a.start) and (not a.end or p.ts <= a.end)]
    rows = [{"evidence_id": p.id, "timestamp": p.ts, "value": float(f"{p.value:.6g}"), "component": a.component, "metric": a.metric} for p in pts[:MAX_SERIES_POINTS]]
    return rows, {"points": len(pts)}


def _prim_window(reg, a: WindowStats):
    pts = _series_for(reg, a.component, a.metric)
    res = analyse_series(a.component, a.metric, pts)
    if res is None:
        from .tools import ToolError
        raise ToolError("Fewer than 3 usable points, or all zero: no windows")
    k = len(res.baseline_points)
    chosen = list(res.baseline_points) if a.window == "baseline" else list(res.points[k:])
    vals = [p.value for p in chosen]
    value = sum(vals) / len(vals) if a.stat == "mean" else max(vals) if a.stat == "max" else _p95(vals)
    row = {"component": a.component, "metric": a.metric, "window": a.window, "stat": a.stat, "value": float(f"{value:.6g}"), "points": len(chosen),
           "evidence_ids": [p.id for p in chosen[:12]]}
    return [row], {}


def _prim_compare(reg, a: CompareWindows):
    from .tools import CompareArgs
    res = reg._compare(CompareArgs(component=a.component, metric=a.metric))
    return res.data["rows"], {}


def _prim_rank(reg, a: RankChanges):
    from .tools import RankArgs
    res = reg._rank(RankArgs(limit=a.top_n, metric_prefix=a.metric_prefix))
    return res.data["rows"], {k: v for k, v in res.data.items() if k in ("series_compared", "series_changed")}


def _prim_neighbors(reg, a: Neighbors):
    from .tools import NeighborArgs
    res = reg._neighbors(NeighborArgs(component=a.component))
    d = res.data
    rows = []
    for e in d.get("edges", []):
        direction = "up" if e["to"] == a.component else "down"
        if a.direction in ("both", direction):
            rows.append({"component": e["from"] if direction == "up" else e["to"], "direction": direction, "evidence_id": e["evidence_id"]})
    listed = [(c, "up") for c in d["upstream"]] + [(c, "down") for c in d["downstream"]]
    have = {(r["component"], r["direction"]) for r in rows}
    for c, direction in listed:
        if (c, direction) not in have and a.direction in ("both", direction):
            rows.append({"component": c, "direction": direction})
    return rows, {}


PRIMITIVES: dict[str, Primitive] = {
    "filter_evidence": Primitive("Evidence rows of this incident filtered by service, level, text and time range (at most 50).", FilterEvidence, _prim_filter),
    "metric_series": Primitive("The points of one component's one metric in time order (at most 30), each with its evidence id.", MetricSeries, _prim_series),
    "window_stats": Primitive("One statistic (mean, max or p95) of a metric over its baseline or incident window, with the ids of the points used.", WindowStats, _prim_window),
    "compare_windows": Primitive("Baseline versus incident-window values of one component's metrics, with evidence ids.", CompareWindows, _prim_compare),
    "rank_changes": Primitive("Components' metric series ranked by the size of change from baseline, with evidence ids.", RankChanges, _prim_rank),
    "neighbors": Primitive("Components directly connected to one component in the recorded component graph. Structure only, never a cause.", Neighbors, _prim_neighbors),
}


def primitives_catalogue() -> list[dict]:
    return [{"name": n, "description": p.description, "parameters": p.model.model_json_schema()} for n, p in PRIMITIVES.items()]


# ---------------------------------------------------------------- spec model
class Step(BaseModel):
    model_config = ConfigDict(extra="forbid")
    primitive: str
    args: dict[str, Any] = Field(default_factory=dict)


class Output(BaseModel):
    model_config = ConfigDict(extra="forbid")
    fields: list[str] = Field(default_factory=list, max_length=12)
    limit: int = Field(default=10, ge=1, le=MAX_OUTPUT_ROWS)

    @field_validator("fields")
    @classmethod
    def _fields_ok(cls, v: list[str]) -> list[str]:
        bad = [f for f in v if not FIELD_RE.match(f)]
        if bad:
            raise ValueError(f"invalid field name(s): {bad}")
        return v


class ToolSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str
    description: str = Field(min_length=10, max_length=400)
    parameters: dict[str, Any] = Field(default_factory=lambda: {"type": "object", "properties": {}})
    steps: list[Step] = Field(min_length=1, max_length=MAX_STEPS)
    output: Output = Field(default_factory=Output)

    @field_validator("name")
    @classmethod
    def _name_ok(cls, v: str) -> str:
        if not NAME_RE.match(v):
            raise ValueError("name must be lowercase letters, digits and underscores, 3 to 40 characters, starting with a letter")
        if v in BUILTIN_TOOLS:
            raise ValueError(f"name '{v}' is a built-in tool")
        return v


def _param_props(spec: ToolSpec) -> dict[str, dict]:
    p = spec.parameters
    if not isinstance(p, dict) or p.get("type", "object") != "object":
        raise SpecError("parameters must be a JSON-schema object")
    unknown = sorted(set(p) - {"type", "properties", "required"})
    if unknown:
        raise SpecError(f"parameters may only contain type, properties, required; got {unknown}")
    props = p.get("properties", {})
    if not isinstance(props, dict) or len(props) > 6:
        raise SpecError("parameters.properties must be an object with at most 6 entries")
    for name, prop in props.items():
        if not FIELD_RE.match(name):
            raise SpecError(f"parameter name '{name}' is not allowed")
        if not isinstance(prop, dict) or prop.get("type") not in PARAM_TYPES:
            raise SpecError(f"parameter '{name}' needs a type of {sorted(PARAM_TYPES)}")
        extra = sorted(set(prop) - {"type", "description", "enum", "default", "minimum", "maximum"})
        if extra:
            raise SpecError(f"parameter '{name}' has unsupported keys {extra}")
    for r in p.get("required", []):
        if r not in props:
            raise SpecError(f"required parameter '{r}' is not defined")
    return props


def validate_spec(raw: Any) -> ToolSpec:
    """Parse and check a spec. Raises SpecError with a message that says what to change."""
    if isinstance(raw, (str, bytes)):
        try:
            raw = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise SpecError(f"not valid JSON: {exc.msg}") from exc
    if not isinstance(raw, dict):
        raise SpecError("a spec must be a JSON object")
    if len(json.dumps(raw)) > MAX_SPEC_BYTES:
        raise SpecError(f"spec is larger than {MAX_SPEC_BYTES} bytes")
    try:
        spec = ToolSpec.model_validate(raw)
    except ValidationError as exc:
        raise SpecError("; ".join(f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in exc.errors())[:600]) from exc
    props = _param_props(spec)
    for i, step in enumerate(spec.steps):
        prim = PRIMITIVES.get(step.primitive)
        if prim is None:
            raise SpecError(f"step {i}: unknown primitive '{step.primitive}'. Available: {', '.join(PRIMITIVES)}")
        allowed = set(prim.model.model_fields)
        unknown = sorted(set(step.args) - allowed)
        if unknown:
            raise SpecError(f"step {i}: primitive '{step.primitive}' has no argument(s) {unknown}. Arguments: {sorted(allowed)}")
        for key, value in step.args.items():
            if isinstance(value, dict):
                if set(value) == {"param"}:
                    if value["param"] not in props:
                        raise SpecError(f"step {i}: argument '{key}' uses undefined parameter '{value['param']}'")
                elif set(value) == {"from_step", "field"}:
                    j, f = value["from_step"], value["field"]
                    if not isinstance(j, int) or isinstance(j, bool) or not (0 <= j < i):
                        raise SpecError(f"step {i}: argument '{key}' can only read from an earlier step (0 to {i - 1})")
                    if not isinstance(f, str) or not FIELD_RE.match(f):
                        raise SpecError(f"step {i}: argument '{key}' has an invalid field name")
                else:
                    raise SpecError(f"step {i}: argument '{key}' must be a literal, {{\"param\": name}} or {{\"from_step\": n, \"field\": name}}")
            elif isinstance(value, (list, tuple)):
                raise SpecError(f"step {i}: argument '{key}' must be a single value, not a list")
        required = [n for n, f in prim.model.model_fields.items() if f.is_required()]
        missing = [n for n in required if n not in step.args]
        if missing:
            raise SpecError(f"step {i}: primitive '{step.primitive}' needs argument(s) {missing}")
    return spec


def spec_args_model(spec: ToolSpec) -> type[BaseModel]:
    """The pydantic model that validates a spec tool's own arguments (extra keys are rejected, like built-in tools)."""
    props = _param_props(spec)
    required = set(spec.parameters.get("required", []))
    fields: dict[str, Any] = {}
    for name, prop in props.items():
        py = PARAM_TYPES[prop["type"]]
        kw: dict[str, Any] = {"description": str(prop.get("description", ""))[:200]}
        if "minimum" in prop and prop["type"] in ("integer", "number"):
            kw["ge"] = prop["minimum"]
        if "maximum" in prop and prop["type"] in ("integer", "number"):
            kw["le"] = prop["maximum"]
        if prop["type"] == "string":
            kw["max_length"] = 200
        if name in required:
            fields[name] = (py, Field(**kw))
        else:
            fields[name] = (py | None, Field(default=prop.get("default"), **kw))
    return create_model(f"Spec_{spec.name}", __config__=ConfigDict(extra="forbid"), **fields)


# ---------------------------------------------------------------- execution
def _first_row_field(rows: list[dict], field: str):
    for row in rows:
        if field in row and row[field] is not None:
            return row[field]
    return None


def run_spec(spec: ToolSpec, registry, arguments: dict[str, Any]) -> tuple[dict, list[str], bool]:
    """Run a validated spec against a ToolRegistry. Returns (data, evidence ids, truncated). Raises ToolError."""
    from .tools import ToolError, _row_ids
    outputs: list[list[dict]] = []
    extra: dict = {}
    rows: list[dict] = []
    for i, step in enumerate(spec.steps):
        prim = PRIMITIVES[step.primitive]
        args: dict[str, Any] = {}
        for key, value in step.args.items():
            if isinstance(value, dict) and "param" in value:
                if arguments.get(value["param"]) is None:
                    continue  # an optional parameter the caller left out
                args[key] = arguments[value["param"]]
            elif isinstance(value, dict) and "from_step" in value:
                got = _first_row_field(outputs[value["from_step"]], value["field"])
                if got is None:
                    raise ToolError(f"step {i}: step {value['from_step']} returned no '{value['field']}' to use; the spec found nothing to follow")
                args[key] = got
            else:
                args[key] = value
        try:
            parsed = prim.model.model_validate(args)
        except ValidationError as exc:
            raise ToolError(f"step {i} ({step.primitive}): " + "; ".join(f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in exc.errors())[:300]) from exc
        rows, extra = prim.run(registry, parsed)
        outputs.append(rows)
    total = len(rows)
    keep = set(spec.output.fields)
    shaped: list[dict] = []
    for row in rows[:spec.output.limit]:
        if not keep:
            shaped.append(row)
            continue
        ids = {k: v for k, v in row.items() if k == "id" or k.endswith("evidence_id") or k.endswith("evidence_ids")}  # citations always survive
        shaped.append({**{k: v for k, v in row.items() if k in keep}, **ids})
    data = {"tool": spec.name, "count": len(shaped), "rows": shaped, **extra}
    return data, list(dict.fromkeys(i for r in shaped for i in _row_ids(r))), total > len(shaped)


def load_specs(files: list[tuple[str, str]]) -> list[ToolSpec]:
    """Validate spec files given as (relative name, text). Raises SpecError naming the file."""
    if len(files) > MAX_SPECS_PER_VERSION:
        raise SpecError(f"a version may have at most {MAX_SPECS_PER_VERSION} tool specs")
    out: list[ToolSpec] = []
    for name, text in files:
        try:
            out.append(validate_spec(text))
        except SpecError as exc:
            raise SpecError(f"{name}: {exc}") from exc
    names = [s.name for s in out]
    if len(set(names)) != len(names):
        raise SpecError("two tool specs share a name")
    return out
