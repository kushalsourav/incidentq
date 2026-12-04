"""Runtime investigator configuration. Lives in backend/agent_config/, separate from .kiro/steering/.

The config hash is the sha256 of the raw file bytes, so adding OPTIONAL fields to the loader never changes the
hash of a file that does not contain them (v1 and v2 hashes are pinned in tests/test_agent_config.py).

Optional top-level fields (all absent in v1 and v2; the defaults reproduce the runner's behaviour before they existed):
- final_answer_reserve_steps: int, 0 <= n < limits.max_steps, default 0 (Task 17.3). With n > 0 the runner withholds tools
  (`tool_choice: "none"`, tools stay listed so the tool history stays valid) once only n steps remain, or once max_tool_calls is
  used up, and adds one "Give your final structured answer now" user message. A tool call returned anyway is not executed.
- repair_turns: int 0..2, default 1. Repair turns allowed after an invalid final answer (Task 17.2). A final answer cut off by
  the output limit (finish_reason "length") gets a compact-JSON repair message and ends `answer_truncated` when no repair is left.
- parallel_tool_call_policy: "first_only" (default: run the first call, leave the rest out of the transcript) or
  "first_only_ack_ignored" (same, but the assistant message lists every call and each ignored call id is answered with a
  not-executed tool result) (Task 17.1).
- tool_specs: list of relative paths to declarative tool spec files (JSON, see tool_specs.py), default none. When present, the
  config hash also covers the bytes of those files, so a version with specs is identified by its tools too. v1 to v5 have none.
- reasoning: object with one of `effort` or `max_tokens`, plus optional `exclude`/`enabled` booleans, default None.
  The endpoint lists `reasoning` in supported_parameters (Task 17.5). It is validated here only; the provider does
  not send it yet.
"""
from __future__ import annotations
import hashlib
import json
import os
from dataclasses import dataclass, replace
from pathlib import Path

CONFIG_DIR = Path(__file__).resolve().parents[2] / "agent_config"
DEFAULT_VERSION = "v1"

REQUIRED_FIELDS = frozenset({"version", "system_prompt_file", "temperature", "limits", "tools"})
OPTIONAL_FIELDS = frozenset({"final_answer_reserve_steps", "repair_turns", "parallel_tool_call_policy", "reasoning", "tool_specs"})
PARALLEL_POLICIES = ("first_only", "first_only_ack_ignored")
MAX_REPAIR_TURNS = 2
REASONING_EFFORTS = ("max", "xhigh", "high", "medium", "low", "minimal", "none")
REASONING_KEYS = frozenset({"effort", "max_tokens", "exclude", "enabled"})


DEFAULT_MIN_LOOKUPS = 50
def min_lookups() -> int:
    """The fewest lookups any investigation may have (INCIDENTIQ_MIN_LOOKUPS, default 50, at most 200): a version's own smaller limit is raised to this, with the time to use them. 0 turns it off."""
    try:
        return max(0, min(200, int(float(os.environ.get("INCIDENTIQ_MIN_LOOKUPS", DEFAULT_MIN_LOOKUPS)))))
    except ValueError:
        return DEFAULT_MIN_LOOKUPS
class ConfigError(ValueError):
    """An agent config file is structurally valid JSON but has an invalid value."""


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
    final_answer_reserve_steps: int = 0
    repair_turns: int = 1
    parallel_tool_call_policy: str = "first_only"
    reasoning: dict | None = None
    tool_specs: tuple = ()  # validated ToolSpec objects (see tool_specs.py); empty for v1 to v5


def _is_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _reasoning(value, max_output_tokens: int) -> dict:
    if not isinstance(value, dict):
        raise ConfigError("reasoning must be an object")
    extra = sorted(set(value) - REASONING_KEYS)
    if extra or not value:
        raise ConfigError(f"reasoning must be a non-empty object with keys from {sorted(REASONING_KEYS)}; got {extra or 'none'}")
    if "effort" in value and "max_tokens" in value:
        raise ConfigError("reasoning accepts either effort or max_tokens, not both")
    if "effort" in value and value["effort"] not in REASONING_EFFORTS:
        raise ConfigError(f"reasoning.effort must be one of {list(REASONING_EFFORTS)}")
    if "max_tokens" in value and not (_is_int(value["max_tokens"]) and 1 <= value["max_tokens"] < max_output_tokens):
        raise ConfigError(f"reasoning.max_tokens must be an integer from 1 to limits.max_output_tokens - 1 ({max_output_tokens - 1})")
    for key in ("exclude", "enabled"):
        if key in value and not isinstance(value[key], bool):
            raise ConfigError(f"reasoning.{key} must be true or false")
    return dict(value)


