"""Benchmark reruns: a fresh investigation with a given agent version on every labeled case, then evaluation.

Evaluator-side module: it lists labeled incidents but passes no label to the investigator.
"""
from __future__ import annotations
import sqlite3
import uuid
from datetime import datetime, timezone
from .. import runs_store as rs
from ..evaluation import service as evaluation_service
from ..investigator.provider import ModelProvider
from ..investigator.runner import execute_run
from ..store import connect
from . import compare as cmp
from . import versions
from .proposals import labeled_incidents


class BenchmarkError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


SUITES = ("controlled", "petshop")
SPLITS = ("dev", "heldout")


def create(agent_version: str, provider: ModelProvider, suite: str = "controlled", split: str | None = None, max_cases: int | None = None) -> dict:
    if suite not in SUITES:
        raise BenchmarkError("invalid", f"suite must be one of {', '.join(SUITES)}")
    if split is not None and split not in SPLITS:
        raise BenchmarkError("invalid", f"split must be one of {', '.join(SPLITS)}")
    cfg = versions.config_for(agent_version)
    cases = labeled_incidents(suite, split)
    if max_cases is not None:
        cases = cases[:max_cases]
    if not cases:
        raise BenchmarkError("invalid", f"No labeled cases are loaded for suite {suite}" + (f", split {split}" if split else "") + ". Import the dataset first.")
    bid = f"bench_{uuid.uuid4().hex[:16]}"
    try:
        with connect() as conn:
            conn.execute("INSERT INTO benchmark_runs (id, created_at, agent_version, agent_config_hash, status, provider, model_id, suite, split) VALUES (?,?,?,?,?,?,?,?,?)",
                         (bid, _now(), agent_version, cfg.config_hash, "running", provider.name, provider.model_id, suite, split))
    except sqlite3.IntegrityError as exc:
        # Benchmarks run one at a time: concurrent ones would collide on the one-active-run-per-incident rule
        # and produce skipped, incomparable cases.
        raise BenchmarkError("conflict", "Another benchmark is still running; wait for it to finish") from exc
    with connect() as conn:
        for incident in cases:
            conn.execute("INSERT INTO benchmark_cases (benchmark_id, incident_id, status) VALUES (?,?,?)", (bid, incident, "pending"))
    return get(bid)  # type: ignore[return-value]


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
    return {**dict(r), "cases": cases}


def list_benchmarks() -> list[dict]:
    with connect() as conn:
        ids = [r["id"] for r in conn.execute("SELECT id FROM benchmark_runs ORDER BY created_at DESC, id")]
    return [get(i) for i in ids]  # type: ignore[misc]


def view(bid: str) -> dict:
    bm = get(bid)
    if not bm:
        raise BenchmarkError("not_found", f"Benchmark {bid} not found")
    cases = [cmp.case_view(c, evaluation_service.get_evaluation(c["evaluation_id"]) if c["evaluation_id"] else None) for c in bm["cases"]]
    return {**bm, "cases": cases}


def comparison(baseline_id: str, candidate_id: str) -> dict:
    a, b = view(baseline_id), view(candidate_id)
    if a["status"] != "completed" or b["status"] != "completed":
        raise BenchmarkError("conflict", "Both benchmarks must be completed before they can be compared")
    return cmp.compare(a, b)


def regressions(limit: int = 50) -> dict:
    with connect() as conn:
        rows = conn.execute(
            "SELECT e.id, e.run_id, e.created_at, e.failures_json, e.verification_status, e.overall_score, r.incident_id, r.agent_config_version, r.model_id "
            "FROM evaluations e JOIN investigation_runs r ON r.id = e.run_id ORDER BY e.created_at DESC LIMIT ?", (min(limit * 4, 400),)).fetchall()
    import json
    failures = []
    for row in rows:
        codes = sorted({f["code"] for f in json.loads(row["failures_json"])} & cmp.CRITICAL)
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
