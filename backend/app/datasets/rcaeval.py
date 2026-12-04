"""Importer for two RCAEval cases (Pham et al., WWW 2025; CC BY 4.0): Online Boutique RE1 (metrics) and Sock Shop RE3 (metrics and logs).
Evaluator-side like the PetShop importer. Evidence: one metric row per cell of the downsampled series, for RE3 the warning and error log lines, a recorded component
graph from the system's public architecture, and one alert row on the front-end service (the system's user-facing service). The root-cause service and the
indicator are written only into the evaluator manifest. The dataset's root_cause.txt, plots and traces are never read.
Case list and checksums: scripts/datasets/rcaeval_cases.json. Data: scripts/datasets/fetch_rcaeval.py.
"""
from __future__ import annotations
import csv
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from ..benchmark_dir import EXTERNAL_DIR, REPO
from ..ingestion import InvalidEvidence, append_evidence, insert_incident, make_record
from ..store import connect, get_incident
DATASET = "rcaeval"
UPSTREAM = "https://github.com/phamquiluan/RCAEval"
LICENSE = "CC-BY-4.0"
CASES_FILE = REPO / "scripts" / "datasets" / "rcaeval_cases.json"
SPLIT_FOR = {"dev": "dev", "heldout": "heldout"}
# The systems' own published architectures (Online Boutique, Sock Shop, Train Ticket): who calls whom, read from their source repositories at pinned commits
# by scripts/datasets/extract_architectures.py. Structure, not cause.
ARCH_FILE = REPO / "scripts" / "datasets" / "architectures.json"
def architecture(system: str) -> dict | None:
    return json.loads(ARCH_FILE.read_text()).get(system)
