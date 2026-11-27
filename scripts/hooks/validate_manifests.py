#!/usr/bin/env python3
"""Validate every benchmark manifest (schema, outcome, line references). Exit 1 and list problems on failure."""
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[2] / "backend"
sys.path.insert(0, str(BACKEND))

from app.benchmark_dir import benchmark_dir  # noqa: E402
from app.evaluation.labels import ManifestError, parse_manifest  # noqa: E402


def main() -> int:
    manifests = sorted(benchmark_dir().glob("*_manifest.json"))
    problems, ids = [], {}
    for m in manifests:
        try:
            label = parse_manifest(m)
            if label.incident_id in ids:
                problems.append(f"{m.name}: incident_id {label.incident_id} also used by {ids[label.incident_id]}")
            ids[label.incident_id] = m.name
        except ManifestError as exc:
            problems.append(str(exc))
    for p in problems:
        print(f"INVALID {p}")
    print(f"{len(manifests)} manifest(s) checked, {len(problems)} problem(s)")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
