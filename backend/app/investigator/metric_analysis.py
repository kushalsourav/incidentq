"""Deterministic window-versus-baseline comparison of metric series, using only the stored values.

Rule (documented in the tool descriptions, pinned by tests):
- A series is one component's one metric (e.g. latency.p99). Points are sorted by time. At least 3 points are needed.
- Baseline = the first max(1, n // 3) points (their median). The incident window = all later points.
- A zero (or tiny) value is replaced by 1% of the series' largest absolute value before dividing, so ratios stay finite
  (and never exceed MAX_RATIO). Raw values are reported unchanged.
- change_factor = the larger of ratio and 1 / ratio, so a drop counts as much as a rise.
- A series "changed" when some window point has change_factor >= CHANGE_FACTOR_MIN. Onset = the first such point.
  Peak = the window point with the largest change_factor (earliest on ties).
- Ranking (rank_metric_changes): changes for the worse come before changes for the better. A series is ignored when its baseline and its peak are both below the smallest amount that means anything for that kind of
  metric (a count under 20 per reading, a latency under 10 ms, CPU under 1, memory under 10 MB). The rest are ranked by earliest onset, then size of change;
  latency, errors, availability, CPU and memory come before anything else (request counts, sockets, disk traffic).
This describes how the stored numbers moved. It says nothing about what caused them.
"""
from __future__ import annotations
import math
from dataclasses import dataclass
from statistics import median

MIN_POINTS = 3
CHANGE_FACTOR_MIN = 1.25
MAX_RATIO = 1000.0
MAX_BASELINE_IDS = 3
WINDOW_RULE = ("Baseline = median of the first max(1, n // 3) points of each series; incident window = the later points. "
               "ratio = peak / baseline (a zero is replaced by 1% of the series' largest value). A series counts as changed "
               "when a window point differs from the baseline by a factor of 1.25 or more, up or down. Onset = first such point.")
RANK_RULE = ("Series whose baseline and peak are both tiny for their kind (a count under 20 per reading, a latency under 10 ms, CPU under 1, memory under 10 MB) are left out. "
             "The rest are ranked by earliest onset, then by size of change; changes for the worse (latency, errors, CPU or memory up, availability down) come before changes for the better, "
             "and latency, errors, availability, CPU and memory come before request counts and other volumes.")
PREFERRED_KINDS = frozenset({"latency", "errors", "availability", "cpu", "memory"})
def metric_kind(metric: str) -> str:
    """latency, errors, availability, cpu, memory, count, disk or other, from the metric's name alone."""
    m = metric.lower()
    if m.startswith(("latency", "duration")) or "latency" in m or "response_time" in m:
        return "latency"
    if "error" in m or "fail" in m:
        return "errors"
    if "availab" in m or "success" in m or "uptime" in m:
        return "availability"
    if m.startswith("cpu"):
        return "cpu"
    if m.startswith("mem") or "memory" in m or "rss" in m:
        return "memory"
    if "disk" in m:
        return "disk"
    if any(w in m for w in ("request", "count", "rps", "throughput", "workload", "socket", "connection")):
        return "count"
    return "other"
def metric_word(metric: str) -> str:
    """What the series measures, in the words a person uses: latency, errors, availability, request count, CPU, memory, disk activity."""
    k, m = metric_kind(metric), metric.lower()
    if k == "count":
        return "request count" if ("request" in m or "workload" in m or "rps" in m or "throughput" in m) else "connection count"
    return {"latency": "latency", "errors": "errors", "availability": "availability", "cpu": "CPU", "memory": "memory", "disk": "disk activity"}.get(k, metric.split(".")[0].replace("_", " "))
def min_level(metric: str) -> float | None:
    """The smallest value that means anything for this kind of metric, or None when any value does. The unit is read from the name (ms, mb, pct); a bare name is taken as seconds and bytes."""
    k, m = metric_kind(metric), metric.lower()
    if k == "count":
        return 20.0
    if k == "latency":
        return 10.0 if m.endswith(("_ms", ".ms")) or "_ms_" in m else 0.01
    if k == "cpu":
        return 1.0
    if k == "memory":
        return 10.0 if m.endswith(("_mb", ".mb")) or "_mb_" in m else 1.0 if ("pct" in m or "percent" in m) else 10_000_000.0
    if k == "disk":
        return 100_000.0
    return None


