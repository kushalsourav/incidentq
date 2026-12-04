"""Loads a saved run, its incident evidence and (if any) the private label; computes and stores an evaluation."""
from __future__ import annotations
import copy
import hashlib
import json
import os
import re
import uuid
from pathlib import Path
from .. import runs_store as rs
from ..store import connect
from . import metrics as M
from .labels import Label, ManifestError, load_label
from .scoring import EVALUATOR_VERSION, ScoringConfig, compute_overall, load_scoring_config


class EvaluationError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _incident_evidence(incident_id: str) -> tuple[set[str], dict[tuple[str, int], str]]:
    with connect() as conn:
        rows = conn.execute("SELECT id, source_alias, source_line FROM evidence WHERE incident_id=?", (incident_id,)).fetchall()
        searches = conn.execute("SELECT id FROM search_records WHERE incident_id=?", (incident_id,)).fetchall()  # searches that found nothing: citable, never a label target
    return {r["id"] for r in rows} | {r["id"] for r in searches}, {(r["source_alias"], r["source_line"]): r["id"] for r in rows}


def _resolve_label(label: Label, line_map: dict, partial: bool = False) -> dict:
    """`partial`: the incident is a live replay that stopped before all of its data had streamed. A label line that never arrived cannot be cited by anyone, so it is left out of the
    evidence the answer is checked against, instead of failing the evaluation. On a stored incident every reference must resolve."""
    def ids(refs):
        out = set()
        for ref in refs:
            if ref not in line_map and partial:
                continue
            if ref not in line_map:
                raise EvaluationError("label_unresolvable", f"Label reference {ref} does not resolve to stored evidence")
            out.add(line_map[ref])
        return out
    return {"expected_outcome": label.expected_outcome, "root_cause": label.root_cause, "supporting": ids(label.supporting),
            "contradicting": ids(label.contradicting), "context": ids(label.context)}


AGENT_CONFIG_DIR = Path(__file__).resolve().parents[2] / "agent_config"
_VERSION_NAME = re.compile(r"[A-Za-z0-9_-]+")
def resolve_permitted_tools(version: object, stored_hash: object, config_dir: Path | None = None) -> dict:
    """The tool list of the agent version that produced a run, read from `investigator.<version>.json` ("tools").
    The file must still be the one the run used: its SHA-256 has to equal the hash stored on the run. If the version name is unsafe, the file is unreadable or
    changed, or "tools" is missing or malformed, `permitted_tools` is None with a reason, and the metric falls back to its default allowlist."""
    def fallback(reason: str) -> dict:
        return {"permitted_tools": None, "permitted_tools_reason": reason}
    if not isinstance(version, str) or not _VERSION_NAME.fullmatch(version):
        return fallback("the run has no usable agent config version")
    if not isinstance(stored_hash, str) or not stored_hash:
        return fallback("the run has no stored agent config hash to check the config file against")
    try:
        raw_bytes = ((config_dir or AGENT_CONFIG_DIR) / f"investigator.{version}.json").read_bytes()
        raw = json.loads(raw_bytes)
    except (OSError, ValueError):
        return fallback(f"the config for agent version {version} could not be read")
    if hashlib.sha256(raw_bytes).hexdigest() != stored_hash:
        return fallback(f"the config file for agent version {version} no longer matches the hash stored on the run")
    tools = raw.get("tools") if isinstance(raw, dict) else None
    if not isinstance(tools, list) or not all(isinstance(t, str) and t for t in tools):
        return fallback(f"the config for agent version {version} has no valid tools list")
    return {"permitted_tools": sorted(set(tools)), "permitted_tools_reason": None}
def build_run_view(run_id: str) -> dict:
    run = rs.get_run(run_id)
    if run is None:
        raise EvaluationError("run_not_found", "Run not found")
    if run["status"] not in rs.TERMINAL:
        raise EvaluationError("run_not_terminal", f"Run is {run['status']}; evaluate after it finishes")
    steps = rs.list_steps(run_id)
    answer_json = json.dumps(run["answer"], sort_keys=True, ensure_ascii=False) if run["answer"] is not None else None
    if run["content_hash"] != rs._content_hash(steps, answer_json, run["status"]):
        raise EvaluationError("run_integrity", "Stored run does not match its recorded content hash")
    return {**run, "steps": steps, **resolve_permitted_tools(run.get("agent_config_version"), run.get("agent_config_hash"))}


