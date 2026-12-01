"""Pure, deterministic detection and correlation over stored evidence.

No I/O, no clock, no model, no label access. Input rows (dicts): id, incident_id, ts_utc, service, level, message, kind,
attributes (dict), source_line. Output is a JSON-serializable dict whose content depends only on the input and config.
Anomalies are rule hits, not confirmed incidents or causes.
"""
from __future__ import annotations
import hashlib
import re
import statistics
from datetime import datetime, timezone
from typing import Any
from .config import DETECTOR_VERSION, DetectionConfig

CORRELATION_STATEMENT = "Correlation is temporal or identifier-based. It does not establish causation."
RESULT_NOTE = "Anomalies are deterministic rule hits over stored evidence. They are not confirmed incidents and not diagnoses."
INF = float("inf")


def _epoch(ts: str | None) -> float | None:
    if not ts:
        return None
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def _iso(epoch: float | None) -> str | None:
    if epoch is None:
        return None
    return datetime.fromtimestamp(epoch, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _hash(*parts: Any) -> str:
    return hashlib.sha256("|".join(str(p) for p in parts).encode("utf-8")).hexdigest()[:16]


class _Ev:
    __slots__ = ("id", "t", "service", "level", "message", "kind", "attrs", "line", "incident_id")

    def __init__(self, row: dict):
        self.id = row["id"]
        self.t = _epoch(row.get("ts_utc"))
        self.service = row.get("service") or "unknown"
        self.level = (row.get("level") or "INFO").upper()
        self.message = row.get("message") or ""
        self.kind = row.get("kind") or "log"
        self.attrs = row.get("attributes") or {}
        self.line = row.get("source_line") or 0
        self.incident_id = row.get("incident_id")

    def key(self):
        return (self.t if self.t is not None else INF, self.line, self.id)


class _Builder:
    def __init__(self, cfg: DetectionConfig):
        self.cfg = cfg
        self.cap = int(cfg["max_evidence_ids_per_anomaly"])
        self.items: list[dict] = []
        self.span: dict[str, tuple[float | None, float | None]] = {}

    def add(self, *, rule_id: str, category: str, severity: str, service: str | None, events: list[_Ev], score: float, summary: str,
            basis: str, details: dict, window: tuple[float | None, float | None] | None = None) -> None:
        events = sorted(events, key=lambda e: e.key())
        assert events, "an anomaly must cite evidence"
        times = [e.t for e in events if e.t is not None]
        start, end = window if window is not None else ((min(times), max(times)) if times else (None, None))
        aid = "an_" + _hash(rule_id, service, start, events[0].id)
        self.span[aid] = (start, end)
        self.items.append({
            "id": aid, "rule_id": rule_id, "category": category, "severity": severity, "service": service,
            "window_start": _iso(start), "window_end": _iso(end), "score": round(float(score), 4), "summary": summary, "basis": basis,
            "details": details, "evidence_ids": [e.id for e in events[: self.cap]], "evidence_total": len(events),
        })


# ---------------- rules ----------------

def _clusters(events: list[_Ev], window: float, min_count: int) -> list[list[_Ev]]:
    """Maximal runs of events where some window of `window` seconds holds at least `min_count` events."""
    n = len(events)
    marks: list[tuple[int, int]] = []
    for i in range(n):
        j = i
        while j + 1 < n and events[j + 1].t - events[i].t <= window:  # type: ignore[operator]
            j += 1
        if j - i + 1 >= min_count:
            marks.append((i, j))
    merged: list[list[int]] = []
    for a, b in marks:
        if merged and a <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])
    return [events[a:b + 1] for a, b in merged]