def _optional_fields(raw: dict, limits: Limits) -> dict:
    out: dict = {}
    if "final_answer_reserve_steps" in raw:
        n = raw["final_answer_reserve_steps"]
        if not (_is_int(n) and 0 <= n < limits.max_steps):
            raise ConfigError(f"final_answer_reserve_steps must be an integer from 0 to limits.max_steps - 1 ({limits.max_steps - 1})")
        out["final_answer_reserve_steps"] = n
    if "repair_turns" in raw:
        n = raw["repair_turns"]
        if not (_is_int(n) and 0 <= n <= MAX_REPAIR_TURNS):
            raise ConfigError(f"repair_turns must be an integer from 0 to {MAX_REPAIR_TURNS}")
        out["repair_turns"] = n
    if "parallel_tool_call_policy" in raw:
        if raw["parallel_tool_call_policy"] not in PARALLEL_POLICIES:
            raise ConfigError(f"parallel_tool_call_policy must be one of {list(PARALLEL_POLICIES)}")
        out["parallel_tool_call_policy"] = raw["parallel_tool_call_policy"]
    if "reasoning" in raw:
        out["reasoning"] = _reasoning(raw["reasoning"], limits.max_output_tokens)
    return out


def version_dir(version: str, base: Path) -> tuple[Path, str]:
    """Where a version's files are. Hand-written versions are `investigator.<v>.json` beside the others. Generated versions live in
    `generated/<v>/investigator.json`. Returns (directory that relative paths resolve against, config file name)."""
    flat = base / f"investigator.{version}.json"
    if flat.is_file():
        return base, flat.name
    gen = base / "generated" / version
    if (gen / "investigator.json").is_file():
        return gen, "investigator.json"
    raise FileNotFoundError(f"no config for version {version}")
def load_config(version: str | None = None, config_dir: Path | None = None) -> AgentConfig:
    version = version or os.environ.get("INCIDENTIQ_AGENT_CONFIG_VERSION", DEFAULT_VERSION)
    root = config_dir or CONFIG_DIR
    base, name = version_dir(version, root)
    return load_config_at(base, name)
def load_config_at(base: Path, name: str = "investigator.json") -> AgentConfig:
    """Load and validate one version from a folder. Used for generated drafts before they get their final place."""
    config_bytes = (base / name).read_bytes()
    raw = json.loads(config_bytes)
    if not isinstance(raw, dict):
        raise ConfigError("config must be a JSON object")
    unknown = sorted(set(raw) - REQUIRED_FIELDS - OPTIONAL_FIELDS)
    if unknown:  # a typo in an optional field must not silently fall back to its default
        raise ConfigError(f"unknown field(s): {', '.join(unknown)}")
    limits = Limits(**raw["limits"])
    optional = _optional_fields(raw, limits)
    prompt = (base / raw["system_prompt_file"]).read_text(encoding="utf-8")
    digest = hashlib.sha256(config_bytes)
    floor = min_lookups()
    if floor and limits.max_steps < floor:  # a small limit cut investigations off before they could answer; steps, tool calls and the time to use them are raised to the floor
        limits = replace(limits, max_steps=floor, max_tool_calls=max(limits.max_tool_calls, floor), total_timeout_s=max(limits.total_timeout_s, floor * 24.0))
        digest.update(f"|min_lookups={floor}".encode())  # a different effective limit is a different configuration: results measured under the old one are not reused
    spec_files = raw.get("tool_specs")
    if spec_files is not None:
        from .tool_specs import SpecError, load_specs
        if not isinstance(spec_files, list) or not all(isinstance(f, str) for f in spec_files):
            raise ConfigError("tool_specs must be a list of file names")
        texts = []
        for rel in spec_files:
            path = (base / rel).resolve()
            if base.resolve() not in path.parents or path.suffix != ".json":
                raise ConfigError(f"tool spec path '{rel}' must be a .json file inside the version folder")
            if not path.is_file():
                raise ConfigError(f"tool spec file '{rel}' is missing")
            texts.append((rel, path.read_text(encoding="utf-8")))
        try:
            optional["tool_specs"] = tuple(load_specs(texts))
        except SpecError as exc:
            raise ConfigError(f"tool spec invalid: {exc}") from exc
        for _, text in texts:
            digest.update(text.encode("utf-8"))
    return AgentConfig(
        version=raw["version"],
        config_hash=digest.hexdigest(),
        prompt_hash=hashlib.sha256(prompt.encode("utf-8")).hexdigest(),
        system_prompt=prompt,
        temperature=float(raw["temperature"]),
        limits=limits,
        tools=tuple(raw["tools"]),
        **optional,
    )