def compute_evaluation(run: dict, incident_ids: set[str], label: dict | None, cfg: ScoringConfig) -> dict:
    """Pure given its inputs: the same run view, evidence ids, label and config always give the same result."""
    retrieved = M.retrieved_ids(run)
    results: list[dict] = []
    failures: list[dict] = []

    def add(pair):
        results.append(pair[0])
        failures.extend(pair[1])

    add(M.root_cause_accuracy(run, label, incident_ids, retrieved))
    add(M.citation_integrity(run, label, incident_ids, retrieved))
    add(M.evidence_support(run, label, incident_ids, retrieved, cfg.evidence_support_min_recall))
    add(M.unsupported_claim_rate(run, label, incident_ids, retrieved))
    add(M.loop_detection(run, label, incident_ids, retrieved))
    add(M.tool_use_correctness(run, label, incident_ids, retrieved))
    add(M.insufficient_evidence_handling(run, label, incident_ids, retrieved))
    add(M.execution_cost(run, label, incident_ids, retrieved))
    results.extend(M.placeholders())
    failures.extend(M.unsupported_diagnosis_failure(run, incident_ids, retrieved))
    failures.sort(key=lambda f: (f["code"], f["refs"]["steps"], f["refs"]["evidence_ids"]))
    score = compute_overall(results, failures, run["answer"] is not None, label is not None, cfg)
    return {"metrics": results, "failures": failures, "score": score}


def stale_runs() -> list[str]:
    """Runs whose newest evaluation was made by an older referee or older scoring rules than the ones in use now."""
    cfg = load_scoring_config()
    with connect() as conn:
        rows = conn.execute("SELECT e.run_id, e.evaluator_version, e.scoring_config_hash, e.created_at FROM evaluations e ORDER BY e.created_at").fetchall()
    newest: dict[str, tuple] = {}
    for r in rows:
        newest[r["run_id"]] = (r["evaluator_version"], r["scoring_config_hash"])
    return sorted(run for run, (version, digest) in newest.items() if version != EVALUATOR_VERSION or digest != cfg.config_hash)
def rescore_stale(limit: int = 60) -> dict:
    """A one-off action: scores each stale run again with the referee in use now (a new evaluation; the old one stays on record). Returns what was done, never labels."""
    done, failed = [], []
    for run_id in stale_runs()[:limit]:
        try:
            done.append(evaluate_run(run_id)["id"])
        except EvaluationError as exc:
            failed.append({"run_id": run_id, "code": getattr(exc, "code", "error")})
    return {"rescored": len(done), "evaluations": done, "failed": failed, "still_stale": max(0, len(stale_runs()))}
def evaluate_run(run_id: str, cfg: ScoringConfig | None = None) -> dict:
    cfg = cfg or load_scoring_config()
    run = build_run_view(run_id)
    incident_ids, line_map = _incident_evidence(run["incident_id"])
    try:
        label = load_label(run["incident_id"])
    except ManifestError as exc:
        raise EvaluationError("label_invalid", str(exc)) from exc
    from ..store import get_incident
    live_copy = bool(((get_incident(run["incident_id"]) or {}).get("provenance") or {}).get("live_replay"))
    resolved = _resolve_label(label, line_map, partial=live_copy) if label else None
    result = compute_evaluation(run, incident_ids, resolved, cfg)
    eval_id = f"eval_{uuid.uuid4().hex[:16]}"
    verification = "verified" if label else "unverified"
    stored = rs.get_run(run_id) or {}  # provider and exact model id are copied onto the evaluation record
    with connect() as conn:
        conn.execute(
            "INSERT INTO evaluations (id, run_id, created_at, evaluator_version, scoring_config_version, scoring_config_hash, run_content_hash, verification_status, label_hash, overall_score, score_cap_applied, metrics_json, failures_json, provider, model_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (eval_id, run_id, rs.now(), EVALUATOR_VERSION, cfg.version, cfg.config_hash, run["content_hash"], verification, label.digest if label else None,
             result["score"]["overall_score"], 1 if result["score"]["score_cap_applied"] else 0,
             json.dumps({"metrics": result["metrics"], "score": result["score"]}, sort_keys=True), json.dumps(result["failures"], sort_keys=True),
             stored.get("provider"), stored.get("model_id")))
    return get_evaluation(eval_id)  # type: ignore[return-value]


def _row(row) -> dict:
    d = dict(row)
    body = json.loads(d.pop("metrics_json"))
    d["metrics"], d["score"] = body["metrics"], body["score"]
    d["failures"] = json.loads(d.pop("failures_json"))
    d["score_cap_applied"] = bool(d["score_cap_applied"])
    return d


