#!/usr/bin/env python3
"""Kiro PreToolUse hook: block file edits that would give the runtime investigator access to benchmark labels.

Reads the hook payload (JSON) from stdin. If the edit targets backend/app/investigator/ or backend/agent_config/ and
the new content references label sources (manifests, ground truth, the evaluator's label loader, the datasets folder),
exit 2 with the reason on stderr (the edit is blocked). Otherwise exit 0. Unparseable payloads are allowed (exit 0)
so the hook never blocks unrelated work by accident.
"""
from __future__ import annotations
import json
import re
import sys

PROTECTED = re.compile(r"(^|/)backend/(app/investigator|agent_config)/")
FORBIDDEN = [
    (re.compile(r"ground_truth"), "mentions ground_truth"),
    (re.compile(r"_manifest\b|_manifest\.json"), "references a benchmark manifest"),
    (re.compile(r"evaluation[./]labels|load_label|parse_manifest"), "imports the evaluator's label loader"),
    (re.compile(r"from\s+\.\.?evaluation|import\s+app\.evaluation|from\s+app\.evaluation"), "imports the evaluator package"),
    (re.compile(r"datasets/"), "references the datasets folder"),
    (re.compile(r"benchmark_dir|INCIDENTIQ_BENCHMARK_DIR"), "references the benchmark directory"),
]
PATH_KEYS = {"path", "targetfile", "target_file", "file_path", "filepath", "file"}
CONTENT_KEYS = {"text", "newstr", "new_str", "content", "contents"}


def _walk(obj, paths: list[str], contents: list[str]) -> None:
    if isinstance(obj, dict):
        for k, v in obj.items():
            key = k.lower()
            if isinstance(v, str) and key in PATH_KEYS:
                paths.append(v)
            elif isinstance(v, str) and key in CONTENT_KEYS:
                contents.append(v)
            else:
                _walk(v, paths, contents)
    elif isinstance(obj, list):
        for v in obj:
            _walk(v, paths, contents)


def decide(payload: dict) -> str | None:
    paths, contents = [], []
    _walk(payload, paths, contents)
    targets = [p for p in paths if PROTECTED.search(p.replace("\\", "/"))]
    if not targets:
        return None
    for text in contents:
        for pattern, why in FORBIDDEN:
            if pattern.search(text):
                return f"Blocked edit to {targets[0]}: the new content {why}. The runtime investigator must never access benchmark labels (see .kiro/steering/investigator.md)."
    return None


def main() -> int:
    try:
        payload = json.loads(sys.stdin.read() or "{}")
    except json.JSONDecodeError:
        return 0
    reason = decide(payload)
    if reason:
        print(reason, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
