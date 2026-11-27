"""Location of benchmark cases. Contains no label logic."""
from __future__ import annotations
import os
from pathlib import Path

DEFAULT_DIR = Path(__file__).resolve().parents[2] / "datasets" / "controlled"


def benchmark_dir() -> Path:
    return Path(os.environ.get("INCIDENTIQ_BENCHMARK_DIR", str(DEFAULT_DIR)))