def get_evaluation(evaluation_id: str, include_ground_truth: bool = False, *, withhold_heldout_outcomes: bool = True) -> dict | None:
    """`withhold_heldout_outcomes=False` is for internal comparison code that must read the stored metrics; it never reaches MCP or the read API."""
    with connect() as conn:
        row = conn.execute("SELECT * FROM evaluations WHERE id=?", (evaluation_id,)).fetchone()
        if not row:
            return None
        run_row = conn.execute("SELECT incident_id, agent_config_version FROM investigation_runs WHERE id=?", (row["run_id"],)).fetchone()
    d = _row(row)
    d["incident_id"], d["agent_config_version"] = run_row["incident_id"], run_row["agent_config_version"]
    label = load_label(d["incident_id"]) if include_ground_truth and d["verification_status"] == "verified" else None
    if label and label.split == "heldout" and _hide_heldout():
        d["ground_truth_withheld"] = "Held-out benchmark label withheld on this instance (it would reveal the answer for an unseen case)."
        label = None
    if label is None:
        return sanitize_evaluation_for_read(d, heldout=withhold_heldout_outcomes and is_heldout_evaluation(d))
    d["ground_truth"] = {"case_id": label.case_id, "kind": label.kind, "suite": label.suite, "split": label.split,
                                 "dataset": label.provenance.get("dataset"), "expected_outcome": label.expected_outcome,
                                 "root_cause": label.root_cause.text if label.root_cause else None, "label_hash": label.digest,
                                 "note": "Controlled synthetic label; not independently validated production ground truth." if label.kind == "controlled-synthetic" else None}
    return d


def is_heldout_incident(incident_id: str, verified: bool = True) -> bool:
    """True when the incident's label is in the held-out split. Fails closed: a verified evaluation whose label cannot be loaded is treated as held-out."""
    if not verified:
        return False
    try:
        label = load_label(incident_id)
    except ManifestError:
        return True
    return label is not None and label.split == "heldout"


def is_heldout_evaluation(d: dict) -> bool:
    return is_heldout_incident(d["incident_id"], d.get("verification_status") == "verified") if d.get("incident_id") else False


def _hide_heldout() -> bool:
    from ..judge import enabled as judge_mode
    from ..readonly import enabled as read_only
    return read_only() or judge_mode() or os.environ.get("INCIDENTIQ_HIDE_HELDOUT_LABELS", "off").lower() in ("on", "1", "true", "yes")


# Statuses and failure codes that can only occur for some expected outcomes. Serving them for a held-out case would reveal the outcome.
OUTCOME_SPECIFIC_METRICS = frozenset({"root_cause_accuracy", "evidence_support", "insufficient_evidence_handling"})
OUTCOME_SPECIFIC_CODES = frozenset({"INSUFFICIENT_EVIDENCE", "WRONG_ROOT_CAUSE", "MISSED_CRITICAL_EVIDENCE"})
WITHHELD = "withheld"
_CAP_NOTE_CODES = re.compile(r"critical failure\(s\): ([A-Z_, ]+)\.$")


def _redact_cap_note(note: str) -> str:
    """The score note of a capped score lists the critical failure codes; drop the outcome-specific ones."""
    m = _CAP_NOTE_CODES.search(note)
    if not m:
        return note
    kept = [c for c in m.group(1).split(", ") if c not in OUTCOME_SPECIFIC_CODES]
    return note[:m.start()] + (f"critical failure(s): {', '.join(kept)}." if kept else "a critical failure.")


# Phrases that tell a reader what a case's label expects (a root cause, insufficient evidence, a healthy or transient system). Failure code names
# such as INSUFFICIENT_EVIDENCE and metric ids are not matched: `_` is a word character, so `\binsufficient\b` does not match `insufficient_evidence`.
# This is the production twin of the vocabulary in tests/leak_phrases.py.
OUTCOME_TEXT = re.compile("|".join((
    r"\bexpects?\b", r"\bexpected\b", r"\bexpected_outcome\b", r"\bshould find no root cause\b", r"\bno root cause\b", r"\bno incident\b",
    r"\bfalse alarm\b", r"\bhealthy\b", r"\btransient\b", r"\binsufficient\b", r"\blabel contains\b", r"\blabel does not\b", r"\blabeled case\b")), re.IGNORECASE)
