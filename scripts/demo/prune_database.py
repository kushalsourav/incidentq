#!/usr/bin/env python3
"""Remove every incident that is not one of the ten in backend/app/catalog.py (or a live copy of one of them) from a database in place, with its runs, evaluations,
evidence, detections, benchmarks that include it, and the orchestrator records and replays that point at it. The runs of the ten stay.
It uses the same rule as `build_snapshot.py --catalog-only`, so the seeded database and the judge snapshot keep the same incidents.
There is no backup: run it without --apply first to see what would go. Stop the backend (or make sure nothing is running) before --apply.
"""
from __future__ import annotations
import argparse
import importlib.util
import sqlite3
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]


def load_snapshot_module():
    spec = importlib.util.spec_from_file_location("build_snapshot", HERE / "build_snapshot.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules["build_snapshot"] = mod
    spec.loader.exec_module(mod)
    return mod


def count(conn: sqlite3.Connection, table: str) -> int:
    return conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--db", type=Path, default=REPO / "backend" / "data" / "incidentiq.sqlite")
    ap.add_argument("--apply", action="store_true", help="delete (without it, only report)")
    args = ap.parse_args()
    snap = load_snapshot_module()
    snap.CATALOG_IDS = snap.catalog_ids()
    conn = sqlite3.connect(args.db, timeout=30)
    conn.execute("PRAGMA foreign_keys = ON")
    excluded, benchmarks = snap.plan_exclusions(conn, include_heldout=True)
    keep = [r[0] for r in conn.execute("SELECT id FROM incidents") if r[0] not in excluded]
    reasons: dict[str, int] = {}
    for reason in excluded.values():
        reasons[reason] = reasons.get(reason, 0) + 1
    tables = ["incidents", "evidence", "investigation_runs", "evaluations", "benchmark_runs", "benchmark_cases", "orchestrator_runs", "live_replays"]
    before = {t: count(conn, t) for t in tables}
    print(f"keeps {len(keep)} incidents, removes {len(excluded)} ({reasons}), and {len(benchmarks)} benchmark runs that include a removed incident")
    missing = sorted(snap.CATALOG_IDS - set(keep))
    if missing:
        print(f"catalog incidents not in this database: {missing}")
    if not args.apply:
        print("dry run: nothing deleted. Rows now:", before)
        return 0
    ids = sorted(excluded)
    marks = ",".join("?" * len(ids)) or "''"
    bmarks = ",".join("?" * len(benchmarks)) or "''"
    conn.execute("BEGIN IMMEDIATE")
    run_ids = [r[0] for r in conn.execute(f"SELECT id FROM investigation_runs WHERE incident_id IN ({marks})", ids)]
    orch_ids = [r[0] for r in conn.execute(f"SELECT id FROM orchestrator_runs WHERE incident_id IN ({marks})", ids)]
    conn.execute(f"DELETE FROM benchmark_cases WHERE benchmark_id IN ({bmarks}) OR incident_id IN ({marks})", [*benchmarks, *ids])
    conn.execute(f"DELETE FROM benchmark_runs WHERE id IN ({bmarks})", list(benchmarks))
    conn.execute(f"DELETE FROM improvement_proposals WHERE incident_id IN ({marks})", ids)
    if orch_ids:
        omarks = ",".join("?" * len(orch_ids))
        conn.execute(f"DELETE FROM orchestrator_events WHERE run_id IN ({omarks})", orch_ids)
        conn.execute(f"DELETE FROM orchestrator_runs WHERE id IN ({omarks})", orch_ids)
    conn.execute(f"DELETE FROM live_replays WHERE incident_id IN ({marks}) OR source_incident_id IN ({marks})", [*ids, *ids])
    conn.execute(f"DELETE FROM notifications WHERE incident_id IN ({marks})", ids)
    conn.execute(f"UPDATE incidents SET merged_into = NULL WHERE merged_into IN ({marks})", ids)
    conn.execute(f"DELETE FROM incidents WHERE id IN ({marks})", ids)  # evidence, detections, events, runs, steps, citations, evaluations and search records follow by cascade
    problems = conn.execute("PRAGMA foreign_key_check").fetchall()
    if problems:
        conn.execute("ROLLBACK")
        print(f"rolled back: {len(problems)} foreign key problems, for example {problems[:3]}")
        return 1
    orphan_runs = conn.execute("SELECT COUNT(*) FROM investigation_runs WHERE incident_id NOT IN (SELECT id FROM incidents)").fetchone()[0]
    if orphan_runs:
        conn.execute("ROLLBACK")
        print(f"rolled back: {orphan_runs} runs would be left without an incident")
        return 1
    conn.execute("COMMIT")
    after = {t: count(conn, t) for t in tables}
    conn.execute("VACUUM")
    conn.close()
    print("removed. rows before:", before)
    print("rows after:", after, f"({len(run_ids)} runs of removed incidents deleted)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