@dataclass(frozen=True)
class Point:
    id: str
    ts: str
    value: float


@dataclass(frozen=True)
class SeriesChange:
    component: str
    metric: str
    points: tuple[Point, ...]
    baseline_points: tuple[Point, ...]
    baseline: float
    peak_point: Point
    onset_point: Point | None
    ratio: float
    change_factor: float

    @property
    def changed(self) -> bool:
        return self.onset_point is not None

    @property
    def direction(self) -> str:
        return "up" if self.ratio >= 1 else "down"
    @property
    def tiny(self) -> bool:
        """Both the usual level and the peak are below the smallest amount that means anything for this kind of metric."""
        floor = min_level(self.metric)
        return floor is not None and max(abs(self.baseline), abs(self.peak_point.value)) < floor
    @property
    def preferred(self) -> bool:
        return metric_kind(self.metric) in PREFERRED_KINDS
    @property
    def improving(self) -> bool:
        """It moved the good way: latency, errors, CPU or memory went down, or availability went up. That is a change, but not trouble."""
        kind = metric_kind(self.metric)
        return (kind in ("latency", "errors", "cpu", "memory") and self.direction == "down") or (kind == "availability" and self.direction == "up")


def _num(x: float) -> float:
    return float(f"{x:.6g}")


def analyse_series(component: str, metric: str, points: list[Point]) -> SeriesChange | None:
    """None when the series has fewer than MIN_POINTS usable points or only zeros."""
    pts = sorted(points, key=lambda p: (p.ts, p.id))
    n = len(pts)
    if n < MIN_POINTS:
        return None
    scale = max(abs(p.value) for p in pts)
    if scale == 0:
        return None
    floor = max(scale * 0.01, 1e-12)
    k = max(1, n // 3)
    base_pts = pts[:k]
    baseline = float(median(p.value for p in base_pts))
    window = pts[k:]

    def eff(x: float) -> float:
        return max(abs(x), floor)

    def ratio_of(p: Point) -> float:
        return min(max(eff(p.value) / eff(baseline), 1 / MAX_RATIO), MAX_RATIO)

    def factor_of(p: Point) -> float:
        r = ratio_of(p)
        return max(r, 1 / r)

    peak = window[0]
    for p in window[1:]:
        if factor_of(p) > factor_of(peak):  # strict: the earliest point wins a tie
            peak = p
    onset = next((p for p in window if factor_of(p) >= CHANGE_FACTOR_MIN), None)
    return SeriesChange(component, metric, tuple(pts), tuple(base_pts), baseline, peak, onset, ratio_of(peak), factor_of(peak))


def build_series(rows: list[dict]) -> dict[tuple[str, str], list[Point]]:
    """Group metric rows ({id, ts, service, metric, value}) into series; non-finite values and rows without a time are skipped."""
    out: dict[tuple[str, str], list[Point]] = {}
    for r in rows:
        v = r.get("value")
        if not isinstance(v, (int, float)) or isinstance(v, bool) or not math.isfinite(v) or not r.get("ts"):
            continue
        out.setdefault((r["service"], r["metric"]), []).append(Point(r["id"], r["ts"], float(v)))
    return out


def change_row(c: SeriesChange) -> dict:
    """Compact JSON-safe description of one changed series. Every id is of a point the numbers were computed from."""
    return {
        "component": c.component, "metric": c.metric,
        "onset": c.onset_point.ts if c.onset_point else None,
        "baseline": _num(c.baseline), "peak": _num(c.peak_point.value), "peak_at": c.peak_point.ts,
        "ratio": _num(c.ratio), "direction": c.direction, "points": len(c.points),
        "baseline_evidence_ids": [p.id for p in c.baseline_points[:MAX_BASELINE_IDS]],
        "onset_evidence_id": c.onset_point.id if c.onset_point else None,
        "peak_evidence_id": c.peak_point.id,
    }


def rank_key(c: SeriesChange) -> tuple:
    """Changes for the worse before changes for the better; latency, errors, availability, CPU and memory before other readings; within each group the earliest onset,
    then the largest change (rounded to 2 places so float noise cannot reorder), then names."""
    return (c.improving, not c.preferred, c.onset_point.ts if c.onset_point else "~", -round(c.change_factor, 2), c.component, c.metric)
