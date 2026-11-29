"""Public-demo mode end to end WITHOUT model credentials, against a temporary COPY of the real database (task 7, Requirements 14.1, 14.4, 14.6).
The source database is opened read-only (`mode=ro&immutable=1`) and copied with the SQLite backup API; the app runs against the copy only.
Environment set here: INCIDENTIQ_PUBLIC_DEMO=on, INCIDENTIQ_SCHEDULER=off, INCIDENTIQ_ENV_FILE=<nonexistent>, every model variable removed.
No network connection is allowed: any socket connect raises and is counted. Prints a JSON report; exit code 1 on any failed check.
Run from `backend/`:  .venv/bin/python ../scripts/verify/public_demo_no_credentials.py [path-to-sqlite] [run_id]
"""
from __future__ import annotations
import hashlib
import json
import os
import socket
import sqlite3
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SOURCE = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "backend" / "data" / "incidentiq.sqlite")
RUN_ID = sys.argv[2] if len(sys.argv) > 2 else "run_27fd846385af4477"
sys.path.insert(0, str(ROOT / "backend"))


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sidecars(path: Path) -> list[str]:
    return sorted(p.name for p in path.parent.glob(path.name + "-*") if p.name.endswith(("-wal", "-shm")))


def main() -> int:
    before, before_sidecars = sha256(SOURCE), sidecars(SOURCE)
    tmp = Path(tempfile.mkdtemp(prefix="iq_demo_")) / "copy.sqlite"
    src = sqlite3.connect(f"file:{SOURCE}?mode=ro&immutable=1", uri=True)
    dst = sqlite3.connect(tmp)
    src.backup(dst)
    dst.close()
    src.close()
    for name in [k for k in os.environ if k.startswith("INCIDENTIQ_MODEL") or k in ("OPENROUTER_API_KEY", "OPENAI_API_KEY")]:
        os.environ.pop(name, None)
    os.environ.pop("INCIDENTIQ_BENCHMARK_DIR", None)
    os.environ.pop("INCIDENTIQ_READ_ONLY", None)
    os.environ.update(INCIDENTIQ_DB_PATH=str(tmp), INCIDENTIQ_ENV_FILE="/nonexistent-incidentiq.env", INCIDENTIQ_PUBLIC_DEMO="on", INCIDENTIQ_SCHEDULER="off")
    attempts: list[str] = []

    def no_network(self, address, *a, **k):  # noqa: ANN001
        attempts.append(repr(address))
        raise OSError("network disabled for this check")
    socket.socket.connect = no_network  # type: ignore[assignment]
    from fastapi.testclient import TestClient
    from app.main import app
    report: dict = {"source": str(SOURCE), "run_id": RUN_ID, "model_variables_present": sorted(k for k in os.environ if "MODEL" in k and k.startswith("INCIDENTIQ")), "checks": {}, "failed": []}

    def check(name: str, ok: bool, detail=None) -> None:
        report["checks"][name] = {"ok": bool(ok), **({"detail": detail} if detail is not None else {})}
        if not ok:
            report["failed"].append(name)

    with TestClient(app) as c:
        h = c.get("/health").json()
        check("health_read_only_true", h.get("read_only") is True, {k: h.get(k) for k in ("read_only", "ai_investigator_available", "ai_investigator_reason")})
        check("health_ai_investigator_available_false", h.get("ai_investigator_available") is False)

        def get(path: str, expect: int = 200):
            r = c.get(path)
            check(f"GET {path}", r.status_code == expect, r.status_code)
            return r.json() if r.headers.get("content-type", "").startswith("application/json") else r.text

        incidents = get("/api/incidents")["items"]
        report["incidents"] = [i["id"] for i in incidents]
        run = get(f"/api/investigations/{RUN_ID}")
        report["run"] = {k: run.get(k) for k in ("id", "incident_id", "status", "agent_config_version", "provider", "model_id", "served_models", "cost_total")}
        check("stored_run_is_real_model", run.get("provider") == "openrouter" and run.get("model_id") not in (None, "protocol-stub"), report["run"])
        steps = get(f"/api/investigations/{RUN_ID}/steps")["items"]
        report["run"]["steps"] = len(steps)
        evals = get(f"/api/investigations/{RUN_ID}/evaluations")["items"]
        report["run"]["evaluations"] = [e["id"] for e in evals]
        check("stored_evaluation_listed", len(evals) >= 1)
        for e in evals[:1]:
            get(f"/api/evaluations/{e['id']}")
        for i in incidents:
            get(f"/api/incidents/{i['id']}/evidence")
            get(f"/api/incidents/{i['id']}/graph")
            get(f"/api/incidents/{i['id']}/timeline")
            get(f"/api/incidents/{i['id']}/investigations")
        benchmarks = get("/api/benchmarks")["items"]
        report["benchmarks"] = [{"id": b["id"], "agent_version": b["agent_version"], "status": b["status"], "model_id": b["model_id"]} for b in benchmarks]
        for b in benchmarks:
            get(f"/api/benchmarks/{b['id']}")
        done = [b for b in benchmarks if b["status"] == "completed"]
        if len(done) >= 2:
            get(f"/api/benchmarks/compare?baseline={done[-1]['id']}&candidate={done[0]['id']}")
        proposals = get("/api/proposals")["items"]
        report["proposals"] = [p["id"] for p in proposals]
        for p in proposals:
            get(f"/api/proposals/{p['id']}")
            get(f"/api/proposals/{p['id']}/kiro-task")
        versions = get("/api/agent-versions")
        check("active_version_is_v1", versions.get("active_version") == "v1", versions.get("active_version"))
        get("/api/regressions")
        refused = {f"{m} {p}": c.request(m, p, json={}).status_code for m, p in (("POST", "/api/benchmarks"), ("POST", f"/api/incidents/{incidents[0]['id']}/investigations"), ("POST", "/api/agent-versions/v2/activate"))}
        check("writes_refused_403", set(refused.values()) == {403}, refused)
    check("no_network_connection_attempted", attempts == [], attempts)
    after, after_sidecars = sha256(SOURCE), sidecars(SOURCE)
    check("source_database_unchanged", before == after and before_sidecars == after_sidecars, {"sha256_before": before, "sha256_after": after, "sidecars_before": before_sidecars, "sidecars_after": after_sidecars})
    print(json.dumps(report, indent=2, default=str))
    return 1 if report["failed"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
