"""Importer for the Amazon PetShop RCA dataset (CC-BY-4.0). Evaluator-side: it writes ground-truth manifests.

Format (read from the upstream files, see design.md):
- metrics.csv: a wide CSV. Row 1 `microservice,<node>...`, row 2 `metric,<latency|requests|availability>...`,
  row 3 `statistic,<Average|Sum|p50|...>...`, row 4 `unix_timestamp,,,...`, then rows `<unix seconds>,<value or empty>...`.
- target.json: {"target": {"node","metric","agg","timestamp"}, "root_cause": {"node","metric"}, "metadata": {...}}.

Evidence: one metric row per non-empty cell, plus one alert row for the dataset's designated observed symptom
(`target`). Ground truth (`root_cause`) and the fault-injection command (`metadata.reproducibility`) go only into the
evaluator manifest. Units are not documented upstream, so none are set.
"""
from __future__ import annotations
import csv
import io
import json
import math
import re
from datetime import datetime, timezone
from pathlib import Path
from ..benchmark_dir import EXTERNAL_DIR, PUBLIC_DIR
from ..ingestion import InvalidEvidence, append_evidence, insert_incident, make_record
from ..store import get_incident

DATASET = "petshop"
UPSTREAM = "https://github.com/amazon-science/petshop-root-cause-analysis"
COMMIT = "2e96f937c4c044b8b4aad03217592cd52e66db5d"
LICENSE = "CC-BY-4.0"
CITATION = ("Hardt, Orchard, Blöbaum, Kirschbaum, Kasiviswanathan (2024). The PetShop Dataset — Finding Causes of Performance "
            "Issues across Microservices. CLeaR 2024, PMLR 236:957-978.")
SPLIT_MAP = {"train": "dev", "test": "heldout"}
MAX_RECORDS = 10_000


