"""Serve every stored evaluation through the sanitizing read paths and scan the output for outcome-implying phrases (task 6.9).

The real database is opened READ-ONLY (`mode=ro&immutable=1`) and copied into a temporary file with the SQLite backup API; the app then runs against
the copy. Nothing is written to the source file. The script prints the source SHA-256 before and after and any -wal/-shm sidecars.

Run from `backend/`:  .venv/bin/python ../scripts/verify/sanitized_reads_readonly.py [path-to-sqlite]
Environment is set here: public-demo mode on (GET only, scheduler off), env file nonexistent, no model access.
"""
from __future__ import annotations
import hashlib
import json
import os
import sqlite3
import sys
import tempfile
from pathlib import Path

SOURCE = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parents[2] / "backend" / "data" / "incidentiq.sqlite")
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sidecars(path: Path) -> list[str]:
    return [p.name for p in path.parent.glob(path.name + "-*") if p.suffix in ("-wal", "-shm") or p.name.endswith(("-wal", "-shm"))]


def main() -> int:
    before = sha256(SOURCE)
    tmp = Path(tempfile.mkdtemp(prefix="iq_verify_")) / "copy.sqlite"
    src = sqlite3.connect(f"file:{SOURCE}?mode=ro&immutable=1", uri=True)
    src.row_factory = sqlite3.Row
    stored = {r["id"]: dict(r) for r in src.execute("SELECT e.*, r.incident_id FROM evaluations e JOIN investigation_runs r ON r.id=e.run_id ORDER BY e.created_at")}
    dst = sqlite3.connect(tmp)
    src.backup(dst)
    dst.close()
    src.close()
    os.environ.update(INCIDENTIQ_DB_PATH=str(tmp), INCIDENTIQ_ENV_FILE="/nonexistent", INCIDENTIQ_PUBLIC_DEMO="on")
    for name in ("INCIDENTIQ_MODEL_PROVIDER", "INCIDENTIQ_MODEL_API_KEY", "INCIDENTIQ_BENCHMARK_DIR"):
        os.environ.pop(name, None)
    from fastapi.testclient import TestClient
    from app.main import app
    from tests.leak_phrases import find_leaks
    from mcp_server import server as mcp_server

    report: dict = {"source": str(SOURCE), "evaluations": len(stored), "per_evaluation": {}, "problems": []}
    with TestClient(app) as client:
        assert client.get("/health").json().get("read_only") is True, "public-demo mode must be on"
        runs = {e["run_id"] for e in stored.values()}
        listed: dict[str, dict] = {}
        for run_id in runs:
            for e in client.get(f"/api/investigations/{run_id}/evaluations").json()["items"]:
                listed[e["id"]] = e
        benchmarks = [b["id"] for b in client.get("/api/benchmarks").json()["items"]] if client.get("/api/benchmarks").status_code == 200 else []
        for eid, row in stored.items():
            served = {"api_list": listed[eid], "mcp_get_evaluation": json.loads(mcp_server.get_evaluation(eid))}
            gt = client.get(f"/api/evaluations/{eid}").json()
            hits: dict[str, list[str]] = {}
            for path, ev in served.items():
                hits[path] = find_leaks({k: ev[k] for k in ("metrics", "failures", "score")})
                # evaluation stays useful: codes, cap flag, score and hashes equal the stored row
                codes_ok = [f["code"] for f in ev["failures"]] == [f["code"] for f in json.loads(row["failures_json"])]
                same = (ev["overall_score"] == row["overall_score"] and ev["score_cap_applied"] == bool(row["score_cap_applied"]) and codes_ok
                        and all(ev[c] == row[c] for c in ("run_content_hash", "scoring_config_hash", "label_hash", "evaluator_version")))
                if not same:
                    report["problems"].append(f"{eid}: {path} does not keep codes/score/cap/hashes")
            report["per_evaluation"][eid] = {"incident": row["incident_id"], "score": row["overall_score"], "cap": bool(row["score_cap_applied"]),
                                             "codes": [f["code"] for f in json.loads(row["failures_json"])],
                                             "hits": {k: len(v) for k, v in hits.items()},
                                             "hit_detail": {k: v for k, v in hits.items() if v},
                                             "owner_path_get_evaluation_has_ground_truth": "ground_truth" in gt}
        aggregate = {"mcp_list_regression_failures": json.loads(mcp_server.list_regression_failures()), "api_regressions": client.get("/api/regressions").json(),
                     "mcp_list_proposals": json.loads(mcp_server.list_proposals()), "api_proposals": client.get("/api/proposals").json(),
                     "mcp_compare_benchmarks_list": json.loads(mcp_server.compare_benchmarks())}
        for incident in sorted({r["incident_id"] for r in stored.values()}):
            aggregate[f"mcp_get_incident:{incident}"] = json.loads(mcp_server.get_incident_tool(incident))["runs"]
        completed = [b for b in json.loads(mcp_server.compare_benchmarks()) if b["status"] == "completed"]
        for a in completed:
            for b in completed:
                if a["id"] != b["id"]:
                    aggregate[f"compare:{a['id']}->{b['id']}"] = json.loads(mcp_server.compare_benchmarks(a["id"], b["id"]))
                    api = client.get(f"/api/benchmarks/compare?baseline={a['id']}&candidate={b['id']}")
                    aggregate[f"api_compare:{a['id']}->{b['id']}"] = api.json()
        report["aggregate_hits"] = {k: find_leaks(v) for k, v in aggregate.items()}
        report["aggregate_paths"] = len(aggregate)
        report["benchmarks_completed"] = len(completed)
        report["proposals_in_db"] = len(aggregate["mcp_list_proposals"])
    total = sum(sum(v["hits"].values()) for v in report["per_evaluation"].values()) + sum(len(v) for v in report["aggregate_hits"].values())
    after = sha256(SOURCE)
    report.update(total_hits=total, source_sha256_before=before, source_sha256_after=after, source_unchanged=before == after, sidecars=sidecars(SOURCE))
    print(json.dumps(report, indent=1, default=str))
    return 0 if total == 0 and before == after and not report["problems"] and not report["sidecars"] else 1


if __name__ == "__main__":
    sys.exit(main())
