"""Improvement proposals derived deterministically from saved evaluation failures.

The text comes from fixed templates per failure code (a "templated suggestion"), not from a model. It never contains
ground-truth label text: only failure codes, step ordinals and evidence ids from the evaluation.
"""
from __future__ import annotations
from contextlib import contextmanager
import copy
import json
import re
import uuid
from datetime import datetime, timezone
from ..evaluation import service as evaluation_service
from ..evaluation.labels import load_label
from ..store import connect
from . import versions

GENERATOR_VERSION = "1.0.0"
USER = "local-user"

TEMPLATES: dict[str, dict[str, str]] = {
    "WRONG_ROOT_CAUSE": {
        "weakness": "The diagnosis did not match the labeled root cause.",
        "hypothesis": "The investigator may accept the first plausible explanation without searching for evidence that contradicts it.",
        "change": "Before concluding, require at least one search aimed at evidence that would contradict the leading hypothesis, and require rejected alternatives to be listed with citations.",
    },
    "MISSED_CRITICAL_EVIDENCE": {
        "weakness": "None of the evidence the label marks as supporting was cited for the root cause.",
        "hypothesis": "The investigator may stop after the first error it finds instead of checking each affected service.",
        "change": "Require a service_summary for every service with errors and a get_evidence or search_evidence on its severe events before diagnosing.",
    },
    "UNSUPPORTED_DIAGNOSIS": {
        "weakness": "The diagnosis had no valid citation (ids must exist in the incident and have been returned by a tool in the same run).",
        "hypothesis": "The investigator may cite ids from memory or from summaries instead of from retrieved rows.",
        "change": "Instruct the investigator to cite only ids returned by search_evidence or get_evidence in this run, and to fetch a row with get_evidence before citing it.",
    },
    "INSUFFICIENT_EVIDENCE": {
        "weakness": "The run reported a root cause and was assigned the INSUFFICIENT_EVIDENCE failure code.",
        "hypothesis": "The investigator may treat any error-looking message as a failure and may not consider that the evidence covers only one side of a dependency or that alerts resolved by themselves.",
        "change": "Add explicit criteria for answering insufficient_evidence: no evidence from the suspected component, alerts that resolved without intervention, or only symptoms observed by a single caller.",
    },
    "TOOL_CALL_LOOP": {
        "weakness": "The run repeated identical tool calls.",
        "hypothesis": "The investigator may not track which queries it has already run.",
        "change": "Forbid repeating a tool call with identical arguments, and require changing the query or concluding when a search returns nothing new.",
    },
}


class ProposalError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _labeled_incidents() -> list[str]:
    return labeled_incidents()


def effective_split(suite: str | None, split: str | None) -> str | None:
    """The split a selection uses. The controlled suite with no split means `dev`: held-out cases are selected only by asking for `heldout`."""
    return "dev" if suite == "confirmed" or (suite in ("controlled", "catalog") and split is None) else split
_EXCLUDED: set[str] = set()
@contextmanager
def excluding(ids):
    """While a benchmark pair is being planned and run, these incidents are left out of the catalog test sets. The batch uses it so that an incident the improver
    was shown (a failure it learned from) is not also counted as an unseen test case."""
    global _EXCLUDED
    before, _EXCLUDED = _EXCLUDED, set(ids or ())
    try:
        yield
    finally:
        _EXCLUDED = before


def labeled_incidents(suite: str | None = "controlled", split: str | None = None) -> list[str]:
    """Incidents present in the database that have a manifest in the given suite (None means any) and split.
    The controlled suite without a split selects the dev split only (Requirement 9.5); other suites without a split select every split."""
    split = effective_split(suite, split)
    if suite == "catalog":  # the fixed ten: practice (dev) and unseen (heldout), minus anything excluded for this round
        from .. import catalog
        return catalog.learning_ids(split or "dev", _EXCLUDED)
    if suite == "confirmed":  # the person's own incidents with a confirmed cause: practice cases for them, tested on by every new version
        from .. import confirmed
        return confirmed.incident_ids()
    from ..benchmark_dir import manifest_paths
    from ..evaluation.labels import parse_manifest
    with connect() as conn:
        present = {r["id"] for r in conn.execute("SELECT id FROM incidents")}
    ids = set()
    for m in manifest_paths():
        label = parse_manifest(m)
        if (suite is None or label.suite == suite) and (split is None or label.split == split):
            ids.add(label.incident_id)
    return sorted(ids & present)


def _next_version_name() -> str:
    numbers = [int(m.group(1)) for v in versions.discover() if (m := re.match(r"v(\d+)", v["version"]))]
    return f"v{max(numbers, default=0) + 1}"