def _iso(seconds: float) -> str:
    return datetime.fromtimestamp(seconds, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_metrics_csv(content: bytes, source_file: str = "metrics.csv") -> list[dict]:
    try:
        rows = list(csv.reader(io.StringIO(content.decode("utf-8"))))
    except UnicodeDecodeError as exc:
        raise InvalidEvidence("metrics.csv is not UTF-8") from exc
    if len(rows) < 5 or [r[0] if r else "" for r in rows[:4]] != ["microservice", "metric", "statistic", "unix_timestamp"]:
        raise InvalidEvidence("Not a PetShop metrics.csv: expected header rows microservice, metric, statistic, unix_timestamp")
    nodes, metrics, stats = rows[0], rows[1], rows[2]
    if not (len(nodes) == len(metrics) == len(stats)):
        raise InvalidEvidence("PetShop metrics.csv header rows have different lengths")
    records = []
    for line_no, row in enumerate(rows[4:], start=5):
        if not row or not row[0].strip():
            continue
        try:
            ts = float(row[0])
        except ValueError as exc:
            raise InvalidEvidence(f"Line {line_no}: invalid unix timestamp {row[0]!r}") from exc
        for col in range(1, min(len(row), len(nodes))):
            cell = row[col].strip()
            if not cell:
                continue  # missing upstream: not filled in
            try:
                value = float(cell)
            except ValueError as exc:
                raise InvalidEvidence(f"Line {line_no}, column {col + 1}: non-numeric value {cell!r}") from exc
            if not math.isfinite(value):
                continue
            name = f"{metrics[col]}.{stats[col]}"
            shown = str(int(value)) if value.is_integer() and abs(value) < 1e15 else repr(value)
            records.append(make_record(message=f"{name}={shown}", service=nodes[col], level="INFO", timestamp=_iso(ts), kind="metric",
                                       attributes={"metric": name, "value": value, "unit": "", "column": col + 1},
                                       source_file=source_file, source_line=line_no * 1000 + col))
            if len(records) > MAX_RECORDS:
                raise InvalidEvidence(f"More than {MAX_RECORDS} metric values")
    if not records:
        raise InvalidEvidence("metrics.csv contains no values")
    return records


def parse_target(content: bytes) -> dict:
    try:
        raw = json.loads(content)
        t, rc = raw["target"], raw["root_cause"]
        return {"target": {"node": str(t["node"]), "metric": str(t["metric"]), "agg": str(t.get("agg", "")), "timestamp": float(t["timestamp"])},
                "root_cause": {"node": str(rc["node"]), "metric": rc.get("metric")}, "metadata": raw.get("metadata", {})}
    except (KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
        raise InvalidEvidence(f"Not a PetShop target.json: {exc}") from exc


def symptom_record(target: dict) -> dict:
    t = target["target"]
    return make_record(message=f"Observed symptom (dataset target): {t['node']} {t['metric']} {t['agg']} anomalous", service=t["node"], level="WARN",
                       timestamp=_iso(t["timestamp"]), kind="alert", attributes={"metric": t["metric"], "statistic": t["agg"], "origin": "target.json target"},
                       source_file="target.json", source_line=1)


STRUCTURE_FILE = "graph.csv"
STRUCTURE_LINE_BASE = 1_000_000  # structure rows sort after every metric row in line order
_SCENARIO_NAME = re.compile(r"^[a-z0-9_]{1,40}$")
def scenario_graph(scenario: str, root: Path | None = None) -> dict | None:
    """The scenario's component graph ({"nodes", "edges"}) from the downloaded dataset, else the committed public copy; None if neither exists."""
    if not _SCENARIO_NAME.match(scenario or ""):
        return None
    f = (root or EXTERNAL_DIR / DATASET) / "raw" / "dataset" / scenario / "graph.csv"
    if not f.is_file():
        f = PUBLIC_DIR / "petshop_graphs" / f"{scenario}.csv"
    if not f.is_file():
        return None
    try:
        return parse_graph_csv(f.read_bytes())
    except InvalidEvidence:
        return None
def structure_records(graph: dict, scenario: str) -> list[dict]:
    """One untimed evidence row per recorded edge (kind `structure`, service = source component). Structure, not cause; no labels."""
    out = []
    for i, (src, dst) in enumerate(graph["edges"], start=1):
        out.append(make_record(message=f"Recorded dependency: {src} -> {dst} (dataset component graph; structure, not cause)", service=src, level="INFO",
                               timestamp=None, kind="structure", attributes={"source": src, "target": dst, "scenario": scenario},
                               source_file=STRUCTURE_FILE, source_line=STRUCTURE_LINE_BASE + i, external_id=f"structure:{src}->{dst}"))
    return out
def backfill_structure(incident_id: str, root: Path | None = None) -> int:
    """Add the structure rows of one stored PetShop incident. Idempotent: an edge already stored (same external id) is skipped, nothing is
    deleted or changed. Returns the number of rows inserted (0 for a non-PetShop incident, a missing graph, or a repeat call)."""
    inc = get_incident(incident_id)
    parts = (((inc or {}).get("provenance") or {}).get("path") or "").split("/")
    if not inc or (inc.get("provenance") or {}).get("dataset") != DATASET or len(parts) < 3 or parts[0] != "dataset":
        return 0
    graph = scenario_graph(parts[1], root)
    if not graph or not graph["edges"]:
        return 0
    inserted, _ = append_evidence(incident_id, structure_records(graph, parts[1]), keep_source_lines=True)
    return inserted
def backfill_all_structure(root: Path | None = None) -> dict:
    """Backfill every stored PetShop incident: {"incidents": n, "rows_added": {incident_id: rows}, "total_rows_added": n}. Safe to repeat."""
    from ..store import list_incidents
    added = {}
    for inc in list_incidents():
        if inc.get("source_kind") == "public-dataset" and (inc.get("provenance") or {}).get("dataset") == DATASET:
            added[inc["id"]] = backfill_structure(inc["id"], root)
    return {"incidents": len(added), "rows_added": added, "total_rows_added": sum(added.values())}
def incident_id_for(scenario: str, split: str, issue: str) -> str:
    return f"petshop_{scenario}_{split}_{issue}"


def build_manifest(scenario: str, split: str, issue: str, target: dict, rel_metrics: str, upstream_path: str, sha: dict) -> dict:
    node = target["root_cause"]["node"]
    prefix = node.split("_", 1)[0]
    aliases = sorted({a for a in (prefix, node.replace("_", " ")) if a and a.casefold() != node.casefold()})
    return {
        "schema_version": 2, "case_id": f"petshop/{scenario}/{split}/{issue}", "incident_id": incident_id_for(scenario, split, issue),
        "title": f"PetShop {scenario} {issue}", "kind": "public-dataset", "suite": DATASET, "split": SPLIT_MAP[split],
        "evidence_file": rel_metrics, "expected_outcome": "root_cause",
        "ground_truth": {"root_cause": {"text": node, "component": node, "aliases": aliases, "match_policy": "component_only",
                                        "metric": target["root_cause"]["metric"]},
                         "evidence": {"supporting": [], "contradicting": [], "context": []},
                         "reproducibility": target["metadata"].get("reproducibility")},
        "provenance": {"dataset": DATASET, "upstream": UPSTREAM, "commit": COMMIT, "path": upstream_path, "license": LICENSE, "citation": CITATION, "sha256": sha},
        "notes": "Evaluator-only. Ground truth from the dataset's target.json root_cause; the reproducibility command is evaluator-only.",
    }


def discover_issues(raw_dir: Path) -> list[tuple[str, str, str, Path]]:
    out = []
    for target in sorted(raw_dir.glob("dataset/*/*/issue_*/target.json")):
        issue_dir = target.parent
        scenario, split, issue = issue_dir.parts[-3], issue_dir.parts[-2], issue_dir.name
        if split in SPLIT_MAP and (issue_dir / "metrics.csv").exists():
            out.append((scenario, split, issue, issue_dir))
    return out


def _sha(path: Path) -> str:
    import hashlib
    return hashlib.sha256(path.read_bytes()).hexdigest()


def import_petshop(root: Path | None = None, manifests_dir: Path | None = None, *, scenarios: list[str] | None = None,
                   splits: list[str] | None = None, limit: int | None = None) -> dict:
    """Create one incident per issue (skipping incidents that already exist) and write its evaluator manifest."""
    root = root or EXTERNAL_DIR / DATASET
    raw = root / "raw"
    manifests_dir = manifests_dir or root / "manifests"
    if not raw.exists():
        raise FileNotFoundError(f"PetShop data not found at {raw}. Run scripts/datasets/fetch_petshop.py first.")
    manifests_dir.mkdir(parents=True, exist_ok=True)
    created, skipped, errors, backfilled = [], [], [], {}
    for scenario, split, issue, issue_dir in discover_issues(raw):
        if (scenarios and scenario not in scenarios) or (splits and SPLIT_MAP[split] not in splits and split not in splits):
            continue
        if limit is not None and len(created) >= limit:
            break
        iid = incident_id_for(scenario, split, issue)
        try:
            target = parse_target((issue_dir / "target.json").read_bytes())
            metrics_path = issue_dir / "metrics.csv"
            upstream_path = f"dataset/{scenario}/{split}/{issue}"
            manifest = build_manifest(scenario, split, issue, target, str(Path("..") / metrics_path.relative_to(root)) if manifests_dir.parent == root else str(metrics_path.resolve()),
                                      upstream_path, {"metrics.csv": _sha(metrics_path), "target.json": _sha(issue_dir / "target.json")})
            (manifests_dir / f"{iid}_manifest.json").write_text(json.dumps(manifest, indent=2))
            if get_incident(iid):
                skipped.append(iid)
                backfilled[iid] = backfill_structure(iid, root)
                continue
            graph = scenario_graph(scenario, root)
            records = parse_metrics_csv(metrics_path.read_bytes()) + [symptom_record(target)] + (structure_records(graph, scenario) if graph else [])
            t = target["target"]
            title = f"PetShop {scenario}/{split} {issue}: {t['node']} {t['metric']} anomaly"
            provenance = {k: manifest["provenance"][k] for k in ("dataset", "upstream", "commit", "path", "license", "citation")}
            provenance.update({"authentic": True, "labels": "root-cause label available to the evaluator only", "split": manifest["split"]})
            insert_incident(title, "public-dataset", records, iid, provenance)
            created.append(iid)
        except (InvalidEvidence, OSError) as exc:
            errors.append({"issue": f"{scenario}/{split}/{issue}", "error": str(exc)[:300]})
    return {"created": created, "skipped": skipped, "errors": errors, "manifests_dir": str(manifests_dir),
            "structure_rows_backfilled": sum(backfilled.values())}


def parse_graph_csv(content: bytes) -> dict:
    """The dataset's component graph: a square 0/1 matrix with component names on the first row and column.
    Returned as nodes and directed edges exactly as recorded (row -> column). Nothing here says which component is at fault."""
    try:
        rows = list(csv.reader(io.StringIO(content.decode("utf-8"))))
    except UnicodeDecodeError as exc:
        raise InvalidEvidence("graph.csv is not UTF-8") from exc
    if len(rows) < 2 or not rows[0]:
        raise InvalidEvidence("Not a PetShop graph.csv")
    names = [c.strip() for c in rows[0][1:]]
    edges = []
    for r in rows[1:]:
        if not r:
            continue
        src = r[0].strip()
        for j, cell in enumerate(r[1:len(names) + 1]):
            try:
                if float(cell) != 0 and src != names[j]:
                    edges.append([src, names[j]])
            except ValueError:
                continue
    return {"nodes": names, "edges": edges}
