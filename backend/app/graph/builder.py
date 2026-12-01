"""Pure evidence-graph construction. No I/O, no clock, no labels.

Epistemic classes: observed (stated by a stored record), correlated (deterministic M2 correlation, not causal),
inferred (AI investigator claim), verified (diagnosis whose labeled evaluation passed root-cause accuracy).
There is deliberately no "causes" relation: temporal order never becomes a causal edge.
"""
from __future__ import annotations
from typing import Any

LEVEL_RANK = {"FATAL": 5, "CRITICAL": 4, "ERROR": 3, "WARN": 2, "WARNING": 2, "INFO": 1, "DEBUG": 0}
MIN_LEVEL = {"INFO": 1, "WARN": 2, "ERROR": 3}
LEGEND = {
    "observed": "Stated directly by a stored record (evidence row, trace span, rule citation).",
    "correlated": "Grouped by deterministic correlation (time proximity or shared id). Not evidence of causation.",
    "inferred": "Claimed by the AI investigator. A model claim, not a fact.",
    "verified": "Diagnosis matched a labeled ground truth in a saved evaluation (controlled synthetic labels in this build).",
}
BANNER = "Correlation and temporal order do not establish causation. Links marked inferred are AI claims; verified means a saved evaluation matched a label."
RELATIONS = ("emitted_by", "cites", "groups", "co_occurs", "calls", "supports", "contradicts", "proposes")


def _ts(row: dict) -> str | None:
    return row.get("ts_utc")


class _G:
    def __init__(self):
        self.nodes: dict[str, dict] = {}
        self.edges: dict[str, dict] = {}

    def node(self, nid: str, **fields) -> None:
        if nid not in self.nodes:
            self.nodes[nid] = {"id": nid, **fields}

    def edge(self, rel: str, a: str, b: str, epistemic: str, label: str, provenance: dict) -> None:
        assert rel in RELATIONS
        eid = f"{rel}:{a}->{b}"
        if eid in self.edges:
            existing = self.edges[eid]["provenance"].get("evidence_ids", [])
            for e in provenance.get("evidence_ids", []):
                if e not in existing and len(existing) < 20:
                    existing.append(e)
            return
        self.edges[eid] = {"id": eid, "relation": rel, "source": a, "target": b, "epistemic": epistemic, "label": label, "provenance": provenance}


def _passes(row: dict, f: dict) -> bool:
    if f.get("service") and row["service"] != f["service"]:
        return False
    if f.get("min_level") and LEVEL_RANK.get(row["level"], 1) < MIN_LEVEL[f["min_level"]]:
        return False
    if f.get("since") or f.get("until"):
        t = _ts(row)
        if t is None or (f.get("since") and t < f["since"]) or (f.get("until") and t > f["until"]):
            return False
    return True


