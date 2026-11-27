"""Runtime investigator configuration. Lives in backend/agent_config/, separate from .kiro/steering/."""
from __future__ import annotations
import hashlib
import json
import os
from dataclasses import dataclass
from pathlib import Path

CONFIG_DIR = Path(__file__).resolve().parents[2] / "agent_config"
DEFAULT_VERSION = "v1"


@dataclass(frozen=True)
class Limits:
    max_steps: int
    max_tool_calls: int
    model_call_timeout_s: float
    total_timeout_s: float
    max_output_tokens: int

    def as_dict(self) -> dict:
        return self.__dict__.copy()


@dataclass(frozen=True)
class AgentConfig:
    version: str
    config_hash: str
    prompt_hash: str
    system_prompt: str
    temperature: float
    limits: Limits
    tools: tuple[str, ...]


def load_config(version: str | None = None, config_dir: Path | None = None) -> AgentConfig:
    version = version or os.environ.get("INCIDENTIQ_AGENT_CONFIG_VERSION", DEFAULT_VERSION)
    base = config_dir or CONFIG_DIR
    config_bytes = (base / f"investigator.{version}.json").read_bytes()
    raw = json.loads(config_bytes)
    prompt = (base / raw["system_prompt_file"]).read_text(encoding="utf-8")
    return AgentConfig(
        version=raw["version"],
        config_hash=hashlib.sha256(config_bytes).hexdigest(),
        prompt_hash=hashlib.sha256(prompt.encode("utf-8")).hexdigest(),
        system_prompt=prompt,
        temperature=float(raw["temperature"]),
        limits=Limits(**raw["limits"]),
        tools=tuple(raw["tools"]),
    )
