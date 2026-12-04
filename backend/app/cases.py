"""Seeding of controlled cases from manifests, using PUBLIC fields only.

This module deliberately reads just `incident_id`, `title`, `kind` and `evidence_file`. It never touches
`ground_truth`. Labels are read only by `app.evaluation.labels`.
"""
from __future__ import annotations
import json
import logging
import os
from pathlib import Path
from . import readonly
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


SEED_OFF_VALUES = {"off", "0", "false", "no"}
def skip_heldout_seeding() -> bool:
    """True when held-out controlled cases must not be inserted at start-up.
    Read-only, public-demo or judge mode always skips them (INCIDENTIQ_SEED_HELDOUT cannot turn them back on there), because the
    demo snapshot is built without them. Outside that mode, INCIDENTIQ_SEED_HELDOUT=off (also 0, false, no) skips them
    too. Unset, or any other value, keeps the normal behaviour: all controlled cases are seeded."""
    from . import judge
    if readonly.enabled() or judge.enabled():
        return True
    return os.environ.get("INCIDENTIQ_SEED_HELDOUT", "").strip().lower() in SEED_OFF_VALUES
def seed_controlled_cases() -> list[str]:
    """Insert the controlled cases of the catalog that are not yet present (all of them with INCIDENTIQ_SEED_ALL_CASES=on). Never modifies or deletes existing incidents.
    Manifests with split `heldout` are skipped when `skip_heldout_seeding()` is true. Only the non-label `suite` and `split`
    keys are read here; `ground_truth` is not touched. Benchmarks tolerate the absent incidents: `labeled_incidents()`
    intersects manifest ids with the incidents present in the database."""
    seeded: list[str] = []
    skip_heldout = skip_heldout_seeding()
    from .catalog import IDS as CATALOG_IDS
    every_case = os.environ.get("INCIDENTIQ_SEED_ALL_CASES", "").strip().lower() in ("on", "1", "true", "yes")  # the test suite and development only; a normal start seeds the ten catalog incidents
    for manifest in manifest_paths():
        raw = json.loads(manifest.read_text(encoding="utf-8"))
        if raw.get("suite", "controlled") != "controlled":
            continue  # public-dataset cases are created by their importers, not seeded at start-up
        if not every_case and raw.get("incident_id") not in CATALOG_IDS:
            continue
        if skip_heldout and raw.get("split", "dev") == "heldout":
            continue
        case = load_case_public(manifest)
        if get_incident(case["incident_id"]) or not case["evidence_path"].exists():
            continue
        records = parse_evidence(case["evidence_path"].read_bytes(), case["evidence_path"].name)
        insert_incident(case["title"], case["kind"], records, case["incident_id"])
        seeded.append(case["incident_id"])
        auto_detect(case["incident_id"])
    return seeded
