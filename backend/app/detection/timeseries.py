"""Pure time-series bucketing of stored evidence. Only evidence with a parseable UTC timestamp is placed on the axis."""
from __future__ import annotations
from datetime import datetime, timezone

SEVERE = frozenset({"ERROR", "CRITICAL", "FATAL"})
WARN = frozenset({"WARN", "WARNING"})
MAX_BUCKETS = 2000


class TooManyBuckets(ValueError):
    pass


def _epoch(ts: str | None) -> float | None:
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _iso(epoch: float) -> str:
    return datetime.fromtimestamp(epoch, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def bucketize(rows: list[dict], bucket_seconds: int, max_buckets: int = MAX_BUCKETS) -> dict:
    rows = [r for r in rows if r.get("kind") != "structure"]  # recorded component-graph edges are not events
    logs = [(r, _epoch(r.get("ts_utc"))) for r in rows if (r.get("kind") or "log") != "metric"]
    metrics = [(r, _epoch(r.get("ts_utc"))) for r in rows if r.get("kind") == "metric"]
    timed_logs = [(r, t) for r, t in logs if t is not None]
    stamps = [t for _, t in logs + metrics if t is not None]  # the data's own time span, from logs and metrics alike (not when it was imported or replayed)
    out: dict = {"bucket_seconds": bucket_seconds, "start": None, "end": None, "data_start": _iso(min(stamps)) if stamps else None, "data_end": _iso(max(stamps)) if stamps else None,
                 "buckets": [], "services": [], "metrics": [],
                 "untimed_log_events": len(logs) - len(timed_logs), "untimed_metric_points": sum(1 for _, t in metrics if t is None)}
    if timed_logs:
        first, last = int(min(t for _, t in timed_logs) // bucket_seconds), int(max(t for _, t in timed_logs) // bucket_seconds)
        n = last - first + 1
        if n > max_buckets:
            raise TooManyBuckets(f"{n} buckets requested; the maximum is {max_buckets}. Use a larger bucket_seconds.")
        total, errors, warnings = [0] * n, [0] * n, [0] * n
        per_service: dict[str, dict[str, list[int]]] = {}
        for r, t in timed_logs:
            i = int(t // bucket_seconds) - first
            level = (r.get("level") or "").upper()
            svc = per_service.setdefault(r.get("service") or "unknown", {"total": [0] * n, "errors": [0] * n})
            total[i] += 1
            svc["total"][i] += 1
            if level in SEVERE:
                errors[i] += 1
                svc["errors"][i] += 1
            elif level in WARN:
                warnings[i] += 1
        out["start"], out["end"] = _iso(first * bucket_seconds), _iso((last + 1) * bucket_seconds)
        out["buckets"] = [{"start": _iso((first + i) * bucket_seconds), "total": total[i], "errors": errors[i], "warnings": warnings[i]} for i in range(n)]
        out["services"] = [{"service": s, **per_service[s]} for s in sorted(per_service)]
    series: dict[tuple[str, str], list[dict]] = {}
    units: dict[tuple[str, str], str] = {}
    for r, t in sorted(metrics, key=lambda p: (p[1] if p[1] is not None else float("inf"), p[0].get("source_line", 0), p[0]["id"])):
        attrs = r.get("attributes") or {}
        name, value = attrs.get("metric"), attrs.get("value")
        if t is None or not isinstance(name, str) or isinstance(value, bool) or not isinstance(value, (int, float)):
            continue
        key = (r.get("service") or "unknown", name)
        units.setdefault(key, str(attrs.get("unit", "")))
        series.setdefault(key, []).append({"at": _iso(t), "value": value, "evidence_id": r["id"]})
    out["metrics"] = [{"service": s, "metric": m, "unit": units[(s, m)], "points": pts} for (s, m), pts in sorted(series.items())]
    return out
