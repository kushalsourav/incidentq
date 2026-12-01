"""Component graph of a public PetShop incident, as structure only.

The graph is the public per-scenario dependency matrix (component names and 0/1 links). It holds no metrics and no
root-cause labels. The incident id always comes from the caller (the run context), never from model arguments, and the
only file read is the scenario's graph file, resolved from the incident's own provenance. Lives outside
`app/investigator/` so that package never touches dataset locations itself.
"""
from __future__ import annotations
import os
import re
from pathlib import Path
from .benchmark_dir import EXTERNAL_DIR, PUBLIC_DIR
from .datasets import petshop
from .ingestion import InvalidEvidence
from .store import get_incident

_SCENARIO = re.compile(r"^[a-z0-9_]{1,40}$")


def _petshop_root() -> Path:
    env = os.environ.get("INCIDENTIQ_PETSHOP_DIR")
    return Path(env) if env else EXTERNAL_DIR / "petshop"


def load_incident_graph(incident_id: str) -> dict | None:
    """{"nodes": [...], "edges": [[src, dst], ...], "scenario": str} (edges row -> column as recorded), or None
    when the incident is not a PetShop case or its graph file is not available."""
    inc = get_incident(incident_id)
    path = ((inc or {}).get("provenance") or {}).get("path") or ""
    parts = path.split("/")
    if not inc or inc.get("source_kind") != "public-dataset" or len(parts) < 3 or parts[0] != "dataset" or not _SCENARIO.match(parts[1]):
        return None
    f = _petshop_root() / "raw" / "dataset" / parts[1] / "graph.csv"
    if not f.is_file():
        f = PUBLIC_DIR / "petshop_graphs" / f"{parts[1]}.csv"
    if not f.is_file():
        return None
    try:
        return petshop.parse_graph_csv(f.read_bytes()) | {"scenario": parts[1]}
    except InvalidEvidence:
        return None
