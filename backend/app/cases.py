"""Seeding of controlled cases from manifests, using PUBLIC fields only.

This module deliberately reads just `incident_id`, `title`, `kind` and `evidence_file`. It never touches
`ground_truth`. Labels are read only by `app.evaluation.labels`.
"""
from __future__ import annotations
import json
import logging
from pathlib import Path
from .benchmark_dir import manifest_paths
from .ingestion import insert_incident, parse_evidence
from .store import get_incident

log = logging.getLogger("incidentiq.cases")


def auto_detect(incident_id: str) -> None:
    """Run detection after ingestion. A detection failure must never block ingestion."""
    try:
        from .detection.service import run_detection
        run_detection(incident_id, actor="system")
    except Exception as exc:  # noqa: BLE001
        log.warning("automatic detection failed for %s: %s", incident_id, type(exc).__name__)

PUBLIC_FIELDS = ("incident_id", "title", "kind", "evidence_file")


def load_case_public(manifest_path: Path) -> dict:
    raw = json.loads(manifest_path.read_text(encoding="utf-8"))
    public = {key: raw[key] for key in PUBLIC_FIELDS}
    public["evidence_path"] = manifest_path.parent / public["evidence_file"]
    return public


def seed_controlled_cases() -> list[str]:
    """Insert controlled cases that are not yet present. Never modifies or deletes existing incidents."""
    seeded: list[str] = []
    for manifest in manifest_paths():
        if json.loads(manifest.read_text(encoding="utf-8")).get("suite", "controlled") != "controlled":
            continue  # public-dataset cases are created by their importers, not seeded at start-up
        case = load_case_public(manifest)
        if get_incident(case["incident_id"]) or not case["evidence_path"].exists():
            continue
        records = parse_evidence(case["evidence_path"].read_bytes(), case["evidence_path"].name)
        insert_incident(case["title"], case["kind"], records, case["incident_id"])
        seeded.append(case["incident_id"])
        auto_detect(case["incident_id"])
    return seeded