MAX_LOGS = 400
LOG_PATTERN = re.compile(r"error|exception|fail|panic|timeout|refused|\bwarn\b", re.IGNORECASE)
def _iso(seconds: float) -> str:
    return datetime.fromtimestamp(seconds, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
def _metric_name(col: str) -> tuple[str, str]:
    """`checkoutservice_latency-50` -> ("checkoutservice", "latency.p50")."""
    service, _, metric = col.partition("_")
    metric = re.sub(r"latency-(\d+)", r"latency.p\1", metric)
    return service, ("requests" if metric == "workload" else metric.replace("-", "."))
def metric_records(path: Path, step: int, source_file: str) -> tuple[list[dict], list[float]]:
    rows = list(csv.reader(path.read_text(encoding="utf-8").splitlines()))
    hdr = rows[0]
    if not hdr or hdr[0] != "time":
        raise InvalidEvidence("Not an RCAEval metrics file: the first column should be time")
    out, times = [], []
    first = float(rows[1][0])
    for line_no, row in enumerate(rows[1:], start=2):
        t = float(row[0])
        if int(t - first) % step:
            continue
        times.append(t)
        for col in range(1, min(len(row), len(hdr))):
            cell = row[col].strip()
            if not cell or cell.lower() == "nan":
                continue
            try:
                value = float(cell)
            except ValueError:
                continue
            service, name = _metric_name(hdr[col])
            shown = str(int(value)) if value.is_integer() and abs(value) < 1e15 else f"{value:.6g}"
            out.append(make_record(message=f"{name}={shown}", service=service, level="INFO", timestamp=_iso(t), kind="metric",
                                   attributes={"metric": name, "value": value, "unit": "", "column": col}, source_file=source_file, source_line=line_no * 1000 + col))
    return out, times
def log_records(path: Path, start: float, end: float) -> list[dict]:
    """The warning and error lines inside the window, a few of each kind per container, so the rows stay readable."""
    out, seen = [], {}
    with path.open(encoding="utf-8", errors="replace", newline="") as f:
        r = csv.reader(f)
        next(r, None)
        for line_no, row in enumerate(r, start=2):
            if len(row) < 4:
                continue
            try:
                t = int(row[1]) / 1e9
            except ValueError:
                continue
            if not (start <= t <= end) or not LOG_PATTERN.search(row[3]):
                continue
            template = re.sub(r"[0-9a-f]{8,}|\d+", "#", row[3])[:80]
            key = (row[2], template)
            seen[key] = seen.get(key, 0) + 1
            if seen[key] > 3 or len(out) >= MAX_LOGS:
                continue
            level = "ERROR" if re.search(r"error|exception|fail|panic", row[3], re.I) else "WARN"
            out.append(make_record(message=row[3], service=row[2], level=level, timestamp=_iso(t), kind="log", attributes={"container": row[2]},
                                   source_file="logs.csv", source_line=line_no))
    return out
def edges_for(system: str, services: set[str]) -> list[tuple[str, str]]:
    """The published edges between components that are present in this case's data, under the names the dataset uses."""
    arch = architecture(system)
    if not arch:
        return []
    alias = arch.get("aliases", {})
    return [(alias.get(s, s), alias.get(d, d)) for s, d in arch["edges"] if alias.get(s, s) in services and alias.get(d, d) in services]
def structure_records(system: str, services: set[str]) -> list[dict]:
    out = []
    for i, (src, dst) in enumerate(edges_for(system, services), start=1):
        out.append(make_record(message=f"Recorded dependency: {src} -> {dst} (the system's published architecture; structure, not cause)", service=src, level="INFO",
                               timestamp=None, kind="structure", attributes={"source": src, "target": dst, "system": system}, source_file="graph.csv", source_line=1_000_000 + i,
                               external_id=f"structure:{src}->{dst}"))
    return out
def build_manifest(case: dict, spec: dict, evidence_file: str) -> dict:
    rc = case["root_service"]
    return {
        "schema_version": 2, "case_id": f"rcaeval/{case['dataset_part']}/{case['id']}", "incident_id": case["id"], "title": f"RCAEval {case['dataset_part']} {case['system']}",
        "kind": "public-dataset", "suite": DATASET, "split": SPLIT_FOR[case["split"]], "evidence_file": evidence_file, "expected_outcome": "root_cause",
        "ground_truth": {"root_cause": {"text": rc, "component": rc, "aliases": [], "match_policy": "component_only", "metric": case["fault"]}, "evidence": {"supporting": [], "contradicting": [], "context": []}},
        "provenance": {"dataset": DATASET, "upstream": UPSTREAM, "commit": spec["doi"], "path": case["path"], "license": LICENSE, "citation": spec["citation"]},
        "notes": "Evaluator-only. Ground truth from the RCAEval case folder name (root-cause service and fault).",
    }
def import_rcaeval(root: Path | None = None, manifests_dir: Path | None = None) -> dict:
    root = root or EXTERNAL_DIR / DATASET
    raw = root / "raw" / "cases"
    spec = json.loads(CASES_FILE.read_text())
    manifests_dir = manifests_dir or root / "manifests"
    manifests_dir.mkdir(parents=True, exist_ok=True)
    created, skipped, errors = [], [], []
    for case in spec["cases"]:
        iid = case["id"]
        folder = raw / iid
        try:
            if not folder.is_dir():
                raise FileNotFoundError(f"{iid} is not downloaded. Run scripts/datasets/fetch_rcaeval.py first.")
            inject = float((folder / "inject_time.txt").read_text().strip())
            metrics_file = "data.csv" if case["dataset_part"] == "RE1" else "simple_metrics.csv"
            records, times = metric_records(folder / metrics_file, int(case["step_seconds"]), metrics_file)
            if case["dataset_part"] == "RE3":
                records += log_records(folder / "logs.csv", times[0], times[-1])
            services = {r["service"] for r in records if r["kind"] == "metric"}
            alert_ts = _iso(inject + 3 * int(case["step_seconds"]))
            records.append(make_record(message=f"Observed symptom (dataset target): {case['entry']} latency anomalous", service=case["entry"], level="WARN", timestamp=alert_ts, kind="alert",
                                       attributes={"origin": "the system's user-facing service"}, source_file="target.json", source_line=1))
            records += structure_records(case["system"], services)
            (manifests_dir / f"{iid}_manifest.json").write_text(json.dumps(build_manifest(case, spec, str(Path("..") / "raw" / "cases" / iid / "inject_time.txt")), indent=2))
            arch = architecture(case["system"])
            provenance = {"dataset": DATASET, "upstream": UPSTREAM, "commit": spec["doi"], "path": case["path"], "license": LICENSE, "citation": spec["citation"],
                          "authentic": True, "labels": "root-cause label available to the evaluator only", "split": SPLIT_FOR[case["split"]], "system": case["system"],
                          "architecture": {"source": arch["source"], "commit": arch["commit"]} if arch else None}
            if get_incident(iid):  # already imported: add the architecture's edges that are missing (the rest keep their ids) and record where the service map comes from
                structure = [r for r in records if r["kind"] == "structure"]
                append_evidence(iid, structure)
                with connect() as conn:
                    row = conn.execute("SELECT provenance_json FROM incidents WHERE id=?", (iid,)).fetchone()
                    merged = {**json.loads((row["provenance_json"] if row else None) or "{}"), "architecture": provenance["architecture"]}
                    conn.execute("UPDATE incidents SET provenance_json=? WHERE id=?", (json.dumps(merged, sort_keys=True), iid))
                skipped.append(iid)
                continue
            title = f"{case['system']} incident (RCAEval {case['dataset_part']})"
            insert_incident(title, "public-dataset", records, iid, provenance)
            created.append(iid)
        except (InvalidEvidence, OSError, ValueError, KeyError) as exc:
            errors.append({"case": iid, "error": str(exc)[:300]})
    return {"created": created, "skipped": skipped, "errors": errors, "manifests_dir": str(manifests_dir)}
