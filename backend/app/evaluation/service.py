"""Loads a saved run, its incident evidence and (if any) the private label; computes and stores an evaluation."""
from __future__ import annotations
import json
import os
import uuid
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
    return {r["id"] for r in rows}, {(r["source_alias"], r["source_line"]): r["id"] for r in rows}


def _resolve_label(label: Label, line_map: dict) -> dict:
    def ids(refs):
        out = set()
        for ref in refs:
            if ref not in line_map:
                raise EvaluationError("label_unresolvable", f"Label reference {ref} does not resolve to stored evidence")
            out.add(line_map[ref])
        return out
    return {"expected_outcome": label.expected_outcome, "root_cause": label.root_cause, "supporting": ids(label.supporting),
            "contradicting": ids(label.contradicting), "context": ids(label.context)}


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
    return {**run, "steps": steps}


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


def evaluate_run(run_id: str, cfg: ScoringConfig | None = None) -> dict:
    cfg = cfg or load_scoring_config()
    run = build_run_view(run_id)
    incident_ids, line_map = _incident_evidence(run["incident_id"])
    try:
        label = load_label(run["incident_id"])
    except ManifestError as exc:
        raise EvaluationError("label_invalid", str(exc)) from exc
    resolved = _resolve_label(label, line_map) if label else None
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


def get_evaluation(evaluation_id: str, include_ground_truth: bool = False) -> dict | None:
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
        return strip_label_details(d)
    d["ground_truth"] = {"case_id": label.case_id, "kind": label.kind, "suite": label.suite, "split": label.split,
                                 "dataset": label.provenance.get("dataset"), "expected_outcome": label.expected_outcome,
                                 "root_cause": label.root_cause.text if label.root_cause else None, "label_hash": label.digest,
                                 "note": "Controlled synthetic label; not independently validated production ground truth." if label.kind == "controlled-synthetic" else None}
    return d


def _hide_heldout() -> bool:
    from ..readonly import enabled as read_only
    return read_only() or os.environ.get("INCIDENTIQ_HIDE_HELDOUT_LABELS", "off").lower() in ("on", "1", "true", "yes")


def strip_label_details(d: dict) -> dict:
    """Remove label-derived text (expected outcome, the label's wording in failure messages) from an evaluation that
    is returned without its ground truth. Metric statuses, values and evidence references are kept."""
    for m in d.get("metrics", []):
        m["details"] = {k: v for k, v in (m.get("details") or {}).items() if k not in ("expected", "claimed", "mechanism_groups_missing")}
    for f in d.get("failures", []):
        if f.get("code") == "INSUFFICIENT_EVIDENCE":
            f["message"] = "Run claimed a root cause where the labeled case expects none."
    return d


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
