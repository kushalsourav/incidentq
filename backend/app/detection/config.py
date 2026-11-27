"""Versioned detector configuration (backend/detection_config/)."""
from __future__ import annotations
import hashlib
import json
import os
import re
from dataclasses import dataclass
from pathlib import Path

CONFIG_DIR = Path(__file__).resolve().parents[2] / "detection_config"
DETECTOR_VERSION = "1.0.0"


@dataclass(frozen=True)
class DetectionConfig:
    version: str
    config_hash: str
    raw: dict

    def __getitem__(self, key: str):
        return self.raw[key]

    @property
    def severe(self) -> frozenset[str]:
        return frozenset(self.raw["severe_levels"])

    @property
    def problem_levels(self) -> frozenset[str]:
        return frozenset(self.raw["severe_levels"]) | frozenset(self.raw["warn_levels"])

    def compiled_patterns(self) -> dict[str, tuple[re.Pattern, dict]]:
        return {name: (re.compile(spec["regex"], re.IGNORECASE), spec) for name, spec in sorted(self.raw["patterns"].items())}


def load_detection_config(version: str | None = None, config_dir: Path | None = None) -> DetectionConfig:
    version = version or os.environ.get("INCIDENTIQ_DETECTION_CONFIG_VERSION", "v1")
    data = ((config_dir or CONFIG_DIR) / f"detection.{version}.json").read_bytes()
    return DetectionConfig(version=json.loads(data)["version"], config_hash=hashlib.sha256(data).hexdigest(), raw=json.loads(data))
