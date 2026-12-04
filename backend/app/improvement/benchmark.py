"""Benchmark reruns: a fresh investigation with a given agent version on every labeled case, then evaluation.

Evaluator-side module: it lists labeled incidents but passes no label to the investigator.
"""
from __future__ import annotations
import copy
import json
import os
import re
import sqlite3
import uuid
from datetime import datetime, timezone
from .. import runs_store as rs
from ..evaluation import service as evaluation_service
from ..investigator import model_policy as mp
from ..investigator.failover import pinned
from ..investigator.provider import ModelProvider
from ..investigator.runner import execute_run
from ..store import connect
from . import compare as cmp
from . import versions
from .proposals import effective_split, labeled_incidents


class BenchmarkError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


SUITES = ("controlled", "petshop", "confirmed", "catalog")
SPLITS = ("dev", "heldout")


def create(agent_version: str, provider: ModelProvider, suite: str = "controlled", split: str | None = None, max_cases: int | None = None) -> dict:
    provider = pinned(provider)  # a benchmark is measured on the one pinned model, never on a failover provider
    if suite not in SUITES:
        raise BenchmarkError("invalid", f"suite must be one of {', '.join(SUITES)}")
    if split is not None and split not in SPLITS:
        raise BenchmarkError("invalid", f"split must be one of {', '.join(SPLITS)}")
    cfg = versions.config_for(agent_version)
    split = effective_split(suite, split)  # controlled with no split is the dev split; the stored row names what ran
    cases = labeled_incidents(suite, split)
    if max_cases is not None:
        cases = cases[:max_cases]
    if not cases:
        raise BenchmarkError("invalid", f"No labeled cases are loaded for suite {suite}" + (f", split {split}" if split else "") + ". Import the dataset first.")
    if mp.is_router_id(provider.model_id):
        raise BenchmarkError("invalid", "Router model ids pick a different model per request and cannot be benchmarked; pin one model")
    _check_capacity(provider, len(cases), cfg.limits.max_steps)
    bid = f"bench_{uuid.uuid4().hex[:16]}"
    verification_id, endpoints = _pinned_snapshot(provider)
    try:
        with connect() as conn:
            conn.execute("INSERT INTO benchmark_runs (id, created_at, agent_version, agent_config_hash, status, provider, model_id, suite, split, model_verification_id, model_endpoints_json) "
                         "VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                         (bid, _now(), agent_version, cfg.config_hash, "running", provider.name, provider.model_id, suite, split, verification_id, json.dumps(endpoints)))
    except sqlite3.IntegrityError as exc:
        # Benchmarks run one at a time: concurrent ones would collide on the one-active-run-per-incident rule
        # and produce skipped, incomparable cases.
        raise BenchmarkError("conflict", "Another benchmark is still running; wait for it to finish") from exc
    with connect() as conn:
        for incident in cases:
            conn.execute("INSERT INTO benchmark_cases (benchmark_id, incident_id, status) VALUES (?,?,?)", (bid, incident, "pending"))
    return get(bid)  # type: ignore[return-value]


def _pinned_snapshot(provider: ModelProvider) -> tuple[str | None, list[str]]:
    """The catalog verification used for this provider and the serving endpoint names it listed. Endpoint names carry
    the dated model snapshot (for example `...-20261015:free`), which the response `model` field does not."""
    vid = getattr(provider, "verification_id", None)
    if not vid:
        return None, []
    with connect() as conn:
        row = conn.execute("SELECT details_json FROM model_verifications WHERE id=?", (vid,)).fetchone()
    names = sorted({e.get("name", "") for e in (json.loads(row["details_json"]).get("endpoints") or [])}) if row else []
    return vid, names


def reserve_requests() -> int:
    """Safety margin: OpenRouter's free-model counter lags behind requests just sent (observed 2026-11-28)."""
    try:
        return max(0, min(int(os.environ.get("INCIDENTIQ_FREE_REQUEST_RESERVE", "10")), 500))
    except ValueError:
        return 10


def _check_capacity(provider: ModelProvider, case_count: int, max_steps: int) -> None:
    """Remote free models: refuse to start unless today's remaining free-model requests cover the worst case.
    Fails closed when the counter cannot be read. Local endpoints report no capacity and are not limited."""
    if not mp.is_remote_free(provider):
        return
    needed = mp.estimate_requests(case_count, max_steps)
    cap = provider.capacity() if hasattr(provider, "capacity") else {"available": False, "reason": "provider does not report capacity"}
    if not cap.get("available"):
        raise BenchmarkError("capacity", f"Free-model request capacity could not be checked ({cap.get('reason', 'unknown')}); benchmark not started")
    remaining, reserve = cap["free_model_daily_requests"]["remaining"], reserve_requests()
    if remaining < needed + reserve:
        raise BenchmarkError("capacity", f"Not enough free-model requests left today: {remaining} remaining, up to {needed} needed "
                                         f"({case_count} cases x {max_steps} steps) plus a reserve of {reserve}. Wait for the daily reset (00:00 UTC).")


ABORT_REASONS = ("policy_violation", "rate_limited")


def recover_interrupted() -> int:
    """Benchmarks left running by a previous process are marked failed; their finished cases stay recorded."""
    with connect() as conn:
        cur = conn.execute("UPDATE benchmark_runs SET status='failed', finished_at=?, error='interrupted_by_restart' WHERE status='running'", (_now(),))
        return cur.rowcount


def _set_case(bid: str, incident: str, **fields) -> None:
    cols = ", ".join(f"{k}=?" for k in fields)
    with connect() as conn:
        conn.execute(f"UPDATE benchmark_cases SET {cols} WHERE benchmark_id=? AND incident_id=?", (*fields.values(), bid, incident))


def execute(bid: str, provider: ModelProvider) -> None:
    """Runs cases sequentially. Any per-case problem is recorded on that case; the benchmark still completes."""
    provider = pinned(provider)
    bm = get(bid)
    if not bm or bm["status"] != "running":
        return
    try:
        cfg = versions.config_for(bm["agent_version"])
        for case in bm["cases"]:
            incident = case["incident_id"]
            try:
                run = rs.create_run(incident, agent_config_version=cfg.version, agent_config_hash=cfg.config_hash, provider=provider.name, model_id=provider.model_id,
                                    temperature=cfg.temperature, limits=cfg.limits.as_dict(), prompt_hash=cfg.prompt_hash)
            except rs.ActiveRunExists:
                _set_case(bid, incident, status="skipped", error="an investigation was already active for this incident")
                continue
            _set_case(bid, incident, status="running", run_id=run["id"])
            execute_run(run["id"], provider, cfg)
            try:
                ev = evaluation_service.evaluate_run(run["id"])
                _set_case(bid, incident, status="done", evaluation_id=ev["id"])
            except evaluation_service.EvaluationError as exc:
                _set_case(bid, incident, status="error", error=str(exc)[:300])
            reason = (rs.get_run(run["id"]) or {}).get("failure_reason")
            if reason in ABORT_REASONS:
                # Stop instead of spending more requests: a policy breach must not continue, and a persistent 429
                # would make every remaining case fail for infrastructure reasons.
                for later in bm["cases"]:
                    if later["incident_id"] > incident:
                        _set_case(bid, later["incident_id"], status="skipped", error=f"benchmark aborted after {reason}")
                with connect() as conn:
                    conn.execute("UPDATE benchmark_runs SET status='failed', finished_at=?, error=? WHERE id=?", (_now(), f"aborted: {reason} on {incident}", bid))
                return
        with connect() as conn:
            conn.execute("UPDATE benchmark_runs SET status='completed', finished_at=? WHERE id=?", (_now(), bid))
    except Exception as exc:  # noqa: BLE001 - recorded on the benchmark
        with connect() as conn:
            conn.execute("UPDATE benchmark_runs SET status='failed', finished_at=?, error=? WHERE id=?", (_now(), f"{type(exc).__name__}: {str(exc)[:300]}", bid))


def get(bid: str) -> dict | None:
    with connect() as conn:
        r = conn.execute("SELECT * FROM benchmark_runs WHERE id=?", (bid,)).fetchone()
        if not r:
            return None
        cases = [dict(c) for c in conn.execute("SELECT * FROM benchmark_cases WHERE benchmark_id=? ORDER BY incident_id", (bid,))]
        served = conn.execute("SELECT r.served_models_json FROM benchmark_cases c JOIN investigation_runs r ON r.id = c.run_id WHERE c.benchmark_id=?", (bid,)).fetchall()
    served_models = sorted({m for row in served for m in json.loads(row["served_models_json"] or "[]")})
    out = {**dict(r), "cases": cases, "served_models": served_models}
    out["model_endpoints"] = json.loads(out.pop("model_endpoints_json", None) or "[]")
    return out


_CRITICAL = {"WRONG_ROOT_CAUSE", "UNSUPPORTED_DIAGNOSIS", "INSUFFICIENT_EVIDENCE"}
def _case_kind(case: dict) -> str:
    """The outcome of one benchmark case, by the same rules the screens use (frontend lib/outcome.ts kindOf): right, wrong, ran_out or other."""
    if case.get("status") != "done" or not case.get("evaluation_id"):
        return "ran_out"
    ev = evaluation_service.get_evaluation(case["evaluation_id"], withhold_heldout_outcomes=False)
    if not ev or (ev.get("overall_score") is None and ev.get("verification_status") != "unverified"):
        return "ran_out"  # a labelled case with no score: the run gave no answer
    if ev.get("verification_status") == "unverified":
        return "other"
    codes = {f["code"] for f in ev.get("failures", [])}
    status = {m["id"]: m["status"] for m in ev.get("metrics", [])}
    if "WRONG_ROOT_CAUSE" in codes:
        return "wrong"
    if codes & _CRITICAL:
        return "other"  # caught guessing: not proven
    if status.get("root_cause_accuracy") == "pass" or (status.get("root_cause_accuracy") != "fail" and status.get("insufficient_evidence_handling") == "pass"):
        return "right"
    return "other"
def outcome_counts(bm: dict) -> dict:
    """Counts only: how many cases of a benchmark came out right, wrong, ran out of steps, or something else. Never which case is which, so held-out cases keep their outcomes to themselves."""
    counts = {"right": 0, "wrong": 0, "ran_out": 0, "other": 0, "total": len(bm["cases"])}
    for c in bm["cases"]:
        counts[_case_kind(c)] += 1
    return counts
def list_benchmarks() -> list[dict]:
    with connect() as conn:
        ids = [r["id"] for r in conn.execute("SELECT id FROM benchmark_runs ORDER BY created_at DESC, id")]
    out = [get(i) for i in ids]
    for b in out:
        b["counts"] = outcome_counts(b)  # type: ignore[index]
    return out  # type: ignore[return-value]


def view(bid: str) -> dict:
    bm = get(bid)
    if not bm:
        raise BenchmarkError("not_found", f"Benchmark {bid} not found")
    hide = evaluation_service._hide_heldout()  # a public instance keeps each held-out case's outcome to itself; the counts above stay
    cases = [cmp.case_view(c, evaluation_service.get_evaluation(c["evaluation_id"], withhold_heldout_outcomes=hide) if c["evaluation_id"] else None) for c in bm["cases"]]
    return {**bm, "cases": cases, "counts": outcome_counts(bm)}


_CODE_LIST_REASON = re.compile(r"^(new critical failure\(s\): |critical failure\(s\) fixed: )(.*)$")
HELDOUT_REASON = "Outcome-specific detail withheld for a held-out case."


def _withhold_reasons(reasons: list[str]) -> list[str]:
    """Reasons that name an outcome-specific failure code or the root-cause accuracy status would reveal the expected outcome."""
    out: list[str] = []
    for reason in reasons:
        m = _CODE_LIST_REASON.match(reason)
        if m:
            kept = [c for c in m.group(2).split(", ") if c not in evaluation_service.OUTCOME_SPECIFIC_CODES]
            reason = m.group(1) + ", ".join(kept) if kept else HELDOUT_REASON
        elif reason.startswith("root-cause accuracy"):
            reason = HELDOUT_REASON
        if reason not in out:
            out.append(reason)
    return out


def withhold_heldout_outcomes_in_comparison(result: dict) -> dict:
    """Public copy of a comparison: for held-out cases the outcome-specific statuses, failure codes and reasons are withheld. Counts, outcomes
    (improved/regressed/...) and numeric scores stay. The promotion guard and the phase 1 report never use this copy."""
    result = copy.deepcopy(result)
    for row in result["cases"]:
        if not evaluation_service.is_heldout_incident(row["incident_id"]):
            continue
        for side in (row["baseline"], row["candidate"]):
            if not side:
                continue
            for key in ("root_cause_accuracy", "insufficient_evidence_handling"):
                if side.get(key) is not None:
                    side[key] = evaluation_service.WITHHELD
            side["failures"] = [c for c in side.get("failures", []) if c not in evaluation_service.OUTCOME_SPECIFIC_CODES]
        row["reasons"] = _withhold_reasons(row["reasons"])
    return result


def comparison(baseline_id: str, candidate_id: str, *, withhold_heldout_outcomes: bool = True) -> dict:
    """`withhold_heldout_outcomes=False` is for internal callers (the promotion guard and the phase 1 report) that must classify from stored values.
    Everything served through MCP or the read API uses the default."""
    a, b = view(baseline_id), view(candidate_id)
    if a["status"] != "completed" or b["status"] != "completed":
        raise BenchmarkError("conflict", "Both benchmarks must be completed before they can be compared")
    result = cmp.compare(a, b)
    return withhold_heldout_outcomes_in_comparison(result) if withhold_heldout_outcomes else result


def regressions(limit: int = 50) -> dict:
    with connect() as conn:
        rows = conn.execute(
            "SELECT e.id, e.run_id, e.created_at, e.failures_json, e.verification_status, e.overall_score, r.incident_id, r.agent_config_version, r.model_id "
            "FROM evaluations e JOIN investigation_runs r ON r.id = e.run_id ORDER BY e.created_at DESC LIMIT ?", (min(limit * 4, 400),)).fetchall()
    import json
    failures = []
    for row in rows:
        codes = sorted({f["code"] for f in json.loads(row["failures_json"])} & cmp.CRITICAL)
        if codes and evaluation_service.is_heldout_incident(row["incident_id"], row["verification_status"] == "verified"):
            codes = [c for c in codes if c not in evaluation_service.OUTCOME_SPECIFIC_CODES]  # these codes exist for one expected outcome only
        if codes:
            failures.append({"evaluation_id": row["id"], "run_id": row["run_id"], "incident_id": row["incident_id"], "agent_version": row["agent_config_version"],
                             "model_id": row["model_id"], "created_at": row["created_at"], "critical_failures": codes, "verification_status": row["verification_status"],
                             "overall_score": row["overall_score"]})
    completed = [b for b in list_benchmarks() if b["status"] == "completed"]
    latest = None
    if len(completed) >= 2:
        c = comparison(completed[1]["id"], completed[0]["id"])
        latest = {"baseline": c["baseline"], "candidate": c["candidate"], "regressed": [r for r in c["cases"] if r["outcome"] == "regressed"], "summary": c["summary"]}
    return {"evaluation_failures": failures[:limit], "latest_benchmark_regressions": latest}