def build_body(evaluation: dict, run: dict) -> dict:
    evaluation = evaluation_service.sanitize_evaluation_for_read(evaluation)  # same rules as MCP and the read API; idempotent
    failures = evaluation["failures"]
    known = [f for f in failures if f["code"] in TEMPLATES]
    steps = sorted({s for f in failures for s in f["refs"]["steps"]})
    evidence_ids = sorted({e for f in failures for e in f["refs"]["evidence_ids"]})
    nxt = _next_version_name()
    # The evaluator message is not copied: it can name the label's expected outcome.
    items = [{"failure_code": f["code"], "severity": f["severity"], **TEMPLATES[f["code"]]} for f in sorted(known, key=lambda f: f["code"])]
    codes = sorted({f["code"] for f in failures})
    return {
        "title": f"Address {', '.join(codes)} in investigator {run['agent_config_version']}",
        "kind": "templated suggestion",
        "observed_weakness": [i["weakness"] for i in items],
        "suspected_reason": {"text": [i["hypothesis"] for i in items], "label": "Hypothesis. Not verified."},
        "proposed_change": [i["change"] for i in items],
        "items": items,
        "unhandled_failure_codes": sorted({f["code"] for f in failures if f["code"] not in TEMPLATES}),
        "evidence": {"steps": steps, "evidence_ids": evidence_ids},
        "target_files": [f"backend/agent_config/investigator.{nxt}.json", f"backend/agent_config/investigator.{nxt}.system.md"],
        "suggested_version": nxt,
        "regression_cases": sorted(set([run["incident_id"]] + _labeled_incidents())),
        "verification_status_of_source": evaluation["verification_status"],
    }


def create_from_evaluation(evaluation_id: str, actor: str = USER) -> dict:
    ev = evaluation_service.get_evaluation(evaluation_id)
    if not ev:
        raise ProposalError("not_found", "Evaluation not found")
    if evaluation_service.is_heldout_evaluation(ev):
        raise ProposalError("invalid", "Improvement proposals are not available for held-out cases: the outcome-specific failure details of a held-out evaluation are withheld, so no proposal can be built from it.")
    if not ev["failures"]:
        raise ProposalError("invalid", "This evaluation has no failures; there is nothing to improve from it")
    from .. import runs_store as rs
    run = rs.get_run(ev["run_id"])
    body = build_body(ev, run)  # type: ignore[arg-type]
    pid = f"prop_{uuid.uuid4().hex[:16]}"
    with connect() as conn:
        conn.execute("INSERT INTO improvement_proposals (id, created_at, updated_at, source_run_id, source_evaluation_id, source_agent_version, incident_id, failure_codes, body_json, generator_version, status) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                     (pid, _now(), _now(), run["id"], evaluation_id, run["agent_config_version"], run["incident_id"], json.dumps(sorted({f["code"] for f in ev["failures"]})),  # type: ignore[index]
                      json.dumps(body, sort_keys=True), GENERATOR_VERSION, "pending"))
        conn.execute("INSERT INTO proposal_events (proposal_id, at, kind, actor, data_json) VALUES (?,?,?,?,?)", (pid, _now(), "created", actor, json.dumps({"evaluation_id": evaluation_id})))
    return get(pid)  # type: ignore[return-value]


def sanitize_proposal_for_read(p: dict) -> dict:
    """Stored proposals are append-only. A body written by an older generator may carry outcome-naming template text (for example the
    pre-6.4 INSUFFICIENT_EVIDENCE weakness). Any item text that names an outcome is replaced by the current template text for its failure code,
    and the summary lists are rebuilt from the items. Returns a copy; the stored row is not touched."""
    p = copy.deepcopy(p)
    body = p["body"]
    changed = False
    for item in body.get("items", []):
        for key in ("weakness", "hypothesis", "change"):
            if evaluation_service.mentions_outcome(item.get(key)):
                item[key] = TEMPLATES.get(item.get("failure_code"), {}).get(key, "Text withheld.")
                changed = True
    if changed:
        body["observed_weakness"] = [i["weakness"] for i in body["items"]]
        body["suspected_reason"]["text"] = [i["hypothesis"] for i in body["items"]]
        body["proposed_change"] = [i["change"] for i in body["items"]]
    return p


def _row(r) -> dict:
    d = dict(r)
    d["failure_codes"] = json.loads(d["failure_codes"])
    d["body"] = json.loads(d.pop("body_json"))
    return sanitize_proposal_for_read(d)


def get(pid: str) -> dict | None:
    with connect() as conn:
        r = conn.execute("SELECT * FROM improvement_proposals WHERE id=?", (pid,)).fetchone()
        if not r:
            return None
        events = conn.execute("SELECT at, kind, actor, data_json FROM proposal_events WHERE proposal_id=? ORDER BY id", (pid,)).fetchall()
    d = _row(r)
    d["history"] = [{"at": e["at"], "kind": e["kind"], "actor": e["actor"], "data": json.loads(e["data_json"])} for e in events]
    return d


