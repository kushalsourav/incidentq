"""Runtime config loader: optional runtime-fix fields (Task 17.4) and pinned v1/v2 hashes.

The v1 and v2 files have runs that recorded their hashes, so their bytes must never change and the new optional
fields must default to the behaviour the runner already had.
"""
from __future__ import annotations
import hashlib
import json
import shutil
from pathlib import Path
import pytest
from app.improvement import versions
from app.investigator.config import CONFIG_DIR, ConfigError, load_config

# sha256 of the agent_config files, computed from the committed files on 2026-11-29.
PINNED_FILES = {
    "investigator.v1.json": "46ccadde0d1518f1b684033877838ef57bd5139b499cef54f359574e98039526",
    "investigator.v1.system.md": "06ba960676d9ee5a52bb7a33ea755840cf0dcd469670b88575879ddbafb117f7",
    "investigator.v2.json": "0a53c2ea55ba3af5ce08d642e5c7218f805d3c3508b749eeee6d6abf7e6bfe99",
    "investigator.v2.system.md": "4142a4edfdd4a25b6751c772fe4bfb00ed293a484fe61f62f16b2bb8db5b6e53",
}


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


@pytest.mark.parametrize("name,expected", sorted(PINNED_FILES.items()))
def test_v1_and_v2_files_are_unchanged(name, expected):
    assert _sha(CONFIG_DIR / name) == expected


@pytest.mark.parametrize("version,config_hash,prompt_hash", [
    ("v1", PINNED_FILES["investigator.v1.json"], PINNED_FILES["investigator.v1.system.md"]),
    ("v2", PINNED_FILES["investigator.v2.json"], PINNED_FILES["investigator.v2.system.md"]),
])
def test_loaded_hashes_equal_recorded_values(version, config_hash, prompt_hash):
    cfg = load_config(version)
    assert cfg.config_hash == config_hash and cfg.prompt_hash == prompt_hash


@pytest.mark.parametrize("version", ["v1", "v2"])
def test_defaults_preserve_existing_behaviour(version):
    cfg = load_config(version)
    assert cfg.final_answer_reserve_steps == 0
    assert cfg.repair_turns == 1  # runner.py allowed exactly one repair turn
    assert cfg.parallel_tool_call_policy == "first_only"  # runner.py executed the first call only
    assert cfg.reasoning is None


def _v3(tmp_path: Path, **extra) -> Path:
    for name in ("investigator.v1.json", "investigator.v1.system.md"):
        shutil.copy(CONFIG_DIR / name, tmp_path / name)
    raw = json.loads((CONFIG_DIR / "investigator.v1.json").read_text())
    raw.update(version="v3", system_prompt_file="investigator.v3.system.md", **extra)
    shutil.copy(CONFIG_DIR / "investigator.v1.system.md", tmp_path / "investigator.v3.system.md")
    (tmp_path / "investigator.v3.json").write_text(json.dumps(raw, indent=2))
    return tmp_path


def test_v3_style_file_with_new_fields_loads_and_hashes_differently(tmp_path):
    d = _v3(tmp_path, final_answer_reserve_steps=2, repair_turns=2, parallel_tool_call_policy="first_only_ack_ignored",
            reasoning={"effort": "low", "exclude": True})
    cfg = load_config("v3", d)
    assert (cfg.final_answer_reserve_steps, cfg.repair_turns, cfg.parallel_tool_call_policy) == (2, 2, "first_only_ack_ignored")
    assert cfg.reasoning == {"effort": "low", "exclude": True}
    assert cfg.config_hash != PINNED_FILES["investigator.v1.json"]
    assert cfg.config_hash == _sha(d / "investigator.v3.json")


def test_repair_turns_zero_is_allowed(tmp_path):
    assert load_config("v3", _v3(tmp_path, repair_turns=0)).repair_turns == 0


@pytest.mark.parametrize("extra,message", [
    ({"final_answer_reserve_steps": -1}, "final_answer_reserve_steps"),
    ({"final_answer_reserve_steps": 8}, "final_answer_reserve_steps"),   # must stay below max_steps (8 in this file)
    ({"final_answer_reserve_steps": 1.5}, "final_answer_reserve_steps"),
    ({"final_answer_reserve_steps": True}, "final_answer_reserve_steps"),
    ({"final_answer_reserve_steps": "1"}, "final_answer_reserve_steps"),
    ({"repair_turns": 3}, "repair_turns"),
    ({"repair_turns": -1}, "repair_turns"),
    ({"repair_turns": False}, "repair_turns"),
    ({"parallel_tool_call_policy": "all"}, "parallel_tool_call_policy"),
    ({"parallel_tool_call_policy": 1}, "parallel_tool_call_policy"),
    ({"reasoning": "low"}, "reasoning"),
    ({"reasoning": {"effort": "extreme"}}, "reasoning.effort"),
    ({"reasoning": {"effort": "low", "max_tokens": 500}}, "reasoning"),   # OpenRouter accepts one or the other
    ({"reasoning": {"max_tokens": 2000}}, "reasoning.max_tokens"),        # must stay below max_output_tokens (2000)
    ({"reasoning": {"max_tokens": 0}}, "reasoning.max_tokens"),
    ({"reasoning": {"exclude": "yes"}}, "reasoning.exclude"),
    ({"reasoning": {"budget": 1}}, "reasoning"),
    ({"repair_turn": 1}, "repair_turn"),                                  # a typo must not silently fall back to a default
])
def test_invalid_optional_values_are_rejected_with_a_clear_error(tmp_path, extra, message):
    with pytest.raises(ConfigError, match=message):
        load_config("v3", _v3(tmp_path, **extra))


def test_invalid_config_is_reported_by_version_listing_not_fatal(tmp_path, monkeypatch):
    _v3(tmp_path, repair_turns=9)
    monkeypatch.setenv("INCIDENTIQ_AGENT_CONFIG_DIR", str(tmp_path))
    listing = {v["version"]: v for v in versions.discover()}
    assert listing["v1"]["valid"] is True
    assert listing["v3"]["valid"] is False and "repair_turns" in listing["v3"]["error"] and listing["v3"]["config_hash"] is None
    with pytest.raises(versions.VersionError) as exc:
        versions.config_for("v3")
    assert exc.value.code == "invalid"


def test_version_listing_and_config_for_accept_new_fields(tmp_path, monkeypatch):
    _v3(tmp_path, final_answer_reserve_steps=1, repair_turns=2)
    monkeypatch.setenv("INCIDENTIQ_AGENT_CONFIG_DIR", str(tmp_path))
    assert {v["version"]: v["valid"] for v in versions.discover()} == {"v1": True, "v3": True}
    cfg = versions.config_for("v3")
    assert cfg.final_answer_reserve_steps == 1 and cfg.repair_turns == 2
