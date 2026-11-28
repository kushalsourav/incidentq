"""Investigator versions (files in backend/agent_config/), the persisted active version, history and the promotion guard."""
from __future__ import annotations
import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from ..investigator.config import CONFIG_DIR, AgentConfig, load_config
from ..store import connect

VERSION_RE = re.compile(r"^investigator\.(v[0-9]+[a-z0-9_-]*)\.json$")
ACTIVE_KEY = "active_agent_version"
USER = "local-user"


class VersionError(Exception):
    def __init__(self, code: str, message: str, reasons: list[str] | None = None):
        super().__init__(message)
        self.code = code
        self.reasons = reasons or []


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sort_key(version: str):
    m = re.match(r"v(\d+)(.*)", version)
    return (int(m.group(1)), m.group(2)) if m else (10**9, version)


def config_dir() -> Path:
    return Path(os.environ.get("INCIDENTIQ_AGENT_CONFIG_DIR", str(CONFIG_DIR)))


def discover() -> list[dict]:
    out = []
    for path in sorted(config_dir().glob("investigator.*.json")):
        m = VERSION_RE.match(path.name)
        if not m:
            continue
        version = m.group(1)
        try:
            cfg = load_config(version, config_dir())
            out.append({"version": version, "valid": True, "config_hash": cfg.config_hash, "prompt_hash": cfg.prompt_hash, "limits": cfg.limits.as_dict(),
                        "tools": list(cfg.tools), "temperature": cfg.temperature, "files": [path.name, json.loads(path.read_text())["system_prompt_file"]], "error": None})
        except Exception as exc:  # noqa: BLE001 - a broken file is reported, not fatal
            out.append({"version": version, "valid": False, "config_hash": None, "prompt_hash": None, "limits": None, "tools": None, "temperature": None,
                        "files": [path.name], "error": f"{type(exc).__name__}: {str(exc)[:200]}"})
    return sorted(out, key=lambda v: _sort_key(v["version"]))


def get_version(version: str) -> dict | None:
    return next((v for v in discover() if v["version"] == version), None)


def active_version() -> str:
    with connect() as conn:
        row = conn.execute("SELECT value FROM app_settings WHERE key=?", (ACTIVE_KEY,)).fetchone()
    return row["value"] if row else os.environ.get("INCIDENTIQ_AGENT_CONFIG_VERSION", "v1")


def active_config() -> AgentConfig:
    return load_config(active_version(), config_dir())


def config_for(version: str) -> AgentConfig:
    v = get_version(version)
    if v is None:
        raise VersionError("not_found", f"Agent version {version} does not exist")
    if not v["valid"]:
        raise VersionError("invalid", f"Agent version {version} cannot be loaded: {v['error']}")
    return load_config(version, config_dir())


def _record(conn, version: str, kind: str, actor: str, data: dict) -> None:
    conn.execute("INSERT INTO agent_version_events (at, version, kind, actor, data_json) VALUES (?,?,?,?,?)", (_now(), version, kind, actor, json.dumps(data, sort_keys=True)))


def history(limit: int = 200) -> list[dict]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM agent_version_events ORDER BY id DESC LIMIT ?", (min(limit, 500),)).fetchall()
    return [{"id": r["id"], "at": r["at"], "version": r["version"], "kind": r["kind"], "actor": r["actor"], "data": json.loads(r["data_json"])} for r in rows]


