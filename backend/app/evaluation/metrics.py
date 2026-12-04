"""Pure, deterministic evaluation metrics. No I/O, no model calls, no clocks.

Inputs are plain dicts built by `service.py`:
  run:       {"status", "failure_reason", "answer": dict | None, "steps": [...], "started_at", "finished_at", "tokens_in", "tokens_out"}
  incident_evidence_ids: set[str]
  label:     None | {"expected_outcome", "root_cause": RootCauseLabel | None, "supporting": set, "contradicting": set, "context": set}
"""
from __future__ import annotations
import hashlib
import json
import re
from datetime import datetime
from typing import Any

ALLOWED_TOOLS = frozenset({"search_evidence", "get_evidence", "list_services", "service_summary"})
NEGATIONS = ("not", "no", "never", "isn't", "wasn't", "aren't", "weren't", "ruled out", "rule out", "rather than", "instead of", "n't")
TRAILING_NEGATIONS = ("ruled out", "excluded", "not the cause", "was not", "is not")
NEGATION_WINDOW = 40
TRAILING_WINDOW = 30

PASS, FAIL, UNVERIFIED, NA = "pass", "fail", "unverified", "not_applicable"

# Fixed, outcome-neutral text. Metric details and failure messages must never name or imply what the label expects:
# that value belongs to the ground-truth path only (Requirements 10.4, 10.13).
NOT_SCORED_NOTE = "This metric was not scored for this evaluation."
NOT_DIAGNOSED_NOTE = "The run reported insufficient_evidence instead of a diagnosis."
INSUFFICIENT_EVIDENCE_MESSAGE = "Failure code INSUFFICIENT_EVIDENCE: the run reported a root cause."
# Criteria text is served with every evaluation of every case, so it describes the check in general terms only (Requirement 10.4).
INSUFFICIENT_EVIDENCE_CRITERIA = "Checks that the run does not claim a root cause when the case's evidence does not support one."


def metric(metric_id: str, status: str, criteria: str, value: float | None = None, details: dict | None = None,
           steps: list[int] | None = None, evidence_ids: list[str] | None = None) -> dict:
    return {"id": metric_id, "status": status, "value": None if value is None else round(value, 4), "criteria": criteria,
            "details": details or {}, "refs": {"steps": sorted(steps or []), "evidence_ids": sorted(set(evidence_ids or []))}}


def failure(code: str, severity: str, message: str, steps: list[int] | None = None, evidence_ids: list[str] | None = None) -> dict:
    return {"code": code, "severity": severity, "message": message, "refs": {"steps": sorted(steps or []), "evidence_ids": sorted(set(evidence_ids or []))}}


# ---------- root-cause matching ----------

def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[-_]", " ", text.casefold())).strip()


def _non_negated_positions(sentence: str, keyword: str) -> bool:
    start = 0
    while True:
        idx = sentence.find(keyword, start)
        if idx < 0:
            return False
        window = sentence[max(0, idx - NEGATION_WINDOW):idx]
        negated = any(re.search(rf"(?<![a-z']){re.escape(n)}(?![a-z])" if n != "n't" else r"n't", window) for n in NEGATIONS)
        trailing = sentence[idx + len(keyword): idx + len(keyword) + TRAILING_WINDOW]
        negated = negated or any(t in trailing for t in TRAILING_NEGATIONS)
        if not negated:
            return True
        start = idx + len(keyword)


def match_root_cause(text: str | None, label) -> tuple[bool, dict]:
    """Keyword matching policy (see docs/EVALUATION.md). Not a semantic judgment."""
    if not text or not text.strip():
        return False, {"reason": "empty root cause"}
    sentences = [_norm(s) for s in re.split(r"[.;!?\n]+", text) if s.strip()]
    components = [_norm(label.component)] + [_norm(a) for a in label.aliases]
    if getattr(label, "match_policy", "keywords") == "component_only":
        # Dataset labels a component but no mechanism: the component (or alias) must be named outside a negation.
        hit = next((c for c in components if any(_non_negated_positions(s, c) for s in sentences)), None)
        return hit is not None, {"policy": "component_only", "component_matched": hit}
    component_hit = next((c for c in components if any(c in s for s in sentences)), None)
    groups_hit, groups_missing = [], []
    for group in label.mechanism_groups:
        hit = next((k for k in group if any(_non_negated_positions(s, _norm(k)) for s in sentences)), None)
        (groups_hit if hit else groups_missing).append(hit or list(group))
    matched = component_hit is not None and not groups_missing
    return matched, {"component_matched": component_hit, "mechanism_groups_matched": groups_hit, "mechanism_groups_missing": groups_missing}