def _rule_error_burst(b: _Builder, severe_timed: list[_Ev]) -> None:
    c = b.cfg["error_burst"]
    window = float(c["window_seconds"])
    scopes: list[tuple[str | None, list[_Ev], int]] = [(None, severe_timed, int(c["min_errors_incident"]))]
    for service in sorted({e.service for e in severe_timed}):
        scopes.append((service, [e for e in severe_timed if e.service == service], int(c["min_errors_service"])))
    for service, events, minimum in scopes:
        for cluster in _clusters(events, window, minimum):
            services = sorted({e.service for e in cluster})
            where = service or f"{len(services)} service(s): {', '.join(services)}"
            span = int(cluster[-1].t - cluster[0].t)  # type: ignore[operator]
            b.add(rule_id="error_burst", category="errors", severity="high" if len(cluster) >= 2 * minimum else "medium", service=service,
                  events=cluster, score=len(cluster), basis="threshold",
                  summary=f"{len(cluster)} severe events within {span} s ({where})",
                  details={"severe_events": len(cluster), "min_required": minimum, "window_seconds": window, "scope": service or "incident"})


def _median_mad(values: list[float]) -> tuple[float, float]:
    med = statistics.median(values)
    return med, statistics.median([abs(v - med) for v in values])


def _rule_error_rate_baseline(b: _Builder, timed: list[_Ev], severe_timed: list[_Ev], skipped: list[dict]) -> None:
    c = b.cfg["error_rate_baseline"]
    size = int(c["bucket_seconds"])
    if not timed:
        skipped.append({"rule_id": "error_rate_baseline", "reason": "no_timestamps", "observed": 0, "required": int(c["baseline_min_buckets"]) + 1})
        return
    first, last = int(timed[0].t // size), int(timed[-1].t // size)  # type: ignore[operator]
    n_buckets = last - first + 1
    need = int(c["baseline_min_buckets"]) + 1
    if n_buckets < need:
        skipped.append({"rule_id": "error_rate_baseline", "reason": "insufficient_history", "observed": n_buckets, "required": need, "unit": f"{size}s buckets"})
        return
    max_buckets = int(c.get("max_buckets", 2880))
    if n_buckets > max_buckets:
        # Bounded work: a long, sparse span would mean millions of mostly empty buckets. Report instead of guessing.
        skipped.append({"rule_id": "error_rate_baseline", "reason": "span_too_long", "observed": n_buckets, "required": max_buckets, "unit": f"{size}s buckets"})
        return
    by_bucket: dict[int, list[_Ev]] = {}
    for e in severe_timed:
        by_bucket.setdefault(int(e.t // size), []).append(e)  # type: ignore[operator]
    counts = [len(by_bucket.get(first + i, [])) for i in range(n_buckets)]
    history_window = int(c.get("history_buckets", 60))
    for i in range(int(c["baseline_min_buckets"]), n_buckets):
        if counts[i] < int(c["min_count"]):
            continue  # cannot be flagged; skip the median computation
        history = [float(x) for x in counts[max(0, i - history_window):i]]
        med, mad = _median_mad(history)
        spread = max(1.4826 * mad, float(c["min_spread"]))
        z = (counts[i] - med) / spread
        if counts[i] >= int(c["min_count"]) and z >= float(c["z"]):
            start = (first + i) * size
            b.add(rule_id="error_rate_baseline", category="errors", severity="high" if z >= 2 * float(c["z"]) else "medium", service=None,
                  events=by_bucket[first + i], score=z, basis="baseline", window=(start, start + size - 1),
                  summary=f"{counts[i]} severe events in one {size} s bucket against a baseline median of {med:g}",
                  details={"bucket_count": counts[i], "baseline_median": med, "baseline_mad": mad, "robust_z": round(z, 3), "history_buckets": i, "z_threshold": float(c["z"])})


_NUM = re.compile(r"\d+")
_HEX = re.compile(r"\b[0-9a-f]{8,}\b", re.IGNORECASE)
_QUOTED = re.compile(r"'[^']*'|\"[^\"]*\"")


def _template(message: str) -> str:
    text = _QUOTED.sub('"_"', message.lower())
    text = _HEX.sub("#", text)
    return re.sub(r"\s+", " ", _NUM.sub("#", text)).strip()


def _rule_repeated_error(b: _Builder, severe: list[_Ev]) -> None:
    minimum = int(b.cfg["repeated_error"]["min_repeats"])
    groups: dict[tuple[str, str], list[_Ev]] = {}
    for e in severe:
        groups.setdefault((e.service, _template(e.message)), []).append(e)
    for (service, template), events in sorted(groups.items()):
        if len(events) >= minimum:
            b.add(rule_id="repeated_error", category="errors", severity="high" if len(events) >= 3 * minimum else "medium", service=service,
                  events=events, score=len(events), basis="threshold", summary=f"{len(events)} repeats of the same error pattern in {service}",
                  details={"template": template[:200], "repeats": len(events), "min_required": minimum})


def _rule_patterns(b: _Builder, logs: list[_Ev]) -> None:
    for family, (regex, spec) in b.cfg.compiled_patterns().items():
        groups: dict[str, list[_Ev]] = {}
        for e in logs:
            if spec["levels"] == "problem" and e.level not in b.cfg.problem_levels:
                continue
            if regex.search(e.message):
                groups.setdefault(e.service, []).append(e)
        for service, events in sorted(groups.items()):
            noun = "change event" if spec["category"] == "change" else "event"
            b.add(rule_id=f"pattern:{family}", category=spec["category"], severity=spec["severity"], service=service, events=events, score=len(events),
                  basis="threshold", summary=f"{len(events)} {noun}(s) matching the '{family}' pattern in {service}",
                  details={"family": family, "matches": len(events), "levels": spec["levels"]})


def _metric_series(metrics: list[_Ev]) -> dict[tuple[str, str], list[tuple[_Ev, float]]]:
    series: dict[tuple[str, str], list[tuple[_Ev, float]]] = {}
    for e in metrics:
        value = e.attrs.get("value")
        name = e.attrs.get("metric")
        if isinstance(name, str) and isinstance(value, (int, float)) and not isinstance(value, bool):
            series.setdefault((e.service, name), []).append((e, float(value)))
    for points in series.values():
        points.sort(key=lambda p: p[0].key())
    return series


def _rule_metrics(b: _Builder, metrics: list[_Ev], skipped: list[dict]) -> None:
    c = b.cfg["metrics"]
    thresholds = c["thresholds"]
    for (service, name), points in sorted(_metric_series(metrics).items()):
        threshold = thresholds.get(name)
        if threshold is not None:
            run: list[tuple[_Ev, float]] = []
            for point in points + [None]:  # type: ignore[list-item]
                if point is not None and point[1] >= threshold:
                    run.append(point)
                    continue
                if run:
                    peak = max(v for _, v in run)
                    unit = run[0][0].attrs.get("unit", "")
                    b.add(rule_id="metric_threshold", category="resource", severity="high" if peak >= 1.1 * threshold else "medium", service=service,
                          events=[e for e, _ in run], score=peak, basis="threshold",
                          summary=f"{name} reached {peak:g}{unit} (threshold {threshold:g}) in {service}",
                          details={"metric": name, "threshold": threshold, "peak": peak, "points": len(run), "unit": unit})
                    run = []
        timed = [p for p in points if p[0].t is not None]
        need = int(c["baseline_min_points"]) + 1
        if len(timed) < need:
            skipped.append({"rule_id": "metric_baseline", "scope": f"{service}/{name}", "reason": "insufficient_history", "observed": len(timed), "required": need})
            continue
        flagged: list[tuple[_Ev, float, float, float]] = []
        for i in range(int(c["baseline_min_points"]), len(timed) + 1):
            if i < len(timed):
                history = [v for _, v in timed[max(0, i - int(c.get("history_points", 120))):i]]
                med, mad = _median_mad(history)
                spread = max(1.4826 * mad, float(c["min_spread"]))
                e, v = timed[i]
                z = (v - med) / spread
                if abs(z) >= float(c["z"]) and abs(v - med) >= float(c["min_abs_delta"]):
                    flagged.append((e, v, med, z))
                    continue
            if flagged:
                zmax = max(abs(f[3]) for f in flagged)
                b.add(rule_id="metric_baseline", category="resource", severity="high" if zmax >= 2 * float(c["z"]) else "medium", service=service,
                      events=[f[0] for f in flagged], score=zmax, basis="baseline",
                      summary=f"{name} deviated from its own baseline in {service} (median {flagged[0][2]:g}, observed up to {max((f[1] for f in flagged), key=abs):g})",
                      details={"metric": name, "baseline_median": flagged[0][2], "robust_z_max": round(zmax, 3), "points": len(flagged), "history_points": i, "z_threshold": float(c["z"])})
                flagged = []


def _rule_metric_shift(b: _Builder, metrics: list[_Ev]) -> None:
    """Scale-free rule for short metric series (for example 5-minute data): a point that differs from the series' own early median by a factor.
    Enabled only when the detection config has a `metric_shift` block, so v1 results are unchanged."""
    c = b.cfg.raw.get("metric_shift")
    if not c:
        return
    need, k, factor = int(c["min_points"]), int(c["baseline_points"]), float(c["factor"])
    for (service, name), points in sorted(_metric_series(metrics).items()):
        timed = [p for p in points if p[0].t is not None]
        if len(timed) < need:
            continue
        scale = max(abs(v) for _, v in timed)
        if scale == 0:
            continue
        floor = max(scale * 0.01, 1e-12)
        base = sorted(v for _, v in timed[:k])[len(timed[:k]) // 2]
        eff = lambda x: max(abs(x), floor)  # noqa: E731 - a zero never divides
        low = name.lower()
        worse = (lambda v: v > base) if low.startswith(("latency", "duration", "error")) else (lambda v: v < base) if ("availab" in low or "success" in low) else (lambda v: True)  # a faster service is not a warning
        flagged = [(e, v, max(eff(v) / eff(base), eff(base) / eff(v))) for e, v in timed[k:] if worse(v) and max(eff(v) / eff(base), eff(base) / eff(v)) >= factor]
        if len(flagged) < int(c.get("min_points_over", 1)):
            continue
        peak = max(flagged, key=lambda f: f[2])
        direction = "rose" if peak[1] >= base else "fell"
        b.add(rule_id="metric_shift", category="resource", severity="high" if peak[2] >= 2 * factor else "medium", service=service, events=[f[0] for f in flagged], score=peak[2], basis="baseline",
              summary=f"{name} {direction} {'more than 50x' if peak[2] > 50 else format(peak[2], '.1f') + 'x'} against its own early level in {service}",
              details={"metric": name, "baseline": round(base, 6), "peak": round(peak[1], 6), "peak_at": _iso(peak[0].t), "factor": round(peak[2], 3), "direction": direction, "points": len(flagged), "baseline_points": k})
# ---------------- correlation ----------------

def _correlate(b: _Builder, by_id: dict[str, _Ev]) -> tuple[list[dict], list[str]]:
    anomalies = b.items
    index = {a["id"]: a for a in anomalies}
    parent = {a["id"]: a["id"] for a in anomalies}
    reasons: dict[str, set[str]] = {a["id"]: set() for a in anomalies}

    def find(x: str) -> str:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(x: str, y: str, reason: str) -> None:
        rx, ry = find(x), find(y)
        reasons[rx].add(reason)
        reasons[ry].add(reason)
        if rx != ry:
            parent[ry] = rx
            reasons[rx] |= reasons[ry]

    gap = float(b.cfg["correlation_window_seconds"])
    timed = sorted((a for a in anomalies if b.span[a["id"]][0] is not None), key=lambda a: (b.span[a["id"]][0], a["id"]))
    run_end, prev = None, None
    for a in timed:
        start, end = b.span[a["id"]]
        if prev is not None and start - run_end <= gap:  # type: ignore[operator]
            union(prev, a["id"], "time_proximity")
            run_end = max(run_end, end)  # type: ignore[type-var]
        else:
            run_end = end
        prev = a["id"]
    for attr, reason in (("trace_id", "shared_trace_id"), ("request_id", "shared_request_id")):
        owners: dict[str, str] = {}
        for a in anomalies:
            for eid in a["evidence_ids"]:
                value = by_id[eid].attrs.get(attr)
                if isinstance(value, (str, int)) and str(value):
                    first = owners.setdefault(str(value), a["id"])
                    if first != a["id"]:
                        union(first, a["id"], reason)
    comps: dict[str, list[str]] = {}
    for a in anomalies:
        comps.setdefault(find(a["id"]), []).append(a["id"])
    groups, grouped = [], set()
    for root, ids in comps.items():
        members = [index[i] for i in ids]
        services = {m["service"] for m in members if m["service"]}
        if len(members) < 2 or len(services) < 2:
            continue
        order = sorted(members, key=lambda m: (b.span[m["id"]][0] if b.span[m["id"]][0] is not None else INF, m["id"]))
        first_seen: list[str] = []
        for m in order:
            if m["service"] and m["service"] not in first_seen:
                first_seen.append(m["service"])
        signals = [m for m in order if m["category"] != "change" and b.span[m["id"]][0] is not None]
        earliest = signals[0] if signals else None
        preceding = [m["id"] for m in order if m["category"] == "change" and earliest and b.span[m["id"]][0] is not None and b.span[m["id"]][0] <= b.span[earliest["id"]][0]]
        starts = [b.span[m["id"]][0] for m in order if b.span[m["id"]][0] is not None]
        ends = [b.span[m["id"]][1] for m in order if b.span[m["id"]][1] is not None]
        groups.append({
            "id": "cg_" + _hash(*sorted(ids)), "anomaly_ids": [m["id"] for m in order], "services": first_seen,
            "window_start": _iso(min(starts)) if starts else None, "window_end": _iso(max(ends)) if ends else None,
            "basis": sorted(reasons[find(root)]) or ["time_proximity"],
            "earliest_signal_anomaly_id": earliest["id"] if earliest else None, "preceding_change_anomaly_ids": preceding,
            "timeline": [{"at": m["window_start"], "anomaly_id": m["id"], "rule_id": m["rule_id"], "category": m["category"], "service": m["service"],
                          "summary": m["summary"], "evidence_ids": m["evidence_ids"]} for m in order],
            "statement": CORRELATION_STATEMENT,
        })
        grouped.update(ids)
    groups.sort(key=lambda g: (g["window_start"] or "~", g["id"]))
    return groups, sorted(a["id"] for a in anomalies if a["id"] not in grouped)


# ---------------- entry point ----------------

def detect(rows: list[dict], cfg: DetectionConfig) -> dict:
    rows = [r for r in rows if r.get("kind") != "structure"]  # recorded component-graph edges are structure, not observations
    events = sorted((_Ev(r) for r in rows), key=lambda e: e.key())
    by_id = {e.id: e for e in events}
    logs = [e for e in events if e.kind != "metric"]
    metrics = [e for e in events if e.kind == "metric"]
    timed = [e for e in logs if e.t is not None]
    severe = [e for e in logs if e.level in cfg.severe]
    severe_timed = [e for e in severe if e.t is not None]
    skipped: list[dict] = []
    b = _Builder(cfg)
    if severe_timed:
        _rule_error_burst(b, severe_timed)
    else:
        skipped.append({"rule_id": "error_burst", "reason": "no_timed_severe_events", "observed": 0, "required": int(cfg["error_burst"]["min_errors_incident"])})
    _rule_error_rate_baseline(b, timed, severe_timed, skipped)
    _rule_repeated_error(b, severe)
    _rule_patterns(b, logs)
    _rule_metrics(b, metrics, skipped)
    _rule_metric_shift(b, metrics)
    b.items.sort(key=lambda a: (a["window_start"] or "~", a["rule_id"], a["service"] or "", a["id"]))
    groups, uncorrelated = _correlate(b, by_id)
    return {
        "detector_version": DETECTOR_VERSION, "note": RESULT_NOTE,
        "counts": {"evidence": len(events), "logs": len(logs), "metrics": len(metrics), "timed": sum(1 for e in events if e.t is not None),
                   "untimed": sum(1 for e in events if e.t is None)},
        "anomalies": b.items, "correlations": groups, "uncorrelated_anomaly_ids": uncorrelated, "skipped": sorted(skipped, key=lambda s: (s["rule_id"], s.get("scope", ""))),
    }
