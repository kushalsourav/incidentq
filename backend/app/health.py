"""Service health from the metrics stored so far. Rules only, no model. Only latency-like and availability-like metrics decide a status; volumes (request counts) do not.

Each service is compared with its OWN earlier normal level: the median of its first readings (the first third of the readings up to `at`, at least one).
A service is `healthy` (nothing moved), `slower` (a latency-like metric is at least 1.5x its normal), `degraded` (3x or more, or an availability-like metric lost 10% or more),
or `no_data` (fewer than two readings). The main metric of a service is its most changed one, latency first. Nothing here says why something changed.
"""
from __future__ import annotations
from statistics import median
from .evidence_repo import SqliteEvidenceRepository
from .investigator.metric_analysis import min_level

SLOWER = 1.5
DEGRADED = 3.0
AVAILABILITY_LOSS = 0.10
SEVERITY = {"degraded": 0, "slower": 1, "healthy": 2, "no_data": 3}


def _kind(metric: str) -> str:
    m = metric.lower()
    if m.startswith("latency") or "duration" in m or "response" in m:
        return "latency"
    if "availab" in m or "success" in m or "uptime" in m:
        return "availability"
    return "other"


def _factor(base: float, now: float, floor: float) -> float:
    b, n = max(abs(base), floor), max(abs(now), floor)
    return max(n / b, b / n)


def compute(incident_id: str, at: str | None = None, repo: SqliteEvidenceRepository | None = None) -> dict:
    """One entry per service, worst first. `at` (ISO time) limits the readings to those that had arrived by then."""
    repo = repo or SqliteEvidenceRepository()
    series: dict[tuple[str, str], list[dict]] = {}
    for r in repo.metric_points(incident_id):
        if not r.get("ts") or (at and r["ts"] > at):
            continue
        series.setdefault((r["service"], r["metric"]), []).append(r)
    by_service: dict[str, list[dict]] = {}
    for (service, metric), pts in series.items():
        pts.sort(key=lambda p: (p["ts"], p["id"]))
        scale = max(abs(p["value"]) for p in pts) or 1.0
        floor = max(scale * 0.01, 1e-12)
        if len(pts) < 2:
            continue
        k = max(1, len(pts) // 3)
        base_pts = pts[:k]
        base = float(median(p["value"] for p in base_pts))
        cur = pts[-1]
        kind = _kind(metric)
        level = min_level(metric)
        if level is not None and scale < level:
            kind = "other"  # the readings are too small to mean anything for this kind of metric (a latency under 10 ms): not a health signal
        f = _factor(base, cur["value"], floor)
        if kind == "availability":
            lost = (base - cur["value"]) / max(abs(base), floor)
            status = "degraded" if lost >= AVAILABILITY_LOSS else "healthy"
            ratio = cur["value"] / max(abs(base), floor)
        elif kind == "other":
            status = "healthy"  # volumes such as request counts move with traffic; they say nothing about how well a service is doing
            ratio = max(abs(cur["value"]), floor) / max(abs(base), floor)
        else:
            up = cur["value"] >= base
            status = "healthy" if not up and kind == "latency" else ("degraded" if f >= DEGRADED else "slower" if f >= SLOWER else "healthy")
            ratio = max(abs(cur["value"]), floor) / max(abs(base), floor)
        first = next((p for p in pts[k:] if kind != "other" and (_factor(base, p["value"], floor) >= SLOWER if kind != "availability" else (base - p["value"]) / max(abs(base), floor) >= AVAILABILITY_LOSS)), None)
        by_service.setdefault(service, []).append({
            "metric": metric, "kind": kind, "status": status, "value": cur["value"], "baseline": base, "baseline_min": min(p["value"] for p in base_pts), "baseline_max": max(p["value"] for p in base_pts),
            "ratio": round(ratio, 3), "factor": round(f, 3), "first_changed_at": first["ts"] if first and status != "healthy" else None, "at": cur["ts"],
            "evidence_ids": [cur["id"]] + ([first["id"]] if first and first["id"] != cur["id"] else []) + [p["id"] for p in base_pts[:2]],
        })
    services = []
    for service, items in by_service.items():
        worst = sorted(items, key=lambda i: (SEVERITY[i["status"]], 0 if i["kind"] == "latency" else 1, -i["factor"]))[0]
        services.append({"service": service, **{k: worst[k] for k in ("status", "metric", "value", "baseline", "baseline_min", "baseline_max", "ratio", "first_changed_at", "at", "evidence_ids")},
                         "kind": worst["kind"], "metrics_changed": sum(1 for i in items if i["status"] != "healthy")})
    seen = {s["service"] for s in services}
    for r in repo.list_services(incident_id):  # services with logs but no metric pairs have no health to compute
        name = r.get("service") if isinstance(r, dict) else None
        if name and name not in seen and name != "unknown":
            services.append({"service": name, "status": "no_data", "metric": None, "value": None, "baseline": None, "baseline_min": None, "baseline_max": None, "ratio": None, "first_changed_at": None, "at": None, "evidence_ids": [], "kind": "other", "metrics_changed": 0})
    services.sort(key=lambda s: (SEVERITY[s["status"]], s["first_changed_at"] or "9", -(s["ratio"] or 0) if s["kind"] != "availability" else 0, s["service"]))
    changed = [s for s in services if s["first_changed_at"]]
    earliest = min((s["first_changed_at"] for s in changed), default=None)
    group = [s["service"] for s in changed if s["first_changed_at"] == earliest]
    first = group[0] if len(group) == 1 else None  # a tie is not "first": the readings are only a few minutes apart
    counts = {k: sum(1 for s in services if s["status"] == k) for k in SEVERITY}
    return {"incident_id": incident_id, "at": at, "first_to_change": first, "first_changed_at": earliest, "changed_together": len(group) if len(group) > 1 else 0, "counts": counts, "services": services}