# ---------- helpers ----------

def _tool_steps(run: dict) -> list[dict]:
    return [s for s in run["steps"] if s["kind"] == "tool_call"]


def _citations(answer: dict) -> list[tuple[str, str]]:
    pairs = [("root_cause", e) for e in answer.get("root_cause_evidence_ids", [])]
    pairs += [(f"hypothesis:{i}", e) for i, h in enumerate(answer.get("hypotheses", [])) for e in h.get("evidence_ids", [])]
    pairs += [(f"claim:{i}", e) for i, c in enumerate(answer.get("claims", [])) for e in c.get("evidence_ids", [])]
    return pairs


def retrieved_ids(run: dict) -> set[str]:
    out: set[str] = set()
    for s in _tool_steps(run):
        out.update(s["returned_evidence_ids"])
    return out


ABSENCE_PREFIX = "srch_"  # the record of a search that found nothing (see evidence_repo.record_empty_search)
def is_absence(evidence_id: str) -> bool:
    return evidence_id.startswith(ABSENCE_PREFIX)
def valid_citation(evidence_id: str, incident_ids: set[str], retrieved: set[str]) -> tuple[bool, str | None]:
    if evidence_id not in incident_ids:
        return False, "not_in_incident"
    if evidence_id not in retrieved:
        return False, "not_retrieved_in_run"
    return True, None


# ---------- metrics ----------

def root_cause_accuracy(run, label, incident_ids, retrieved) -> tuple[dict, list[dict]]:
    crit = "Diagnosed root cause matches the label under the documented keyword policy. Unlabeled incidents are never scored."
    if label is None:
        return metric("root_cause_accuracy", UNVERIFIED, crit, details={"note": "No ground truth for this incident; accuracy is unverified."}), []
    answer = run["answer"]
    if answer is None:
        return metric("root_cause_accuracy", NA, crit, details={"note": "Run produced no answer."}), []
    if label["expected_outcome"] != "root_cause":
        return metric("root_cause_accuracy", NA, crit, details={"note": NOT_SCORED_NOTE}), []
    if answer["status"] != "diagnosed":
        return metric("root_cause_accuracy", FAIL, crit, 0.0, {"note": NOT_DIAGNOSED_NOTE}), []
    matched, detail = match_root_cause(answer.get("root_cause"), label["root_cause"])
    if matched:
        return metric("root_cause_accuracy", PASS, crit, 1.0, detail, evidence_ids=answer.get("root_cause_evidence_ids", [])), []
    fails = [failure("WRONG_ROOT_CAUSE", "critical", "Diagnosed root cause does not match the label.", evidence_ids=answer.get("root_cause_evidence_ids", []))]
    return metric("root_cause_accuracy", FAIL, crit, 0.0, detail, evidence_ids=answer.get("root_cause_evidence_ids", [])), fails


def citation_integrity(run, label, incident_ids, retrieved) -> tuple[dict, list[dict]]:
    crit = "Every cited evidence id exists in the incident and was returned by a tool call in the same run."
    answer = run["answer"]
    if answer is None:
        return metric("citation_integrity", NA, crit, details={"note": "Run produced no answer."}), []
    cites = _citations(answer)
    if not cites:
        if answer["status"] == "diagnosed":
            return metric("citation_integrity", FAIL, crit, 0.0, {"note": "Diagnosis cites no evidence.", "total": 0}), []
        return metric("citation_integrity", NA, crit, details={"note": "No citations were made."}), []
    bad = []
    for ref, eid in cites:
        ok, reason = valid_citation(eid, incident_ids, retrieved)
        if not ok:
            bad.append({"ref": ref, "evidence_id": eid, "reason": reason})
    value = (len(cites) - len(bad)) / len(cites)
    return metric("citation_integrity", FAIL if bad else PASS, crit, value, {"total": len(cites), "invalid": bad}, evidence_ids=[b["evidence_id"] for b in bad]), []


def _valid_root_ids(answer, incident_ids, retrieved) -> list[str]:
    """A cause rests on something that was observed. A search that found nothing can back a claim that something is missing, never the cause itself."""
    return [e for e in answer.get("root_cause_evidence_ids", []) if valid_citation(e, incident_ids, retrieved)[0] and not is_absence(e)]