DROPPED_DETAIL_KEYS = ("expected", "claimed", "mechanism_groups_missing")
NEUTRAL_CRITERIA = {"insufficient_evidence_handling": M.INSUFFICIENT_EVIDENCE_CRITERIA}


def mentions_outcome(text: object) -> bool:
    """True when `text` is a string that names or implies the outcome a label expects."""
    return isinstance(text, str) and OUTCOME_TEXT.search(text) is not None


def _neutral_note(metric_id: str, status: str) -> str:
    """The fixed replacement for an outcome-naming note, chosen by metric id and status so that old-shape and new-shape rows give the same text."""
    return M.NOT_DIAGNOSED_NOTE if (metric_id, status) == ("root_cause_accuracy", M.FAIL) else M.NOT_SCORED_NOTE


def sanitize_evaluation_for_read(d: dict, heldout: bool = False) -> dict:
    """The one place where an evaluation is made safe to serve WITHOUT its ground truth (MCP, the read API, proposals). Returns a sanitized copy.
    The stored row, its hashes and its scores are never touched; stored rows written before task 6.2 keep their old text and are cleaned here.

    Rules, all keyed by metric id and status so that old-shape and new-shape rows give the same output:
      1. `ground_truth` is removed; metric detail keys `expected`, `claimed` and `mechanism_groups_missing` are dropped (label or run text).
      2. A metric `note` that names or implies an expected outcome is replaced: root_cause_accuracy FAIL -> NOT_DIAGNOSED_NOTE, otherwise NOT_SCORED_NOTE.
      3. Metric `criteria` that name an outcome are replaced by the current neutral criteria of that metric.
      4. The INSUFFICIENT_EVIDENCE failure message is replaced by the fixed neutral message; any other failure message that names an outcome becomes
         "Failure code <CODE>.".
      5. Held-out cases (`heldout=True`): outcome-specific metrics, failure codes, scored-metric ids and cap-note codes are withheld too (Requirement 10.29).
    Failure codes, statuses, numeric values, the score, the cap flag, evidence references and hashes are kept for dev cases."""
    d = copy.deepcopy(d)
    d.pop("ground_truth", None)
    for m in d.get("metrics", []):
        details = {k: v for k, v in (m.get("details") or {}).items() if k not in DROPPED_DETAIL_KEYS}
        if mentions_outcome(details.get("note")):
            details["note"] = _neutral_note(m.get("id", ""), m.get("status", ""))
        m["details"] = details
        if mentions_outcome(m.get("criteria")):
            m["criteria"] = NEUTRAL_CRITERIA.get(m.get("id"), "Criteria text withheld.")
        if heldout and m.get("id") in OUTCOME_SPECIFIC_METRICS:
            m.update({"status": WITHHELD, "value": None, "details": {"note": "Withheld for a held-out case."}, "refs": {"steps": [], "evidence_ids": []}})
    for f in d.get("failures", []):
        if f.get("code") == "INSUFFICIENT_EVIDENCE":
            f["message"] = M.INSUFFICIENT_EVIDENCE_MESSAGE
        elif mentions_outcome(f.get("message")):
            f["message"] = f"Failure code {f.get('code')}."
    if heldout:
        d["failures"] = [f for f in d.get("failures", []) if f.get("code") not in OUTCOME_SPECIFIC_CODES]
        score = d.get("score")
        if isinstance(score, dict):
            score["scored_metrics"] = [i for i in score.get("scored_metrics", []) if i not in OUTCOME_SPECIFIC_METRICS]
            score["score_note"] = _redact_cap_note(score.get("score_note", ""))
    return d


def strip_label_details(d: dict, heldout: bool = False) -> dict:
    """Kept for existing callers; see `sanitize_evaluation_for_read`."""
    return sanitize_evaluation_for_read(d, heldout)


def list_evaluations(run_id: str) -> list[dict]:
    with connect() as conn:
        ids = [r["id"] for r in conn.execute("SELECT id FROM evaluations WHERE run_id=? ORDER BY created_at DESC, id", (run_id,))]
    return [get_evaluation(i) for i in ids]  # type: ignore[misc]


def latest_summary(run_id: str) -> dict | None:
    items = list_evaluations(run_id)
    if not items:
        return None
    e = items[0]
    return {"id": e["id"], "overall_score": e["overall_score"], "verification_status": e["verification_status"], "created_at": e["created_at"],
            "failures": [f["code"] for f in e["failures"]]}
