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


def _stored_graph(incident_id: str) -> dict | None:
    """The dependency edges stored with the incident as structure rows (RCAEval cases carry their system's published architecture this way), or None when there are none.
    Nodes are every component an edge names plus every component that has data, so a component with no recorded edge answers "depends on nothing recorded"."""
    import json
    from .store import connect
    with connect() as conn:
        edges = [json.loads(r["attributes"] or "{}") for r in conn.execute("SELECT attributes FROM evidence WHERE incident_id=? AND kind='structure' ORDER BY source_line, id", (incident_id,))]
        services = [r["service"] for r in conn.execute("SELECT DISTINCT service FROM evidence WHERE incident_id=? AND kind != 'structure' AND service IS NOT NULL", (incident_id,))]
    pairs = sorted({(e["source"], e["target"]) for e in edges if isinstance(e.get("source"), str) and isinstance(e.get("target"), str)})
    if not pairs:
        return None
    nodes = sorted({n for p in pairs for n in p} | {s for s in services if s and s != "unknown"})
    return {"nodes": nodes, "edges": [list(p) for p in pairs], "scenario": next((str(e["system"]) for e in edges if e.get("system")), "recorded")}
def load_incident_graph(incident_id: str) -> dict | None:
    """{"nodes": [...], "edges": [[src, dst], ...], "scenario": str} (edges row -> column as recorded), or None
    when the incident has no recorded component graph: not a PetShop case with its graph file, and no stored structure rows."""
    inc = get_incident(incident_id)
    path = ((inc or {}).get("provenance") or {}).get("path") or ""
    parts = path.split("/")
    if not inc or inc.get("source_kind") != "public-dataset" or len(parts) < 3 or parts[0] != "dataset" or not _SCENARIO.match(parts[1]):
        return _stored_graph(incident_id) if inc else None
    f = _petshop_root() / "raw" / "dataset" / parts[1] / "graph.csv"
    if not f.is_file():
        f = PUBLIC_DIR / "petshop_graphs" / f"{parts[1]}.csv"
    if not f.is_file():
        return _stored_graph(incident_id)
    try:
        return petshop.parse_graph_csv(f.read_bytes()) | {"scenario": parts[1]}
    except InvalidEvidence:
        return _stored_graph(incident_id)
