"""Tests for the scripts that Kiro hooks run (they are executed here as real subprocesses)."""
import json
import shutil
import subprocess
import sys
from pathlib import Path
import pytest

REPO = Path(__file__).resolve().parents[2]
GUARD = REPO / "scripts" / "hooks" / "guard_label_leak.py"
VALIDATE = REPO / "scripts" / "hooks" / "validate_manifests.py"


def guard(payload) -> subprocess.CompletedProcess:
    data = payload if isinstance(payload, str) else json.dumps(payload)
    return subprocess.run([sys.executable, str(GUARD)], input=data, capture_output=True, text=True, timeout=20)


@pytest.mark.parametrize("payload", [
    {"tool_name": "fs_write", "tool_input": {"path": "backend/app/investigator/tools.py", "text": "from ..evaluation.labels import load_label"}},
    {"toolName": "str_replace", "arguments": {"path": "/home/x/incidentq/backend/app/investigator/runner.py", "oldStr": "a", "newStr": "label = json.load(open('datasets/controlled/case_001_manifest.json'))"}},
    {"input": {"targetFile": "backend/agent_config/investigator.v3.system.md", "content": "The ground_truth for checkout is the pool."}},
    {"tool_input": {"file_path": "backend\\agent_config\\investigator.v3.json", "text": "{\"benchmark_dir\": 1}"}},
])
def test_guard_blocks_label_access_in_investigator_and_agent_config(payload):
    r = guard(payload)
    assert r.returncode == 2 and "Blocked edit" in r.stderr and "benchmark labels" in r.stderr


@pytest.mark.parametrize("payload", [
    {"tool_input": {"path": "backend/app/investigator/tools.py", "text": "def search(): return []"}},
    {"tool_input": {"path": "backend/app/evaluation/labels.py", "text": "ground_truth = manifest['ground_truth']"}},  # evaluator may read labels
    {"tool_input": {"path": "docs/notes.md", "text": "datasets/ and ground_truth are evaluator-only"}},
    {"tool_input": {"path": "backend/agent_config/investigator.v2.system.md", "text": "Search for contradicting evidence before concluding."}},
    {}, "not json at all", "",
])
def test_guard_allows_everything_else(payload):
    r = guard(payload)
    assert r.returncode == 0 and r.stderr == ""


def test_validate_manifests_passes_on_repo_and_fails_on_broken_manifest(tmp_path):
    ok = subprocess.run([sys.executable, str(VALIDATE)], capture_output=True, text=True, timeout=30)
    assert ok.returncode == 0 and "4 manifest(s) checked, 0 problem(s)" in ok.stdout
    bench = tmp_path / "bench"
    shutil.copytree(REPO / "datasets" / "controlled", bench)
    m = json.loads((bench / "case_002_manifest.json").read_text())
    m["ground_truth"]["evidence"]["context"].append({"alias": "file-1", "line": 999})
    (bench / "case_002_manifest.json").write_text(json.dumps(m))
    dup = json.loads((bench / "case_003_manifest.json").read_text())
    dup["incident_id"] = "sample_checkout"
    (bench / "case_003_manifest.json").write_text(json.dumps(dup))
    bad = subprocess.run([sys.executable, str(VALIDATE)], capture_output=True, text=True, timeout=30, env={"INCIDENTIQ_BENCHMARK_DIR": str(bench), "PATH": "/usr/bin:/bin"})
    assert bad.returncode == 1 and "line 999" in bad.stdout and "also used by" in bad.stdout and "2 problem(s)" in bad.stdout


def test_hook_files_reference_existing_scripts_and_valid_triggers():
    hooks_dir = REPO / ".kiro" / "hooks"
    files = sorted(hooks_dir.glob("*.json"))
    assert {f.stem for f in files} >= {"checks-after-spec-task", "evaluator-change-check", "guard-label-leak", "validate-benchmark-manifests"}
    for f in files:
        spec = json.loads(f.read_text())
        for h in spec["hooks"]:
            assert h["trigger"] in {"PreToolUse", "PostToolUse", "PostTaskExec", "PostFileSave", "PostFileCreate", "SessionStart", "Stop"}
            text = h["action"].get("command", "") + h["action"].get("prompt", "")
            for script in ("scripts/hooks/check.sh", "scripts/hooks/guard_label_leak.py"):
                if script in text:
                    assert (REPO / script).exists()