def build_graph(inputs: dict, filters: dict | None = None, max_evidence_nodes: int = 60) -> dict:
    filters = {k: v for k, v in (filters or {}).items() if v}
    evidence: list[dict] = inputs["evidence"]
    detection: dict | None = inputs.get("detection")
    run: dict | None = inputs.get("run")
    evaluation: dict | None = inputs.get("evaluation")
    by_id = {r["id"]: r for r in evidence}
    allowed = {r["id"] for r in evidence if _passes(r, filters)}
    notes: list[str] = []
    g = _G()

    # ---- anomalies and correlation (M2) ----
    anomalies = []
    if detection:
        for a in detection["result"]["anomalies"]:
            cited = [e for e in a["evidence_ids"] if e in by_id]
            if any(e in allowed for e in cited) or (not filters and not cited):
                anomalies.append({**a, "evidence_ids": [e for e in cited if e in allowed] or cited})
    kept_anomaly_ids = {a["id"] for a in anomalies}

    # ---- trace dependencies (observed) ----
    spans: dict[str, dict] = {}
    for r in evidence:
        span = r["attributes"].get("span_id")
        if isinstance(span, (str, int)) and str(span):
            spans[str(span)] = r
    calls: dict[tuple[str, str], dict] = {}
    for r in evidence:
        parent = r["attributes"].get("parent_span_id")
        if parent is None or str(parent) not in spans:
            continue
        p = spans[str(parent)]
        if p["service"] == r["service"] or not (r["id"] in allowed or p["id"] in allowed):
            continue
        entry = calls.setdefault((p["service"], r["service"]), {"evidence_ids": [], "trace_ids": []})
        for e in (p["id"], r["id"]):
            if e not in entry["evidence_ids"] and len(entry["evidence_ids"]) < 20:
                entry["evidence_ids"].append(e)
        trace = r["attributes"].get("trace_id")
        if trace is not None and str(trace) not in entry["trace_ids"]:
            entry["trace_ids"].append(str(trace))
    if not spans:
        notes.append("No span_id/parent_span_id fields in this incident's evidence, so no observed service dependencies are drawn.")

    # ---- investigation claims ----
    valid_cites: set[tuple[str, str]] = set()
    if run and run.get("answer"):
        valid_cites = {(c["ref"], c["evidence_id"]) for c in run.get("citations", []) if c["valid"]}
        invalid = [c for c in run.get("citations", []) if not c["valid"]]
        if invalid:
            notes.append(f"{len(invalid)} citation(s) in run {run['id']} were invalid and are not drawn.")

    # ---- evidence selection ----
    required: list[str] = []
    for a in anomalies:
        required += a["evidence_ids"]
    for (ref, e) in sorted(valid_cites):
        if e in allowed:
            required.append(e)
    for entry in calls.values():
        required += entry["evidence_ids"]
    chosen: list[str] = []
    for e in required:
        if e in by_id and e not in chosen:
            chosen.append(e)
    rest = sorted((r for r in evidence if r["id"] in allowed and r["id"] not in chosen and r.get("kind") != "structure"),
                  key=lambda r: (-LEVEL_RANK.get(r["level"], 1), _ts(r) or "~", r.get("source_line", 0), r["id"]))
    per_service: dict[str, list[dict]] = {}
    for r in rest:
        per_service.setdefault(r["service"], []).append(r)
    queues = [per_service[s] for s in sorted(per_service)]
    while len(chosen) < max_evidence_nodes and any(queues):
        for q in queues:
            if q and len(chosen) < max_evidence_nodes:
                chosen.append(q.pop(0)["id"])
    truncated = sum(1 for r in evidence if r["id"] in allowed) - len(chosen)

    # ---- nodes: services and evidence ----
    for e in chosen:
        r = by_id[e]
        g.node(f"svc:{r['service']}", kind="service", label=r["service"], service=r["service"], ref=f"service:{r['service']}")
        g.node(f"ev:{e}", kind="evidence", label=r["message"][:80], service=r["service"], at=_ts(r), severity=r["level"], ref=f"evidence:{e}",
               evidence_kind=r.get("kind", "log"), incident_id=r.get("incident_id"))
        g.edge("emitted_by", f"ev:{e}", f"svc:{r['service']}", "observed", "emitted by", {"source": "evidence", "id": e, "evidence_ids": [e]})
    shown = set(chosen)

    for (a_svc, b_svc), entry in sorted(calls.items()):
        g.node(f"svc:{a_svc}", kind="service", label=a_svc, service=a_svc, ref=f"service:{a_svc}")
        g.node(f"svc:{b_svc}", kind="service", label=b_svc, service=b_svc, ref=f"service:{b_svc}")
        g.edge("calls", f"svc:{a_svc}", f"svc:{b_svc}", "observed", f"calls (trace spans: {', '.join(entry['trace_ids']) or 'n/a'})",
               {"source": "evidence", "id": "trace_spans", "evidence_ids": entry["evidence_ids"]})

    # ---- anomaly and correlation nodes ----
    det_id = detection["id"] if detection else None
    for a in anomalies:
        kind = "change" if a["category"] == "change" else "anomaly"
        g.node(f"an:{a['id']}", kind=kind, label=a["summary"], service=a["service"], at=a["window_start"], severity=a["severity"], ref=f"anomaly:{det_id}/{a['id']}",
               rule_id=a["rule_id"], details=a["details"], basis=a["basis"])
        for e in a["evidence_ids"]:
            if e in shown:
                g.edge("cites", f"an:{a['id']}", f"ev:{e}", "observed", "rule matched", {"source": "detection_run", "id": det_id, "evidence_ids": [e]})
    if detection:
        for grp in detection["result"]["correlations"]:
            members = [i for i in grp["anomaly_ids"] if i in kept_anomaly_ids]
            if len(members) < 2:
                continue
            g.node(f"cg:{grp['id']}", kind="correlation", label=f"Correlated: {', '.join(grp['services'])}", at=grp["window_start"], ref=f"correlation:{det_id}/{grp['id']}",
                   basis=grp["basis"], statement=grp["statement"], services=grp["services"])
            for i in members:
                g.edge("groups", f"cg:{grp['id']}", f"an:{i}", "correlated", "grouped by correlation", {"source": "detection_run", "id": det_id, "evidence_ids": []})
            order = [s for s in grp["services"] if f"svc:{s}" in g.nodes]
            for s1, s2 in zip(order, order[1:]):
                g.edge("co_occurs", f"svc:{s1}", f"svc:{s2}", "correlated", "first appeared before (not causal)",
                       {"source": "detection_run", "id": det_id, "evidence_ids": [], "correlation_id": grp["id"]})

    # ---- hypotheses and diagnosis (inferred, possibly verified) ----
    if run and run.get("answer"):
        ans = run["answer"]
        verified = bool(evaluation and evaluation["verification_status"] == "verified" and evaluation.get("root_cause_accuracy") == "pass")
        failed = bool(evaluation and evaluation["verification_status"] == "verified" and evaluation.get("root_cause_accuracy") == "fail")
        dx_class = "verified" if verified else "inferred"
        assessment = "matched_label" if verified else "contradicted_by_label" if failed else "unverified"
        prov = {"source": "investigation_run", "id": run["id"]}
        if ans["status"] == "diagnosed":
            g.node(f"dx:{run['id']}", kind="diagnosis", label=ans.get("root_cause") or "", ref=f"run:{run['id']}/root_cause", epistemic=dx_class, assessment=assessment,
                   confidence=ans.get("confidence"), evaluation_id=evaluation.get("id") if evaluation else None, model_id=run.get("model_id"))
            for e in ans.get("root_cause_evidence_ids", []):
                if ("root_cause", e) in valid_cites and e in shown:
                    p = {**prov, "evidence_ids": [e]}
                    if verified:
                        p = {**p, "evaluation_id": evaluation["id"]}  # type: ignore[index]
                    g.edge("supports", f"dx:{run['id']}", f"ev:{e}", dx_class, "cited as support", p)
        for i, h in enumerate(ans.get("hypotheses", [])):
            hid = f"hyp:{run['id']}:{i}"
            g.node(hid, kind="hypothesis", label=h["statement"], ref=f"run:{run['id']}/hypothesis:{i}", stance=h["stance"], epistemic="inferred", model_id=run.get("model_id"))
            if ans["status"] == "diagnosed":
                g.edge("proposes", f"dx:{run['id']}", hid, "inferred", f"considered ({h['stance']})", {**prov, "evidence_ids": []})
            rel = "contradicts" if h["stance"] == "rejected" else "supports"
            for e in h.get("evidence_ids", []):
                if (f"hypothesis:{i}", e) in valid_cites and e in shown:
                    g.edge(rel, hid, f"ev:{e}", "inferred", "cited against" if rel == "contradicts" else "cited as support", {**prov, "evidence_ids": [e]})
        if not verified:
            notes.append("Investigation claims are shown as inferred. " + ("The saved evaluation's label did not match the diagnosis." if failed else "No labeled evaluation has verified this diagnosis."))

    nodes = sorted(g.nodes.values(), key=lambda n: n["id"])
    edges = sorted(g.edges.values(), key=lambda e: e["id"])
    counts = {"evidence_total": len(evidence), "evidence_matching_filters": len(allowed), "evidence_shown": len(chosen), "evidence_truncated": max(0, truncated),
              "nodes": len(nodes), "edges": len(edges)}
    if truncated > 0:
        notes.append(f"{truncated} evidence row(s) matching the filters are not drawn (cap {max_evidence_nodes}); cited rows are always included.")
    return {"nodes": nodes, "edges": edges, "counts": counts, "legend": LEGEND, "banner": BANNER, "notes": notes, "filters": filters,
            "sources": {"detection_run_id": det_id, "run_id": run["id"] if run else None, "evaluation_id": evaluation.get("id") if evaluation else None}}