def list_proposals(status: str | None = None) -> list[dict]:
    sql, params = "SELECT * FROM improvement_proposals", []
    if status:
        sql += " WHERE status=?"
        params.append(status)
    with connect() as conn:
        rows = conn.execute(sql + " ORDER BY created_at DESC, id", params).fetchall()
    return [_row(r) for r in rows]


def transition(pid: str, status: str, *, applied_version: str | None = None, reason: str | None = None, actor: str = USER) -> dict:
    p = get(pid)
    if not p:
        raise ProposalError("not_found", "Proposal not found")
    allowed = {"pending": ("applied", "rejected"), "applied": ("rolled_back",), "rejected": (), "rolled_back": ()}[p["status"]]
    if status not in allowed:
        raise ProposalError("conflict", f"Cannot change a {p['status']} proposal to {status}. Allowed: {', '.join(allowed) or 'none'}")
    reason = (reason or "").strip()[:1000]
    data: dict = {"from": p["status"], "to": status}
    if status == "applied":
        v = versions.get_version(applied_version or "")
        if not v or not v["valid"]:
            raise ProposalError("invalid", "applied_version must name an existing, loadable agent version")
        if applied_version == p["source_agent_version"]:
            raise ProposalError("invalid", "The applied version must differ from the version that produced the failure")
        data["applied_version"] = applied_version
        data["config_hash"] = v["config_hash"]
    if status in ("rejected", "rolled_back"):
        if not reason:
            raise ProposalError("invalid", f"A reason is required to mark a proposal {status}")
        data["reason"] = reason
    with connect() as conn:
        conn.execute("UPDATE improvement_proposals SET status=?, applied_version=COALESCE(?, applied_version), updated_at=? WHERE id=?", (status, applied_version, _now(), pid))
        conn.execute("INSERT INTO proposal_events (proposal_id, at, kind, actor, data_json) VALUES (?,?,?,?,?)", (pid, _now(), status, actor, json.dumps(data, sort_keys=True)))
    return get(pid)  # type: ignore[return-value]


def kiro_task(pid: str) -> str:
    p = get(pid)
    if not p:
        raise ProposalError("not_found", "Proposal not found")
    b = p["body"]
    lines = [f"# Improvement task {p['id']}", "", f"Source: run `{p['source_run_id']}` (agent `{p['source_agent_version']}`), evaluation `{p['source_evaluation_id']}`, incident `{p['incident_id']}`.",
             f"Failure codes: {', '.join(p['failure_codes'])}. Status: {p['status']}. Generator {p['generator_version']} ({b['kind']}).", "", "## Observed weakness"]
    lines += [f"- {w}" for w in b["observed_weakness"]] or ["- (no template for these failure codes)"]
    lines += ["", f"## Suspected reason ({b['suspected_reason']['label']})"] + [f"- {t}" for t in b["suspected_reason"]["text"]]
    lines += ["", "## Proposed behavior change"] + [f"- {c}" for c in b["proposed_change"]]
    lines += ["", "## Evidence", f"- Trace steps: {', '.join('#' + str(s) for s in b['evidence']['steps']) or 'none listed'}",
              f"- Evidence ids: {', '.join(b['evidence']['evidence_ids']) or 'none listed'}", "- Inspect them with the IncidentIQ MCP tools `get_investigation` and `get_evaluation`.",
              "", "## Files to create (do not edit the existing version)"] + [f"- `{f}`" for f in b["target_files"]]
    lines += ["", "## Acceptance criteria",
              f"1. A new version `{b['suggested_version']}` exists, loads, and its prompt change addresses the items above. Runtime config only; do not edit `.kiro/steering/`.",
              "2. The new prompt does not mention benchmark answers, case ids or label text.",
              f"3. Run a benchmark for the active version and for `{b['suggested_version']}` (Improvement screen or `POST /api/benchmarks`).",
              "4. Compare them. Promote only if no case regressed; otherwise keep the active version and record the result.",
              f"5. Regression cases: {', '.join(b['regression_cases'])}.",
              "6. Mark this proposal applied (or rejected with a reason) in the Improvement screen."]
    return "\n".join(lines) + "\n"


def contains_label_text(text: str) -> bool:
    """Used by tests and the MCP server: true if any controlled label's root-cause text appears in `text`."""
    from ..benchmark_dir import manifest_paths
    from ..evaluation.labels import parse_manifest
    for m in manifest_paths():
        label = parse_manifest(m)
        if label.root_cause and label.root_cause.text and label.root_cause.text.lower() in text.lower():
            return True
    return False


__all__ = ["create_from_evaluation", "get", "list_proposals", "transition", "kiro_task", "load_label"]
