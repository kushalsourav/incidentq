"""Investigator v5: config, tools, label isolation and prompt-leak checks (same gates as v3 and v4), and older versions unchanged."""
from __future__ import annotations
import hashlib
import json
import re
import pytest
from app.improvement import versions
from app.investigator.config import CONFIG_DIR, load_config
from app.investigator.tools import ToolRegistry
from tests.test_agent_config import PINNED_FILES
from tests.test_metric_tools import FIX, NEW_TOOLS, OLD_TOOLS
from tests.test_v3_label_isolation import NGRAM, contains_phrase, identifiers, label_texts, overlapping_ngrams, _root_cause_texts
V5_FILES = ["investigator.v5.system.md", "investigator.v5.json"]
def test_v5_config_loads_with_v4_tools_and_limits(client):
    cfg, v4 = load_config("v5"), load_config("v4")
    assert cfg.version == "v5" and set(cfg.tools) == OLD_TOOLS | NEW_TOOLS
    assert (cfg.limits.max_steps, cfg.limits.max_tool_calls, cfg.final_answer_reserve_steps) == (10, 10, 2)
    assert cfg.limits == v4.limits and cfg.temperature == v4.temperature
    assert cfg.config_hash != v4.config_hash and cfg.prompt_hash != v4.prompt_hash
    assert versions.config_for("v5").config_hash == cfg.config_hash
    assert "v5" in versions.available_versions() if hasattr(versions, "available_versions") else True
    assert set(ToolRegistry("sample_checkout", allowlist=list(cfg.tools)).names()) == set(cfg.tools)
def test_older_versions_are_byte_identical_to_their_pinned_hashes():
    for name, expected in PINNED_FILES.items():
        assert hashlib.sha256((CONFIG_DIR / name).read_bytes()).hexdigest() == expected
    assert hashlib.sha256((CONFIG_DIR / "investigator.v3.json").read_bytes()).hexdigest() == "29523ae5a35c9cfef98e386a92d9a0884879558384b3e6ed2b75ac30fbf1be69"
def test_v5_prompt_states_the_abstention_rules_and_the_metric_method():
    text = (CONFIG_DIR / "investigator.v5.system.md").read_text()
    low = text.lower()
    for needle in ("insufficient_evidence", "healthy", "contradicts", "earliest or the largest", "rank_metric_changes", "compare_windows",
                   "component_neighbors", "at least the top two", "which starts earlier", "structure row", "keep confidence low", "not causation"):
        assert needle in low, needle
    assert re.search(r"never a reason to diagnose by itself", low)
    assert "evidence ids" in low and "edges" in low  # structure ids may be cited
@pytest.mark.parametrize("name", V5_FILES)
def test_v5_has_no_six_word_overlap_with_any_label_text(name):
    overlap = overlapping_ngrams((CONFIG_DIR / name).read_text(), label_texts())
    assert not overlap, f"{name}: {len(overlap)} label n-gram(s) of {NGRAM}+ words appear in the file"
@pytest.mark.parametrize("name", V5_FILES)
def test_v5_has_no_root_cause_text_component_name_or_identifier(name):
    text = (CONFIG_DIR / name).read_text()
    leaked = [p for p in _root_cause_texts() + identifiers() if contains_phrase(text, p)]
    assert not leaked, f"{name}: {len(leaked)} root-cause text(s) or case identifier(s) appear in the file"
    assert not any(i in text for i in identifiers() if re.search(r"[_.]", i)), f"{name}: a raw id or file name appears"
    nodes = set()
    for target in (FIX / "raw" / "dataset").glob("*/*/issue_*/target.json"):
        raw = json.loads(target.read_text())
        nodes |= {raw["target"]["node"], raw["root_cause"]["node"]}
    graph_nodes = set()
    for csv in (FIX.parents[3] / "datasets" / "public" / "petshop_graphs").glob("*.csv"):
        graph_nodes |= {c.strip() for c in csv.read_text().splitlines()[0].split(",")[1:]}
    assert not [n for n in nodes | graph_nodes if n and n.lower() in text.lower()], f"{name}: a component name appears"
    for word in ("petshop", "petsite", "ground_truth", "expected_outcome", "benchmark", "stub", "proposal"):
        assert word not in text.lower(), f"{name}: contains a forbidden word"
def test_v5_config_json_names_no_files_or_labels():
    raw = json.loads((CONFIG_DIR / "investigator.v5.json").read_text())
    assert set(raw["tools"]) == OLD_TOOLS | NEW_TOOLS and raw["system_prompt_file"] == "investigator.v5.system.md"
    blob = json.dumps(raw).lower()
    for word in ("manifest", "ground_truth", "label", "datasets", "petshop"):
        assert word not in blob