def _set_active(conn, version: str) -> None:
    conn.execute("INSERT INTO app_settings (key, value, updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                 (ACTIVE_KEY, version, _now()))


STUB_MODEL_IDS = frozenset({"protocol-stub"})


def check_promotion(active: str, candidate: str, baseline: dict | None, cand_bm: dict | None, comparison: dict | None, reason: str | None) -> list[str]:
    """Pure guard. Returns reasons the promotion is blocked (empty list means allowed).

    Evidence must be two completed benchmarks of the active and candidate versions, run with the same real model on
    the same cases, scored by the same evaluator and scoring config, with no regressed and no incomparable case.
    """
    if candidate == active:
        return ["already_active"]
    reasons = []
    if baseline is None:
        reasons.append("baseline_missing")
    if cand_bm is None:
        reasons.append("candidate_missing")
    if reasons:
        return reasons
    if baseline["status"] != "completed" or cand_bm["status"] != "completed":  # type: ignore[index]
        reasons.append("not_completed")
    if baseline["agent_version"] != active:  # type: ignore[index]
        reasons.append("baseline_version_mismatch")
    if cand_bm["agent_version"] != candidate:  # type: ignore[index]
        reasons.append("candidate_version_mismatch")
    models = {baseline.get("model_id"), cand_bm.get("model_id")}  # type: ignore[union-attr]
    if models & STUB_MODEL_IDS:
        reasons.append("stub_benchmark")  # a test double ignores the prompt: no evidence about the version
    if len(models) > 1:
        reasons.append("model_mismatch")
    if any(isinstance(m, str) and m.lower().startswith("openrouter/") for m in models):
        reasons.append("router_model")  # a router picks a different model per request: not a fixed-model comparison
    served = set(baseline.get("served_models") or []) | set(cand_bm.get("served_models") or [])  # type: ignore[union-attr]
    if len(served) > 1:
        reasons.append("served_model_mismatch")
    snaps = [tuple(b.get("model_endpoints") or []) for b in (baseline, cand_bm)]  # type: ignore[union-attr]
    if all(snaps) and snaps[0] != snaps[1]:
        reasons.append("model_snapshot_mismatch")  # the catalog listed a different dated snapshot for one of the runs
    cases_a = {c["incident_id"] for c in baseline.get("cases", [])}  # type: ignore[union-attr]
    cases_b = {c["incident_id"] for c in cand_bm.get("cases", [])}  # type: ignore[union-attr]
    if cases_a != cases_b:
        reasons.append("case_set_mismatch")
    if comparison is not None and not comparison.get("consistent_scoring", True):
        reasons.append("scoring_mismatch")
    if comparison is not None and not reasons:
        if comparison["summary"]["regressed"]:
            reasons.append(f"regressions:{comparison['summary']['regressed']}")
        if comparison["summary"].get("incomparable"):
            reasons.append(f"incomparable:{comparison['summary']['incomparable']}")
        if not reasons and not comparison["summary"]["improved"] and not (reason or "").strip():
            reasons.append("no_improvement_needs_reason")
    elif comparison is None and not reasons:
        reasons.append("comparison_missing")
    return reasons


def activate(candidate: str, baseline_bm: dict | None, cand_bm: dict | None, comparison: dict | None, reason: str | None, force: bool = False, actor: str = USER) -> dict:
    target = get_version(candidate)
    if target is None:
        raise VersionError("not_found", f"Agent version {candidate} does not exist")
    if not target["valid"]:
        raise VersionError("invalid", f"Agent version {candidate} cannot be loaded: {target['error']}")
    current = active_version()
    reasons = check_promotion(current, candidate, baseline_bm, cand_bm, comparison, reason)
    data = {"from": current, "to": candidate, "baseline_benchmark_id": baseline_bm["id"] if baseline_bm else None,
            "candidate_benchmark_id": cand_bm["id"] if cand_bm else None, "reason": (reason or "").strip()[:1000],
            "comparison_summary": comparison["summary"] if comparison else None, "config_hash": target["config_hash"]}
    if reasons == ["already_active"]:
        raise VersionError("conflict", f"{candidate} is already active", reasons)
    with connect() as conn:
        if reasons and not force:
            _record(conn, candidate, "promotion_blocked", actor, {**data, "reasons": reasons})
            blocked = True
        elif reasons and force:
            if not data["reason"]:
                raise VersionError("invalid", "A forced activation needs a reason")
            _set_active(conn, candidate)
            _record(conn, candidate, "forced", actor, {**data, "overridden": reasons})
            blocked = False
        else:
            # No improvement but a stated reason: allowed by R4.1, recorded under its own kind so it is never
            # mistaken for an evidence-backed promotion.
            justified = bool(comparison and not comparison["summary"]["improved"])
            _set_active(conn, candidate)
            _record(conn, candidate, "activated_without_improvement" if justified else "activated", actor, data)
            blocked = False
    if blocked:
        raise VersionError("conflict", "Promotion blocked: " + ", ".join(reasons), reasons)
    return {"active_version": candidate, "forced": bool(reasons), "without_improvement": bool(not reasons and comparison and not comparison["summary"]["improved"])}


def rollback(reason: str | None = None, actor: str = USER) -> dict:
    current = active_version()
    # The version that was active before the current one was activated. Rollback events are not followed, so a
    # rollback can never "undo" a previous rollback.
    previous = next((e["data"]["from"] for e in history(500) if e["kind"] in ("activated", "activated_without_improvement", "forced") and e["version"] == current and e["data"].get("from")), None)
    if not previous or previous == current:
        raise VersionError("conflict", "There is no earlier active version to roll back to")
    if get_version(previous) is None or not get_version(previous)["valid"]:  # type: ignore[index]
        raise VersionError("conflict", f"Previous version {previous} is no longer loadable")
    with connect() as conn:
        _set_active(conn, previous)
        _record(conn, previous, "rolled_back", actor, {"from": current, "to": previous, "reason": (reason or "").strip()[:1000]})
        rows = conn.execute("SELECT id FROM improvement_proposals WHERE applied_version=? AND status='applied'", (current,)).fetchall()
        for r in rows:
            conn.execute("UPDATE improvement_proposals SET status='rolled_back', updated_at=? WHERE id=?", (_now(), r["id"]))
            conn.execute("INSERT INTO proposal_events (proposal_id, at, kind, actor, data_json) VALUES (?,?,?,?,?)",
                         (r["id"], _now(), "rolled_back", actor, json.dumps({"version": current, "reason": "version rolled back"})))
    return {"active_version": previous, "rolled_back_from": current, "proposals_rolled_back": [r["id"] for r in rows]}
