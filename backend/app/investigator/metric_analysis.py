"""Deterministic window-versus-baseline comparison of metric series, using only the stored values.

Rule (documented in the tool descriptions, pinned by tests):
- A series is one component's one metric (e.g. latency.p99). Points are sorted by time. At least 3 points are needed.
- Baseline = the first max(1, n // 3) points (their median). The incident window = all later points.
- A zero (or tiny) value is replaced by 1% of the series' largest absolute value before dividing, so ratios stay finite
  (and never exceed MAX_RATIO). Raw values are reported unchanged.
- change_factor = the larger of ratio and 1 / ratio, so a drop counts as much as a rise.
- A series "changed" when some window point has change_factor >= CHANGE_FACTOR_MIN. Onset = the first such point.
  Peak = the window point with the largest change_factor (earliest on ties).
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
    """Largest change first (rounded to 2 places so float noise cannot reorder), then earliest onset, then names."""
    return (-round(c.change_factor, 2), c.onset_point.ts if c.onset_point else "", c.component, c.metric)
