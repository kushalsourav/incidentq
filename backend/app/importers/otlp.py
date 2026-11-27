"""OTLP/JSON import (OpenTelemetry Protocol, JSON Protobuf encoding; https://opentelemetry.io/docs/specs/otlp/).

Traces (`resourceSpans`): one `trace` evidence row per span, keeping hex `trace_id`, `span_id`, `parent_span_id` so
the evidence graph can draw observed dependencies. Metrics (`resourceMetrics`): gauge and sum data points become
metric rows; histogram data points record count and sum. Per the spec, enum values are integers, 64-bit integers may
be strings, ids are hex strings, and unknown fields are ignored.
"""
from __future__ import annotations
import math
from datetime import datetime, timezone
from typing import Any

STATUS = {0: "unset", 1: "ok", 2: "error"}
KIND = {0: "unspecified", 1: "internal", 2: "server", 3: "client", 4: "producer", 5: "consumer"}
MAX_ITEMS = 10_000


class OTLPError(ValueError):
    pass


def is_otlp(obj: Any) -> bool:
    return isinstance(obj, dict) and ("resourceSpans" in obj or "resourceMetrics" in obj)


def _any_value(v: dict) -> Any:
    if not isinstance(v, dict):
        return None
    for key in ("stringValue", "boolValue", "doubleValue"):
        if key in v:
            return v[key]
    if "intValue" in v:
        try:
            return int(v["intValue"])
        except (TypeError, ValueError):
            return None
    if "arrayValue" in v:
        return [_any_value(x) for x in v["arrayValue"].get("values", [])]
    return None


def _attrs(items) -> dict:
    out = {}
    for kv in items or []:
        if isinstance(kv, dict) and isinstance(kv.get("key"), str):
            out[kv["key"][:100]] = _any_value(kv.get("value", {}))
    return out


def _nanos(value, where: str) -> int | None:
    if value in (None, "", 0, "0"):
        return None
    try:
        n = int(value)
    except (TypeError, ValueError) as exc:
        raise OTLPError(f"{where}: invalid unix nanos {value!r}") from exc
    return n if n > 0 else None


def _iso(nanos: int | None) -> str | None:
    if nanos is None:
        return None
    return datetime.fromtimestamp(nanos / 1e9, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def _hex(value, where: str, length: int | None = None) -> str | None:
    if value in (None, ""):
        return None
    s = str(value).lower()
    if not all(c in "0123456789abcdef" for c in s) or (length and len(s) != length):
        raise OTLPError(f"{where}: ids must be hex strings")
    return s


def parse_otlp(obj: dict, source_file: str) -> list[dict]:
    """Return normalized-record kwargs (see ingestion.make_record)."""
    from ..ingestion import make_record
    out: list[dict] = []
    for ri, rs in enumerate(obj.get("resourceSpans") or []):
        resource = _attrs((rs.get("resource") or {}).get("attributes"))
        service = str(resource.get("service.name") or "unknown")
        scopes = rs.get("scopeSpans") or rs.get("instrumentationLibrarySpans") or []
        for scope in scopes:
            for si, span in enumerate(scope.get("spans") or []):
                where = f"resourceSpans[{ri}] span {si}"
                start, end = _nanos(span.get("startTimeUnixNano"), where), _nanos(span.get("endTimeUnixNano"), where)
                status = span.get("status") or {}
                code = status.get("code", 0)
                if not isinstance(code, int):
                    raise OTLPError(f"{where}: status.code must be an integer (OTLP/JSON encodes enums as integers)")
                duration_ms = round((end - start) / 1e6, 3) if start and end and end >= start else None
                attrs = {"trace_id": _hex(span.get("traceId"), where, 32), "span_id": _hex(span.get("spanId"), where, 16),
                         "parent_span_id": _hex(span.get("parentSpanId"), where, 16), "span_name": str(span.get("name", ""))[:200],
                         "span_kind": KIND.get(span.get("kind", 0), "unspecified"), "status": STATUS.get(code, str(code)), "duration_ms": duration_ms,
                         "span_attributes": _attrs(span.get("attributes")), "resource": {k: v for k, v in resource.items() if k != "service.name"}}
                attrs = {k: v for k, v in attrs.items() if v not in (None, {}, "")}
                msg = f"span {attrs.get('span_name', '?')} ({attrs['span_kind']}) {duration_ms if duration_ms is not None else '?'} ms status={attrs['status']}"
                if status.get("message"):
                    msg += f": {str(status['message'])[:500]}"
                for ev in span.get("events") or []:
                    if ev.get("name") == "exception":
                        ex = _attrs(ev.get("attributes"))
                        msg += f" exception={ex.get('exception.type', '')}: {str(ex.get('exception.message', ''))[:300]}"
                out.append(make_record(message=msg, service=service, level="ERROR" if code == 2 else "INFO", timestamp=_iso(start), kind="trace",
                                       attributes=attrs, source_file=source_file, source_line=len(out) + 1))
                if len(out) > MAX_ITEMS:
                    raise OTLPError(f"More than {MAX_ITEMS} spans or points")
    for ri, rm in enumerate(obj.get("resourceMetrics") or []):
        resource = _attrs((rm.get("resource") or {}).get("attributes"))
        service = str(resource.get("service.name") or "unknown")
        for scope in rm.get("scopeMetrics") or rm.get("instrumentationLibraryMetrics") or []:
            for metric in scope.get("metrics") or []:
                name = str(metric.get("name", ""))[:100]
                unit = str(metric.get("unit", ""))[:20]
                if not name:
                    continue
                for kind in ("gauge", "sum"):
                    for p in (metric.get(kind) or {}).get("dataPoints") or []:
                        if "asDouble" in p:
                            value = float(p["asDouble"])
                        elif "asInt" in p:
                            try:
                                value = int(p["asInt"])
                            except (TypeError, ValueError) as exc:
                                raise OTLPError(f"metric {name}: invalid asInt") from exc
                        else:
                            continue
                        if isinstance(value, float) and not math.isfinite(value):
                            continue
                        ts = _iso(_nanos(p.get("timeUnixNano"), f"metric {name}"))
                        out.append(make_record(message=f"{name}={value}{unit}", service=service, timestamp=ts, kind="metric",
                                               attributes={"metric": name, "value": value, "unit": unit, "otlp_type": kind, "point_attributes": _attrs(p.get("attributes"))},
                                               source_file=source_file, source_line=len(out) + 1))
                for p in (metric.get("histogram") or {}).get("dataPoints") or []:
                    ts = _iso(_nanos(p.get("timeUnixNano"), f"metric {name}"))
                    try:
                        count = int(p.get("count", 0))
                    except (TypeError, ValueError) as exc:
                        raise OTLPError(f"histogram {name}: invalid count") from exc
                    total = p.get("sum")
                    out.append(make_record(message=f"{name} histogram count={count} sum={total}{unit}", service=service, timestamp=ts, kind="metric",
                                           attributes={"metric": f"{name}.count", "value": count, "unit": "", "otlp_type": "histogram", "sum": total},
                                           source_file=source_file, source_line=len(out) + 1))
                if len(out) > MAX_ITEMS:
                    raise OTLPError(f"More than {MAX_ITEMS} spans or points")
    if not out:
        raise OTLPError("OTLP payload contains no spans or data points")
    return out
