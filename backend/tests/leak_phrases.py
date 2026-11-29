"""Shared outcome-leak vocabulary and builders for the label-isolation tests (Requirements 10.4, 10.13 to 10.20, 10.29).

An "outcome leak" is investigator-, MCP- or API-visible text that tells the reader what a case's Label expects
(a root cause, insufficient evidence, or a healthy/transient system). Fixed failure-code NAMES such as
`INSUFFICIENT_EVIDENCE`, metric ids such as `insufficient_evidence_handling`, the answer status value
`insufficient_evidence` and numeric scores are NOT leaks in the dev suite and are deliberately not matched here:
the patterns use word boundaries and `_` is a word character, so `insufficient_evidence` never matches `\\binsufficient\\b`.

Text that is verbatim evidence content or Investigator-produced answer text is exempt. Callers exempt it by passing
the dictionary keys that hold such text in `skip_keys`; everything else, including dictionary KEYS, is scanned.
Reused by tasks 6.6 and 6.8.
"""
from __future__ import annotations
import re
from typing import Any, Iterable
import pytest
from app.evaluation.labels import RootCauseLabel
from app.evaluation.scoring import load_scoring_config
from app.evaluation.service import compute_evaluation
FORBIDDEN_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = tuple((name, re.compile(rx, re.IGNORECASE)) for name, rx in (
    ("expects", r"\bexpects?\b"),                      # "expects none", "label expects 'healthy'", "does not expect"
    ("expected", r"\bexpected\b"),                     # also catches a dictionary key named "expected"
    ("expected_outcome", r"\bexpected_outcome\b"),
    ("should find no root cause", r"\bshould find no root cause\b"),
    ("no root cause", r"\bno root cause\b"),
    ("no incident", r"\bno incident\b"),
    ("false alarm", r"\bfalse alarm\b"),
    ("healthy", r"\bhealthy\b"),
    ("transient", r"\btransient\b"),
    ("insufficient", r"\binsufficient\b"),             # "insufficient evidence" with a space; the code name has an underscore
    ("label contains", r"\blabel contains\b"),
    ("label does not", r"\blabel does not\b"),
    ("labeled case", r"\blabeled case\b"),
))
def find_leaks(obj: Any, skip_keys: Iterable[str] = (), _path: str = "$") -> list[str]:
    """Return `"<path>: <phrase name>"` for every forbidden phrase in the strings and keys of `obj`."""
    skip = frozenset(skip_keys)
    hits: list[str] = []
    def scan(text: str, path: str) -> None:
        hits.extend(f"{path}: {name}" for name, rx in FORBIDDEN_PATTERNS if rx.search(text))
    if isinstance(obj, str):
        scan(obj, _path)
    elif isinstance(obj, dict):
        for k, v in obj.items():
            if k in skip:
                continue
            scan(str(k), f"{_path}.<key {k!r}>")
            hits.extend(find_leaks(v, skip, f"{_path}.{k}"))
    elif isinstance(obj, (list, tuple)):
        for i, v in enumerate(obj):
            hits.extend(find_leaks(v, skip, f"{_path}[{i}]"))
    return hits
# Metric `criteria` is static, case-independent documentation text; it is never exempt in later tasks unless a task says so.
STATIC_METRIC_TEXT = ("criteria",)
# ---- builders: the raw evaluator output (the shape stored in `evaluations.metrics_json` / `failures_json`) ----
_RC = RootCauseLabel("payment-api connection-pool exhaustion", "payment-api", ("payment service",), (("connection pool", "pool exhaustion"),))
OUTCOMES = ("root_cause", "insufficient_evidence", "healthy")
ANSWER_KINDS = ("diagnosed_match", "diagnosed_wrong", "insufficient", "none")
EVIDENCE_IDS = {"e1", "e2", "e3", "e4"}
def label_for(outcome: str) -> dict:
    root = _RC if outcome == "root_cause" else None
    return {"expected_outcome": outcome, "root_cause": root, "supporting": {"e1", "e2"} if root else set(), "contradicting": {"e4"}, "context": {"e3"}}
def run_view(kind: str) -> dict:
    answers = {
        "diagnosed_match": ("diagnosed", "payment-api connection pool exhaustion"),
        "diagnosed_wrong": ("diagnosed", "the database crashed"),
        "insufficient": ("insufficient_evidence", None),
        "none": None,
    }[kind]
    answer = None if answers is None else {"status": answers[0], "root_cause": answers[1], "root_cause_evidence_ids": ["e1"], "claims": [], "hypotheses": [],
                                          "summary": "", "next_checks": [], "confidence": 0.5}
    step = {"ordinal": 1, "kind": "tool_call", "tool_name": "search_evidence", "arguments_json": "{}", "arguments_hash": "x", "result_json": None, "error": None,
            "returned_evidence_ids": ["e1", "e2"]}
    return {"status": "succeeded", "failure_reason": None, "answer": answer, "steps": [step], "started_at": "2026-01-01T00:00:00+00:00",
            "finished_at": "2026-01-01T00:00:02+00:00", "tokens_in": None, "tokens_out": None}
def raw_evaluation(outcome: str, answer_kind: str) -> dict:
    """Evaluator output exactly as computed (before any read-time sanitizing), wrapped with the evaluation envelope fields."""
    result = compute_evaluation(run_view(answer_kind), EVIDENCE_IDS, label_for(outcome), load_scoring_config())
    return {"id": "eval_test", "run_id": "run_test", "verification_status": "verified", "metrics": result["metrics"], "score": result["score"],
            "failures": result["failures"], "overall_score": result["score"]["overall_score"], "score_cap_applied": result["score"]["score_cap_applied"]}

def failing_first(fixed_in: str):
    """Strict xfail for a test written failing-first in task 6.1. It turns into a hard failure (XPASS) the moment the fix lands,
    so the task that fixes the leak MUST remove this marker. Only AssertionError counts as the expected failure, so an
    import or setup error cannot hide behind it."""
    return pytest.mark.xfail(strict=True, raises=AssertionError, reason=f"task 6.1 failing-first; fixed in 6.2-6.4 (expected fix: task {fixed_in})")