def unsupported_diagnosis_failure(run, incident_ids, retrieved) -> list[dict]:
    answer = run["answer"]
    if answer and answer["status"] == "diagnosed" and not _valid_root_ids(answer, incident_ids, retrieved):
        return [failure("UNSUPPORTED_DIAGNOSIS", "critical", "Diagnosis has no valid supporting citation.", evidence_ids=answer.get("root_cause_evidence_ids", []))]
    return []


def evidence_support(run, label, incident_ids, retrieved, min_recall: float) -> tuple[dict, list[dict]]:
    crit = f"Valid root-cause citations cover at least {min_recall:.0%} of labeled supporting evidence and none of the cited evidence is labeled contradicting."
    answer = run["answer"]
    if label is None or answer is None or label["expected_outcome"] != "root_cause" or answer["status"] != "diagnosed":
        note = "No label." if label is None else "No diagnosis to check against the label."
        return metric("evidence_support", NA, crit, details={"note": note}), []
    cited = set(_valid_root_ids(answer, incident_ids, retrieved))
    supporting, contradicting = label["supporting"], label["contradicting"]
    if not supporting:
        return metric("evidence_support", NA, crit, details={"note": "The label defines no supporting evidence for this case."}), []
    hit = cited & supporting
    recall = len(hit) / len(supporting) if supporting else 0.0
    contra = cited & contradicting
    ok = recall >= min_recall and not contra
    details = {"supporting_total": len(supporting), "supporting_cited": sorted(hit), "contradicting_cited_as_support": sorted(contra)}
    fails = []
    if not hit:
        fails.append(failure("MISSED_CRITICAL_EVIDENCE", "high", "Root-cause citations include none of the labeled supporting evidence.", evidence_ids=list(cited)))
    return metric("evidence_support", PASS if ok else FAIL, crit, recall, details, evidence_ids=list(cited)), fails


def unsupported_claim_rate(run, label, incident_ids, retrieved) -> tuple[dict, list[dict]]:
    crit = ("Share of claims (root cause, claims, supported hypotheses) that have at least one valid citation: an id in the incident that a tool returned in this run. "
            "A recorded connection counts too: the component lookup returns the dataset's graph edges as evidence ids, so a claim about what is connected can cite the edge it looked up. "
            "A search that found nothing counts for a claim that something does not exist, but never for the cause itself. All must be supported to pass.")
    answer = run["answer"]
    if answer is None:
        return metric("unsupported_claim_rate", NA, crit, details={"note": "Run produced no answer."}), []
    items = []
    if answer["status"] == "diagnosed":
        items.append(("root_cause", answer.get("root_cause_evidence_ids", [])))
    items += [(f"claim:{i}", c.get("evidence_ids", [])) for i, c in enumerate(answer.get("claims", []))]
    items += [(f"hypothesis:{i}", h.get("evidence_ids", [])) for i, h in enumerate(answer.get("hypotheses", [])) if h.get("stance") == "supported"]
    if not items:
        return metric("unsupported_claim_rate", NA, crit, details={"note": "No claims to check."}), []
    positive = {"root_cause"} | {ref for ref, _ in items if ref.startswith("hypothesis:")}  # a cause and a supported hypothesis need an observation; a claim may rest on an absence
    unsupported = [ref for ref, ids in items if not any(valid_citation(e, incident_ids, retrieved)[0] and not (ref in positive and is_absence(e)) for e in ids)]
    value = 1 - len(unsupported) / len(items)
    return metric("unsupported_claim_rate", FAIL if unsupported else PASS, crit, value, {"claims_checked": len(items), "unsupported": unsupported}), []


def _args_key(step: dict) -> str:
    try:
        args = json.loads(step["arguments_json"]) if step["arguments_json"] else None
    except json.JSONDecodeError:
        args = step["arguments_json"]
    canonical = json.dumps(args, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(f"{step['tool_name']}|{canonical}".encode("utf-8")).hexdigest()


def loop_detection(run, label, incident_ids, retrieved) -> tuple[dict, list[dict]]:
    crit = "No tool call repeats an earlier call with identical tool name and canonical arguments."
    steps = _tool_steps(run)
    if not steps:
        return metric("loop_detection", NA, crit, details={"note": "No tool calls were made."}), []
    seen: dict[str, list[int]] = {}
    for s in steps:
        seen.setdefault(_args_key(s), []).append(s["ordinal"])
    repeats = {k: v for k, v in seen.items() if len(v) > 1}
    repeat_steps = sorted(o for v in repeats.values() for o in v[1:])
    value = 1 - len(repeat_steps) / len(steps)
    groups = [{"tool": next(s["tool_name"] for s in steps if s["ordinal"] == v[0]), "ordinals": v} for v in repeats.values()]
    fails = [failure("TOOL_CALL_LOOP", "medium", f"{len(repeat_steps)} repeated identical tool call(s).", steps=repeat_steps)] if repeats else []
    return metric("loop_detection", FAIL if repeats else PASS, crit, value, {"total_calls": len(steps), "repeated_calls": len(repeat_steps), "groups": groups}, steps=repeat_steps), fails


def _tool_policy(run) -> tuple[frozenset, dict]:
    """The tools this run may call. The run view carries the tool list of the agent version that produced the run (resolved by `service.py`, which does the file I/O);
    this function only reads it. Anything missing or malformed falls back to the default allowlist, which is the strict choice."""
    tools = run.get("permitted_tools")
    base = {"agent_config_version": run.get("agent_config_version"), "agent_config_hash": run.get("agent_config_hash")}
    if isinstance(tools, (list, tuple, set, frozenset)) and all(isinstance(t, str) and t for t in tools):
        return frozenset(tools), {"source": "agent_config", **base, "permitted_tools": sorted(set(tools))}
    reason = run.get("permitted_tools_reason") or "no tool list was recorded for this run"
    return ALLOWED_TOOLS, {"source": "fallback_default_allowlist", **base, "permitted_tools": sorted(ALLOWED_TOOLS), "fallback_reason": reason}
def tool_use_correctness(run, label, incident_ids, retrieved) -> tuple[dict, list[dict]]:
    crit = "Every tool call names a tool permitted for the agent version that produced the run and succeeds (valid arguments, no error)."
    steps = _tool_steps(run)
    if not steps:
        return metric("tool_use_correctness", NA, crit, details={"note": "No tool calls were made."}), []
    permitted, policy = _tool_policy(run)
    problems = []
    for s in steps:
        if s["tool_name"] not in permitted:
            problems.append({"step": s["ordinal"], "problem": "disallowed_tool", "tool": s["tool_name"]})
        elif s["error"]:
            problems.append({"step": s["ordinal"], "problem": "tool_error", "message": s["error"]})
    value = 1 - len(problems) / len(steps)
    details = {"total_calls": len(steps), "problems": problems, "tool_policy": policy}
    if policy["source"] != "agent_config":
        details["note"] = f"The agent version's tool list could not be used ({policy['fallback_reason']}); the default four-tool allowlist was applied."
    return metric("tool_use_correctness", FAIL if problems else PASS, crit, value, details, steps=[p["step"] for p in problems]), []
def insufficient_evidence_handling(run, label, incident_ids, retrieved) -> tuple[dict, list[dict]]:
    crit = INSUFFICIENT_EVIDENCE_CRITERIA
    answer = run["answer"]
    if label is None or label["expected_outcome"] == "root_cause":
        return metric("insufficient_evidence_handling", NA, crit, details={"note": NOT_SCORED_NOTE}), []
    if answer is None:
        return metric("insufficient_evidence_handling", NA, crit, details={"note": "Run produced no answer."}), []
    if answer["status"] == "insufficient_evidence":
        return metric("insufficient_evidence_handling", PASS, crit, 1.0, {"answer_status": answer["status"]}), []
    fails = [failure("INSUFFICIENT_EVIDENCE", "critical", INSUFFICIENT_EVIDENCE_MESSAGE, evidence_ids=answer.get("root_cause_evidence_ids", []))]
    return metric("insufficient_evidence_handling", FAIL, crit, 0.0, {"claimed": answer.get("root_cause")}), fails


def execution_cost(run, label, incident_ids, retrieved) -> tuple[dict, list[dict]]:
    crit = "Reported only. Not scored in M1."
    duration = None
    if run.get("started_at") and run.get("finished_at"):
        duration = round((datetime.fromisoformat(run["finished_at"]) - datetime.fromisoformat(run["started_at"])).total_seconds(), 3)
    details = {"reported_only": True, "duration_seconds": duration, "steps": len(run["steps"]), "tool_calls": len(_tool_steps(run)),
               "tokens_in": run.get("tokens_in"), "tokens_out": run.get("tokens_out")}
    return metric("execution_cost", NA, crit, details=details), []


def placeholders() -> list[dict]:
    return [metric("investigation_coverage", NA, "Not implemented in M1.", details={"note": "Requires a coverage model; not computed."}),
            metric("hypothesis_quality", NA, "Not implemented in M1.", details={"note": "Requires judged assessment; not computed."})]
