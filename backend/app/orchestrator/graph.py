"""The orchestrator: one LangGraph StateGraph, checkpointed in SQLite.

Code nodes (deterministic): ingest, detect, judge, validate, write_version, benchmark_dev, benchmark_heldout, gate, activate.
Agent nodes (tool-using loops): investigate (Investigator agent), improve (Improver agent subgraph).
Human node: await_approval (a LangGraph interrupt that the UI resumes with Approve or Reject).
"""
from __future__ import annotations
import json
import shutil
import threading
import time
from pathlib import Path
from typing import Any, Callable, TypedDict
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.errors import GraphBubbleUp
from langgraph.graph import END, START, StateGraph
from langgraph.types import interrupt
from .. import runs_store as rs
from ..agents.improver_agent import ImproverContext, run_improver
from ..agents.investigator_agent import run_investigator
from ..detection.config import load_detection_config
from ..detection.service import run_detection
from ..store import connect, get_evidence
from .. import health
from ..evaluation import service as evaluation_service
from ..improvement import benchmark, compare as cmp, proposals, versions
from ..investigator import model_policy as mp
from ..investigator.provider import ProviderUnavailable, get_provider
from . import store, validator
from .store import Emitter

MAX_IMPROVE_ATTEMPTS = 2
DETECT_POLL_S = 1.0
DETECT_EVERY_POINTS = 24


class State(TypedDict, total=False):
    run_id: str
    mode: str
    incident_id: str | None
    replay_id: str | None
    proposal_id: str | None
    options: dict
    active_version: str
    investigation_run_id: str | None
    improver: dict
    repair: dict
    repair_text: dict
    repair_approval_result: dict
    evaluation_id: str | None
    passed: bool | None
    failure_codes: list
    attempt: int
    validation: dict
    planned_version: str
    draft_path: str
    candidate_version: str | None
    benchmarks: dict
    comparison: dict
    gate: dict
    approval: dict
    outcome: str
    failure_cases: list
    practice_failures: list
    cheaper: bool
    gate_attempt: int
    gate_feedback: list
    improver_failed: bool
    halt: bool
    error: str | None
    technical: str | None


PLAIN_ERRORS = {
    "ingest": "The data stream stopped because of an internal error.", "detect": "The detector stopped because of an internal error.",
    "investigate": "The investigator stopped because of an internal error.", "judge": "The referee stopped because of an internal error.",
    "improve": "The improver stopped because of an internal error.", "validate": "The validator stopped because of an internal error.",
    "write_version": "Saving the new version stopped because of an internal error.", "benchmark_dev": "The benchmark stopped because of an internal error.",
    "benchmark_heldout": "The benchmark stopped because of an internal error.", "gate": "The gate stopped because of an internal error.",
    "await_approval": "The approval step stopped because of an internal error.", "activate": "Activating the version stopped because of an internal error.",
}


class Halt(Exception):
    """A node stops the run with a clear outcome (budget low, no anomaly, ...)."""
    def __init__(self, outcome: str, message: str):
        super().__init__(message)
        self.outcome, self.message = outcome, message


def _emitter(state: State) -> Emitter:
    return Emitter(state["run_id"])


def node(name: str):
    """Wraps a node: emits start and finish events, saves progress on the run, and turns Halt and unexpected errors into a clean stop."""
    def deco(fn: Callable[[State], dict]):
        def run(state: State) -> dict:
            emit = _emitter(state)
            resuming = name in ("await_approval", "repair_approval") and (store.get_run(state["run_id"]) or {}).get("status") == "awaiting_approval"
            if not resuming:
                emit("node_started", name)
            started = time.monotonic()
            try:
                update = fn(state) or {}
            except GraphBubbleUp:
                raise  # an interrupt (waiting for approval) is not an error
            except Halt as h:
                emit("node_finished", name, ok=False, outcome=h.outcome, message=h.message, seconds=round(time.monotonic() - started, 1))
                return {"halt": True, "outcome": h.outcome, "error": h.message, "technical": None}
            except ProviderUnavailable as exc:
                text = "No investigator model is set up on this machine." if "INCIDENTIQ_" in str(exc) else f"The investigator model is not available: {str(exc)[:200]}"
                emit("failed", name, message=text, technical=str(exc)[:300])
                emit("node_finished", name, ok=False, outcome="failed", message=text, seconds=round(time.monotonic() - started, 1))
                return {"halt": True, "outcome": "failed", "error": text, "technical": str(exc)[:300]}
            except Exception as exc:  # noqa: BLE001 - recorded as an event, never swallowed silently
                plain, technical = PLAIN_ERRORS.get(name, "A step stopped because of an internal error."), f"{type(exc).__name__}: {str(exc)[:300]}"
                emit("failed", name, message=plain, technical=technical)
                emit("node_finished", name, ok=False, outcome="failed", message=plain, seconds=round(time.monotonic() - started, 1))
                return {"halt": True, "outcome": "failed", "error": plain, "technical": technical}
            summary = update.pop("_summary", {}) or {}
            emit("node_finished", name, **{**summary, "ok": True, "seconds": round(time.monotonic() - started, 1)})
            store.update_run(state["run_id"], state={**{k: v for k, v in state.items() if k not in ("options",)}, **update})
            return update
        run.__name__ = f"node_{name}"
        return run
    return deco


# ------------------------------------------------------------------ helpers
def _choice(state) -> str | None:
    """The model the person picked for this run ("auto", "openrouter" or "gemini"), kept in the run's options."""
    return (state.get("options") or {}).get("model") if state else None
def reset_words(provider) -> str:
    return "midnight Pacific time" if getattr(provider, "name", "") == "google_ai_studio" else "00:00 UTC"
def _budget_check(provider, needed: int, what: str) -> None:
    """Stop with a clear status when the free-model budget cannot cover `needed` more requests (plus the reserve)."""
    if not mp.is_remote_free(provider):
        return
    cap = provider.capacity() if hasattr(provider, "capacity") else {"available": False, "reason": "provider does not report capacity"}
    if not cap.get("available"):
        raise Halt("budget", f"Model request capacity could not be checked ({cap.get('reason', 'unknown')}); {what} not started")
    remaining, reserve = cap["free_model_daily_requests"]["remaining"], benchmark.reserve_requests()
    if remaining < needed + reserve:
        raise Halt("budget", f"Not enough free-model requests left today for {what}: {remaining} remaining, up to {needed} needed plus a reserve of {reserve}. The daily limit resets at {reset_words(provider)}.")


def run_passed(evaluation: dict) -> bool:
    """The referee's rule for a pass: no critical failure, and the diagnosis or the abstention was right. Unlabelled runs are never 'passed' on accuracy."""
    codes = {f["code"] for f in evaluation.get("failures", [])}
    if codes & cmp.CRITICAL:
        return False
    by = {m["id"]: m["status"] for m in evaluation.get("metrics", [])}
    return by.get("root_cause_accuracy") == "pass" or by.get("insufficient_evidence_handling") == "pass"


def _route(after: str, ok: str):
    def r(state: State) -> str:
        return END if state.get("halt") else ok
    r.__name__ = f"after_{after}"
    return r


# ------------------------------------------------------------------ nodes
@node("ingest")
def ingest(state: State) -> dict:
    """Live mode: the dataset stream is already running (started with the replay); this node reports what is streaming. Without a replay it checks the incident exists."""
    emit = _emitter(state)
    if state.get("replay_id"):
        from ..live import replay
        row = replay.get(state["replay_id"])
        if not row:
            raise Halt("failed", "The replay does not exist")
        emit("replay_started", "ingest", replay_id=row["id"], dataset=row["dataset"], speed=row["speed"], points_total=row["points_total"])
        return {"_summary": {"streaming": True, "points_total": row["points_total"]}}
    from ..store import get_incident
    if not state.get("incident_id") or get_incident(state["incident_id"]) is None:
        raise Halt("failed", "There is no incident to investigate")
    return {"_summary": {"streaming": False}}


STREAM_DETECTION_VERSION = "v3"  # v2 pages only when a change holds for 2 readings (so a page needs 3 readings of the series); v1 and v2 themselves are unchanged
ALARM_PREFIX = "Observed symptom"
def _epoch(ts: str | None) -> float | None:
    if not ts:
        return None
    from datetime import datetime
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None
def _service_name(service: str | None) -> str:
    import re
    return re.sub(r"[_-]+", " ", re.sub(r"_(?:AWS::[A-Za-z:]+|client|remote)$", "", service or "the service")).strip() or "the service"
PAGING_METRICS = ("latency", "duration", "error", "availab", "success")
def can_page(anomaly: dict) -> bool:
    """An alert pages on the entry service's latency, errors or availability, as a person's pager would. A change in a request count, throughput, CPU or any other reading is
    context for the investigator, never the page. A finding with no metric (an error burst or a pattern in the logs) is about errors and may page."""
    metric = str((anomaly.get("details") or {}).get("metric") or "").lower()
    return not metric or metric.startswith(PAGING_METRICS) or "availab" in metric or "success" in metric
def _neutral_alert(top: dict, entry: str | None) -> str:
    """The page in neutral words: where it fired, what went abnormal, and when. No dataset, split, issue id, target or root cause, and never "dataset target"."""
    d = top.get("details") or {}
    metric = str(d.get("metric") or "")
    from ..investigator.metric_analysis import metric_word
    word = metric_word(metric) if metric else ""
    at = top.get("window_start")
    if metric and word:
        return f"{_service_name(top.get('service') or entry)} {word} went abnormal" + (f" at {str(at)[11:16]} UTC" if at else "")
    return str(top.get("summary") or "Something went abnormal").replace("Observed symptom (dataset target):", "Alert:").replace("(dataset target)", "")[:200]
def _is_alarm(anomaly: dict) -> bool:
    ids = anomaly.get("evidence_ids") or []
    row = get_evidence(ids[0]) if ids else None
    return bool(row and (row.get("message") or "").startswith(ALARM_PREFIX))


def _primary_anomaly(anomalies: list[dict]) -> tuple[dict, str, str | None]:
    """Which finding to report. Rules on the metrics come first (the largest change that is not capped by the zero floor), then a log pattern, then, only for stored incidents
    that carry one, the dataset's alarm row. Returns (finding, 'rule' | 'dataset_alarm', alarm time)."""
    rules = [a for a in anomalies if a["rule_id"] == "metric_shift"]
    if rules:
        def rank(a: dict):
            m = str((a.get("details") or {}).get("metric", "")).lower()
            decisive = m.startswith(("latency", "duration", "error")) or "availab" in m or "success" in m  # volumes such as request counts move with traffic
            return (not decisive, float(a.get("score") or 0) > 50, -float(a.get("score") or 0), a["id"])
        return sorted(rules, key=rank)[0], "rule", None
    alarms = [a for a in anomalies if _is_alarm(a)]
    if alarms:
        return alarms[0], "dataset_alarm", alarms[0].get("window_start")
    return sorted(anomalies, key=lambda a: -float(a.get("score") or 0))[0], "rule", None


@node("detect")
def detect(state: State) -> dict:
    """Detector rules, run after every batch of the stream inside the streaming thread (lock-step). The first finding stops the stream, so the investigator reads exactly what had arrived."""
    from ..live import replay
    emit = _emitter(state)
    incident_id, rid = state["incident_id"], state.get("replay_id")
    found: dict = {}
    src_row = replay.get(rid) if rid else None
    entry = replay.entry_service(src_row["source_incident_id"] if src_row else incident_id)  # the page comes from the user-facing service, like an SLO alarm
    required = replay.required_series(src_row["source_incident_id"]) if src_row else set()
    mark = {"last": -DETECT_EVERY_POINTS}
    prev_status: dict[str, str] = {}
    prev_status_sent = {"done": False, "n": 0}

    wait_s = replay.investigate_after_minutes() * 60
    def waited() -> bool:
        """The data that has arrived reaches `wait_s` seconds past the moment the alert paged."""
        now, then = _epoch(replay.data_time(incident_id)), found.get("paged_epoch")
        return now is None or then is None or now - then >= wait_s
    def check(ingested: int, last_batch: bool) -> bool:
        if found:  # already paged: keep streaming until the wait after the alert has passed (or the data ends), and every series has enough readings for the metric tools, then pause
            if (waited() and replay.has_enough_readings(incident_id, required)) or last_batch:
                found["paused"] = ingested
                return True
            return False
        if not last_batch and ingested - mark["last"] < DETECT_EVERY_POINTS:
            return False
        mark["last"] = ingested
        det = run_detection(incident_id, load_detection_config(STREAM_DETECTION_VERSION), actor="orchestrator")
        anomalies = [a for a in det["result"]["anomalies"] if a["category"] != "change"]
        emit("detection_ran", "detect", points_ingested=ingested, anomalies=len(anomalies), detection_run_id=det["id"])
        snap = health.compute(incident_id)
        changed = [s for s in snap["services"] if prev_status.get(s["service"]) != s["status"] and (s["status"] != "healthy" or s["service"] in prev_status)]
        for s in snap["services"]:
            prev_status[s["service"]] = s["status"]
        if changed or not prev_status_sent["done"]:
            prev_status_sent["done"] = True
            emit("health_changed", "detect", at=snap["services"][0]["at"] if snap["services"] else None, counts=snap["counts"], first_to_change=snap["first_to_change"], changed_together=snap["changed_together"],
                 services=[{k: s[k] for k in ("service", "status", "metric", "value", "baseline", "ratio", "first_changed_at")} for s in (changed if prev_status_sent["n"] else snap["services"])][:60])
            prev_status_sent["n"] += 1
        paging = [a for a in anomalies if (entry is None or a.get("service") == entry) and can_page(a)]
        if not paging and not rid:
            paging = anomalies  # a stored incident with no change on its entry service: look at what changed
        if paging:
            top, source, alarm_at = _primary_anomaly(paging)
            paged_at = replay.data_time(incident_id)
            found.update(top=top, source=source, alarm_at=alarm_at, count=len(paging), paused=ingested, others=[a for a in anomalies if a not in paging], paged_at=paged_at, paged_epoch=_epoch(paged_at))
            return bool((waited() and replay.has_enough_readings(incident_id, required)) or last_batch)
        return False

    if not rid:  # an existing incident, nothing streams: one detection run
        check(0, True)
    else:
        replay.register_hook(rid, check)
        seen = -1
        while True:
            row = replay.get(rid) or {}
            if row.get("points_ingested") != seen:
                seen = row.get("points_ingested", 0)
                emit("points_ingested", "ingest", replay_id=rid, points_ingested=seen, points_total=row.get("points_total"), status=row.get("status"))
            if row.get("status") in ("finished", "stopped", "failed"):  # after a page the stream goes on until the readings are enough, then it stops itself
                break
            time.sleep(0.25)
    if not found and not rid and (state.get("options") or {}).get("investigate_anyway"):
        emit("detection_skipped", "detect", note="The person asked for an investigation, so it goes ahead even though the rules found nothing unusual.")
        return {"_summary": {"anomalies": 0}}
    if not found:
        raise Halt("no_anomaly", "The stream ended and the detector rules found nothing to investigate.")
    top = found["top"]
    alert_text = _neutral_alert(top, entry)
    with connect() as conn:  # the incident is named by the page, in neutral words, from now on
        conn.execute("UPDATE incidents SET title=? WHERE id=?", (alert_text[:200], incident_id))
        row = conn.execute("SELECT provenance_json FROM incidents WHERE id=?", (incident_id,)).fetchone()
        prov = json.loads((row["provenance_json"] if row else None) or "{}")
        d = top.get("details") or {}
        if d.get("metric"):  # which series was paged, so the cards and the case page can draw it
            prov["page"] = {"service": top.get("service"), "metric": d.get("metric"), "at": top.get("window_start")}
            conn.execute("UPDATE incidents SET provenance_json=? WHERE id=?", (json.dumps(prov, sort_keys=True), incident_id))
    emit("anomaly_detected", "detect", details=top.get("details"), detected_at=top.get("window_end"), anomalies=found["count"], summary=alert_text, service=top.get("service"), category=top["category"], source=found["source"],
         rule_id=top.get("rule_id"), alarm_at=found["alarm_at"], window_start=top.get("window_start"), window_end=top.get("window_end"), evidence_ids=top.get("evidence_ids", [])[:6],
         paused_at_points=found["paused"], note="This says something changed, not why. The investigator sees only what had arrived by the time it starts.")
    others = sorted(found.get("others") or [], key=lambda a: -float(a.get("score") or 0))[:8]
    if others:
        emit("other_changes", "detect", items=[{"service": a.get("service"), "metric": (a.get("details") or {}).get("metric"), "factor": (a.get("details") or {}).get("factor"), "direction": (a.get("details") or {}).get("direction")} for a in others],
             note="Other components changed at the same time. They are context, not the page.")
    if rid and found.get("paged_at"):
        from ..investigator.metric_analysis import MIN_POINTS
        minutes = replay.investigate_after_minutes()
        paused_at = replay.data_time(incident_id)
        waited_min = max(0.0, ((_epoch(paused_at) or 0) - (found.get("paged_epoch") or 0)) / 60)
        short = minutes > 0 and waited_min + 0.01 < minutes  # the incident's data ended first
        note = ("The investigation starts as soon as the alert fires." if minutes <= 0
                else f"The incident's data ends {waited_min:.0f} minutes after the alert, so the investigation starts there." if short
                else f"The investigation starts {minutes:g} minutes after the alert, as an on-call engineer would.")
        emit("stream_paused", "detect", alert_at=found["paged_at"], paused_at=paused_at, minutes=minutes, waited_minutes=round(waited_min, 1), data_ended=short, readings_needed=MIN_POINTS, note=note)
    return {"_summary": {"anomalies": found["count"]}}


@node("investigate")
def investigate(state: State) -> dict:
    provider = get_provider(choice=_choice(state))
    version = state["active_version"]
    cfg = versions.config_for(version)
    _budget_check(provider, cfg.limits.max_steps, "the investigation")
    run_id = run_investigator(state["incident_id"], version, provider, _emitter(state), node="investigate")
    run = rs.get_run(run_id) or {}
    return {"investigation_run_id": run_id, "_summary": {"run_status": run.get("status"), "version": version}}


@node("judge")
def judge(state: State) -> dict:
    """The referee: deterministic evaluation of the saved run. Plain code."""
    emit = _emitter(state)
    run = rs.get_run(state["investigation_run_id"]) or {}
    if not run.get("answer"):
        emit("judge_result", "judge", scored=False, passed=False, reason=run.get("failure_reason") or run.get("status"), note="The run ended without an answer, so there is nothing to score.")
        return {"passed": False, "failure_codes": [run.get("failure_reason") or run.get("status") or "no_answer"], "_summary": {"passed": False}}
    ev = evaluation_service.evaluate_run(state["investigation_run_id"])
    full = evaluation_service.get_evaluation(ev["id"], withhold_heldout_outcomes=False) or ev
    verified = full.get("verification_status") == "verified"
    passed = run_passed(full) if verified else False
    codes = sorted({f["code"] for f in full.get("failures", [])})
    emit("judge_result", "judge", evaluation_id=ev["id"], scored=True, verified=verified, passed=passed, score=full.get("overall_score"), failure_codes=codes,
         note=None if verified else "No known cause for this case: grounding and process were checked, accuracy was not.")
    return {"evaluation_id": ev["id"], "passed": passed, "failure_codes": codes, "_summary": {"passed": passed, "score": full.get("overall_score")}}


def after_repair(state: State) -> str:
    if state.get("halt"):
        return END
    if state.get("passed"):
        return "finish_passed"
    return "improve" if (state.get("options") or {}).get("full_loop", True) else "skip_improve"


# ------------------------------------------------------------------ repair branch
@node("repair_plan")
def repair_plan(state: State) -> dict:
    """Rules pick the action for the proven cause (cheapest reversible first). Nothing is run."""
    from ..repair import planner
    emit = _emitter(state)
    ev = evaluation_service.get_evaluation(state["evaluation_id"], withhold_heldout_outcomes=False) if state.get("evaluation_id") else None
    plan = planner.plan_repair(state["incident_id"], ev)
    plan["source"] = "rules"
    if plan["proven"]:
        # An agent proposes, plain rules check. If it cannot run (no model, budget out) or hands in nothing usable, today's fixed list is the plan, and the plan says so.
        from ..repair import agent as repair_agent_v2
        provider = _soft_provider(repair_agent_v2.MAX_MODEL_CALLS, state, "the repair agent")
        if provider is None:
            plan["fallback_note"] = "The repair agent could not run (no model is set up, or the model budget is out), so the fixed list of actions was used."
        else:
            verdict = f"The referee proved the cause is in {plan['component']}."
            try:
                result = repair_agent_v2.propose(plan, ev, verdict, provider, emit)
            except Exception as exc:  # noqa: BLE001 - a repair suggestion must never stop the run
                result = {"ok": False, "checked": [], "model_calls": 0, "error": f"{type(exc).__name__}: {str(exc)[:160]}", "read": 0}
            if result["ok"]:
                plan = repair_agent_v2.assemble(plan, result)
            else:
                plan["fallback_note"] = "The repair agent did not hand in a usable proposal, so the fixed list of actions was used."
                plan["fallback_error"] = result.get("error")
    emit("repair_planned", "repair_plan", plan=plan)
    return {"repair": plan, "_summary": {"proven": plan["proven"], "action": (plan.get("action") or {}).get("id"), "source": plan.get("source"), "model_calls": plan.get("model_calls", 0)}}


def _soft_provider(needed: int, state=None, what: str = "the repair explanation"):
    """A provider for an optional model step, or None when there is no model or too little budget (the step then uses its fixed template)."""
    try:
        provider = get_provider(choice=_choice(state))
        _budget_check(provider, needed, what)
        return provider
    except (ProviderUnavailable, Halt):
        return None


@node("repair_explain")
def repair_explain(state: State) -> dict:
    """The repair agent (at most 2 model calls) explains the planner's choice. It cannot change it."""
    from ..agents import repair_agent
    emit = _emitter(state)
    plan = state["repair"]
    if not plan.get("action"):
        return {"repair_text": {}, "_summary": {"skipped": True}}
    verdict = f"The referee proved the cause is in {plan['component']}."
    if plan.get("source") == "agent":  # the agent already gave its reason with the proposal; the runbook is the fixed outline
        a = plan["action"]
        text = {**repair_agent.template(plan), "justification": a["description"], "source": "agent", "model_calls": 0, "note": "Written by the repair agent with the proposal; checked by plain rules."}
        emit("repair_explained", "repair_explain", **text)
        return {"repair_text": text, "_summary": {"source": "agent", "model_calls": 0}}
    text = repair_agent.explain(plan, verdict, _soft_provider(repair_agent.MAX_MODEL_CALLS, state), emit)
    emit("repair_explained", "repair_explain", **text)
    return {"repair_text": text, "_summary": {"source": text.get("source"), "model_calls": text.get("model_calls")}}


@node("repair_gate")
def repair_gate(state: State) -> dict:
    plan = state["repair"]
    gate = plan["gate"]
    emit = _emitter(state)
    emit("repair_gate_result", "repair_gate", **gate, action=(plan.get("action") or {}).get("id"), note="The gate decides by rules. Only a proven cause, on its own component, with an action that can be undone, may be repaired.")
    if (state.get("options") or {}).get("shift") and gate["result"] == "needs_approval":
        emit("repair_left_for_person", "repair_gate", reasons=gate["reasons"], note="A batch does not stop for a repair that needs a person. It stays a proposal, and nothing is simulated.")
    return {"_summary": {"result": gate["result"]}}


def after_repair_gate(state: State) -> str:
    if state.get("halt"):
        return END
    result = (state.get("repair") or {}).get("gate", {}).get("result")
    if (state.get("options") or {}).get("shift") and result == "needs_approval":
        return "after_repair"  # a shift has one human step, the promotion; a repair that needs a person stays a proposal
    if (state.get("options") or {}).get("suggest_only"):
        return "after_repair"  # a person's own case: the plan and the gate result are shown as a suggestion; nothing is simulated or asked
    return "repair_simulate" if result == "allowed" else "repair_approval" if result == "needs_approval" else "after_repair"


@node("repair_approval")
def repair_approval(state: State) -> dict:
    """A person approves or rejects a repair the gate would not allow on its own."""
    emit = _emitter(state)
    plan = state["repair"]
    if (store.get_run(state["run_id"]) or {}).get("status") != "awaiting_approval":
        store.update_run(state["run_id"], status="awaiting_approval")
        emit("repair_awaiting_approval", "repair_approval", action=(plan.get("action") or {}).get("id"), component=plan.get("component"), reasons=plan["gate"]["reasons"])
    decision = interrupt({"kind": "repair_approval", "action": (plan.get("action") or {}).get("id")})
    store.update_run(state["run_id"], status="running")
    approved = bool((decision or {}).get("approved"))
    emit("repair_approval_recorded", "repair_approval", approved=approved, reason=(decision or {}).get("reason", ""))
    return {"repair_approval_result": {"approved": approved}, "_summary": {"approved": approved}}


def after_repair_approval(state: State) -> str:
    return "repair_simulate" if (state.get("repair_approval_result") or {}).get("approved") else "after_repair"


@node("repair_simulate")
def repair_simulate(state: State) -> dict:
    """Records what would be done. Nothing is changed anywhere."""
    from ..repair.planner import pretty
    from .store import now
    plan = state["repair"]
    a = plan["action"]
    sentence = (f"Simulated: would {a['title'][0].lower() + a['title'][1:]}." if plan.get("source") == "agent" else f"Simulated: would {a['title'][0].lower() + a['title'][1:]} on {pretty(plan['component'])}.")
    _emitter(state)("repair_simulated", "repair_simulate", sentence=sentence, action=a["id"], component=plan["component"],
                    simulated_at=now(), success_checks=plan["success_checks"], label=plan["label"])
    # The recovery check is written down, not measured: a replay cannot react to a repair, so the readings that follow in the dataset show what happened without one.
    _emitter(state)("recovery_checked", "repair_simulate", checks=[{"service": c["service"], "metric": c["metric"], "text": c["text"], "status": "not_measured"} for c in plan["success_checks"]],
                    note="Simulated. These are the checks a live system would run after the repair. A replay cannot react to a repair, so recovery was not measured.")
    return {"_summary": {"simulated": a["id"]}}


@node("after_repair")
def after_repair_node(state: State) -> dict:
    return {"_summary": {}}


@node("skip_improve")
def skip_improve(state: State) -> dict:
    _emitter(state)("improvement_skipped", "judge", note="The answer did not pass, but this run was started without the improvement loop.")
    return {"outcome": "replay_only", "_summary": {"outcome": "replay_only"}}


@node("finish_passed")
def finish_passed(state: State) -> dict:
    return {"outcome": "passed", "_summary": {"outcome": "passed"}}


@node("improve")
def improve(state: State) -> dict:
    """The Improver agent drafts the next version. On a second attempt it also receives the validator's errors."""
    provider = get_provider(choice=_choice(state))
    emit = _emitter(state)
    parent = state["active_version"]
    attempt = int(state.get("attempt") or 0) + 1
    planned = state.get("planned_version") or versions.next_version_name()
    draft = validator.draft_dir(state["run_id"])
    _budget_check(provider, 20, "the improver agent")
    if validator.prefill_draft(draft, parent_version=parent, planned_version=planned):
        emit("draft_prefilled", "improve", parent=parent, planned=planned, note="The draft starts as a copy of the parent version, so it always loads.")
    task = (f"The current investigator version is {parent}. Write the next version as {planned}. "
            "A draft is already in place as a copy of it. Look at the development failures with list_failures, then follow your instructions.")
    cases = list(state.get("failure_cases") or (state.get("options") or {}).get("failure_cases") or [])
    practice_ids: list[str] = state.get("practice_failures") or []
    cheaper = bool(state.get("cheaper"))
    if (state.get("options") or {}).get("learn_from_practice") and not practice_ids and not cheaper:
        extra = _practice_failures(parent, provider, emit)  # the current version's own failures on the practice incidents, each with its data type
        known = {c["incident_id"] for c in cases}
        cases += [c for c in extra if c["incident_id"] not in known]
        practice_ids = [c["source"] for c in extra]
        cheaper = not cases
        emit("learning_cases", "improve", this_run=len(cases) - len(extra), practice=len(extra), cheaper=cheaper,
             note=("Nothing failed, so the improver tries to make the version cheaper: fewer lookups, the same results." if cheaper else
                   f"The improver learns from {len(cases)} failure{'s' if len(cases) != 1 else ''}: this run and the practice incidents the version got wrong."))
    if cheaper:
        task += (" Nothing failed: this run was proven and so was every practice incident. There is no failure to fix, so make the version CHEAPER: fewer lookups (a lower max_steps or max_tool_calls, or a clearer instruction"
                 " that stops searching once the evidence is enough) with the same results. Say so in CHANGE_SPEC.md: the Problem is the cost, not a failure. Do not remove a tool the version needs.")
    if cases:
        task += (f" This is a batch: the failures to learn from are {len(cases)} incident{'s' if len(cases) != 1 else ''} that the current version did not solve, banked together. list_failures shows them all."
                 " Look for the pattern they share, and make one general change. Do not copy anything specific to one incident.")
    if state.get("gate_feedback"):
        task += " Your earlier candidate was blocked by the promotion gate for these reasons: " + "; ".join(state["gate_feedback"][:6]) + ". Draft a different, smaller or safer change that addresses them."
    if state.get("proposal_id"):
        p = proposals.get(state["proposal_id"])
        if p:
            task += f" A person asked for improvement from a saved proposal about failure codes {', '.join(p['failure_codes'])} (source run {p['source_run_id']})."
    errs = (state.get("validation") or {}).get("errors")
    if attempt > 1 and errs:
        task += " Your previous draft was rejected by the validator. Fix these errors: " + "; ".join(errs[:8])
    ctx = ImproverContext(run_id=state["run_id"], parent_version=parent, planned_version=planned, draft=draft, emit=emit, cases=list(cases))
    try:
        result = run_improver(ctx, provider, task)
    except Exception as exc:  # noqa: BLE001 - the improver failing is a result of the round, not a crash of the run
        result = {"finished": False, "valid": False, "errors": [], "model_calls": 0, "summary": "", "stopped_because": "error", "technical": f"{type(exc).__name__}: {str(exc)[:200]}"}
    failed = result.get("stopped_because") in ("error", "model_budget")
    if failed:
        emit("improver_stopped", "improve", message="The improver stopped with an error.", technical=result.get("technical"), budget=result.get("stopped_because") == "model_budget",
             note="The last valid draft is used if there is one. Otherwise the round ends.")
    return {"attempt": attempt, "planned_version": planned, "draft_path": str(draft), "improver": result, "improver_failed": failed, "practice_failures": practice_ids, "cheaper": cheaper, "failure_cases": cases, "_summary": {"attempt": attempt, "valid": result["valid"], "model_calls": result["model_calls"]}}


def _practice_failures(version: str, provider, emit: Emitter) -> list[dict]:
    """The version's failures on the practice incidents, as improver cases: {incident_id, run_id, evaluation_id, source}. Its practice benchmark is read from the saved result, or run first when
    that result used another model, referee or case set (the benchmark nodes reuse it afterwards, so nothing is paid for twice)."""
    bm = _run_benchmark(version, "catalog", "dev", provider, emit, "benchmark_dev", show_cases=False, max_cases=None)
    out = []
    for c in benchmark.view(bm["id"])["cases"]:
        if not c.get("run_id") or not c.get("evaluation_id"):
            continue
        passed = not (set(c.get("failures") or []) & cmp.CRITICAL) and (c.get("root_cause_accuracy") == "pass" or c.get("insufficient_evidence_handling") == "pass")
        if not passed:
            out.append({"incident_id": c["incident_id"], "run_id": c["run_id"], "evaluation_id": c["evaluation_id"], "source": c["incident_id"]})
    return out
@node("validate")
def validate(state: State) -> dict:
    """Deterministic final check of the draft. Plain code."""
    emit = _emitter(state)
    errors = validator.validate_draft(Path(state["draft_path"]), planned_version=state["planned_version"], parent_version=state["active_version"])
    warns = [] if errors else validator.warnings(Path(state["draft_path"]), parent_version=state["active_version"], failure_cases=list((state.get("options") or {}).get("failure_cases") or []))
    emit("validation_result", "validate", ok=not errors, errors=errors[:10], warnings=warns, attempt=state.get("attempt"), source="validator")
    return {"validation": {"ok": not errors, "errors": errors, "warnings": warns}, "_summary": {"ok": not errors}}


def after_validate(state: State) -> str:
    if state.get("halt"):
        return END
    if (state.get("validation") or {}).get("ok"):
        return "write_version"
    if state.get("improver_failed"):
        return "draft_rejected"  # the improver errored and left no valid draft: do not spend another attempt
    return "improve" if int(state.get("attempt") or 0) < MAX_IMPROVE_ATTEMPTS else "draft_rejected"


@node("draft_rejected")
def draft_rejected(state: State) -> dict:
    stopped = bool(state.get("improver_failed"))
    _emitter(state)("draft_rejected", "validate", errors=(state.get("validation") or {}).get("errors", [])[:8], improver_stopped=stopped)
    outcome = "improver_error" if stopped else "draft_rejected"
    return {"outcome": outcome, "_summary": {"outcome": outcome}}


@node("write_version")
def write_version(state: State) -> dict:
    """Moves the valid draft to its place beside the other generated versions. From here the version is loadable, but it is not active."""
    emit = _emitter(state)
    planned = state["planned_version"]
    target = versions.generated_root() / planned
    if target.exists():
        raise Halt("failed", f"{planned} already exists; refusing to overwrite a version")
    draft = Path(state["draft_path"])
    validator.finalize_change_spec(draft, parent_version=state["active_version"], run_id=state["run_id"])
    errors = validator.validate_draft(draft, planned_version=planned, parent_version=state["active_version"])
    if errors:
        raise Halt("failed", "The draft changed after validation: " + "; ".join(errors[:3]))
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(draft), str(target))
    info = versions.get_version(planned) or {}
    emit("draft_ready", "write_version", version=planned, parent=state["active_version"], valid=info.get("valid"), config_hash=info.get("config_hash"),
         change_spec=info.get("change_spec"), tool_specs=info.get("tool_specs"), prompt_diff=info.get("prompt_diff"), config_diff=info.get("config_diff"))
    return {"candidate_version": planned, "_summary": {"version": planned}}


# --------------------------------------------------------------- benchmarks
def _expected_cases(suite: str, split: str | None, max_cases: int | None) -> list[str]:
    cases = proposals.labeled_incidents(suite, proposals.effective_split(suite, split))
    return cases[:max_cases] if max_cases else cases


def _scored_by_current_referee(bm: dict) -> bool:
    """True when every scored case of a saved benchmark was judged by the referee and scoring rules in use now."""
    from ..evaluation.scoring import EVALUATOR_VERSION, load_scoring_config
    ids = [c["evaluation_id"] for c in bm["cases"] if c.get("evaluation_id")]
    if not ids:
        return True
    digest = load_scoring_config().config_hash
    with connect() as conn:
        rows = conn.execute(f"SELECT evaluator_version, scoring_config_hash FROM evaluations WHERE id IN ({','.join('?' * len(ids))})", ids).fetchall()
    return all(r["evaluator_version"] == EVALUATOR_VERSION and r["scoring_config_hash"] == digest for r in rows)
def reuse_report(version: str, suite: str, split: str | None, provider, max_cases: int | None) -> tuple[dict | None, str | None]:
    """A finished benchmark of the same version files, model, case set and referee is reused, so the parent is not paid for twice.
    Returns (that benchmark, None), or (None, the plain reason a saved result cannot be used: none saved, another model, other cases, an older referee)."""
    cfg = versions.config_for(version)
    eff = proposals.effective_split(suite, split)
    want = set(_expected_cases(suite, eff, max_cases))
    mine = [b for b in benchmark.list_benchmarks() if b["agent_version"] == version and b["status"] == "completed" and b.get("suite") == suite and b.get("split") == eff and b["agent_config_hash"] == cfg.config_hash]
    if not mine:
        return None, "no saved result"
    same_model = [b for b in mine if b["model_id"] == provider.model_id]
    if not same_model:
        return None, "its saved result used a different model"
    same_cases = [b for b in same_model if {c["incident_id"] for c in b["cases"]} == want]
    if not same_cases:
        return None, "its saved result covered different cases"
    current = [b for b in same_cases if _scored_by_current_referee(b)]
    if not current:
        return None, "its saved result was scored by an older referee"
    return sorted(current, key=lambda b: b["created_at"])[-1], None
def _find_reusable(version: str, suite: str, split: str | None, provider, max_cases: int | None) -> dict | None:
    return reuse_report(version, suite, split, provider, max_cases)[0]


def _run_benchmark(version: str, suite: str, split: str, provider, emit: Emitter, label: str, show_cases: bool, max_cases: int | None) -> dict:
    existing, why_not = reuse_report(version, suite, split, provider, max_cases)
    if existing:
        emit("benchmark_progress", label, version=version, suite=suite, split=split, done=len(existing["cases"]), total=len(existing["cases"]), reused=True, benchmark_id=existing["id"])
        return existing
    if why_not and why_not != "no saved result":
        emit("champion_rerun", label, version=version, suite=suite, split=split, reason=why_not, note=f"{version} is measured again on the same cases, so both versions are scored alike.")
    try:
        bm = benchmark.create(version, provider, suite=suite, split=split, max_cases=max_cases)
    except benchmark.BenchmarkError as exc:
        raise Halt("budget" if exc.code == "capacity" else "failed", str(exc)) from exc
    t = threading.Thread(target=benchmark.execute, args=(bm["id"], provider), daemon=True)
    t.start()
    last = -1
    while True:
        alive = t.is_alive()
        cur = benchmark.get(bm["id"]) or bm
        done = sum(1 for c in cur["cases"] if c["status"] in ("done", "error", "skipped"))
        if done != last or not alive:
            last = done
            payload = {"version": version, "suite": suite, "split": split, "done": done, "total": len(cur["cases"]), "reused": False, "benchmark_id": bm["id"], "status": cur["status"]}
            if show_cases:
                payload["cases"] = [{"incident_id": c["incident_id"], "status": c["status"]} for c in cur["cases"]]
            emit("benchmark_progress", label, **payload)
        if not alive:
            break
        time.sleep(1.5)
    final = benchmark.get(bm["id"]) or bm
    if final["status"] != "completed":
        raise Halt("failed", f"The {version} benchmark on {suite}/{split} did not complete ({final.get('error') or final['status']}).")
    return final


def _compare(parent_bm: dict, cand_bm: dict) -> dict:
    return benchmark.comparison(parent_bm["id"], cand_bm["id"], withhold_heldout_outcomes=False)


def _summarize(cmp_result: dict, show_cases: bool, titles: dict | None = None) -> dict:
    out: dict = {"summary": cmp_result["summary"]}
    if show_cases:
        out["cases"] = [{"incident_id": r["incident_id"], "outcome": r["outcome"]} for r in cmp_result["cases"]]
    return out


def _benchmark_pairs(state: State, plan: list[tuple[str, str | None, int | None]], kind: str) -> dict:
    with proposals.excluding((state.get("options") or {}).get("test_exclude")):
        return _benchmark_pairs_inner(state, plan, kind)
def _benchmark_pairs_inner(state: State, plan: list[tuple[str, str | None, int | None]], kind: str) -> dict:
    provider = get_provider(choice=_choice(state))  # the model picked for this run answers every agent, including the benchmarks
    emit = _emitter(state)
    parent, cand = state["active_version"], state["candidate_version"]
    results = {}
    for suite, split, max_cases in plan:
        eff = proposals.effective_split(suite, split)
        parent_bm = _run_benchmark(parent, suite, eff, provider, emit, f"benchmark_{kind}", show_cases=(kind == "dev"), max_cases=max_cases)
        cand_bm = _run_benchmark(cand, suite, eff, provider, emit, f"benchmark_{kind}", show_cases=(kind == "dev"), max_cases=max_cases)
        result = _compare(parent_bm, cand_bm)
        results[f"{suite}/{eff}"] = {"parent_id": parent_bm["id"], "candidate_id": cand_bm["id"], **_summarize(result, show_cases=True)}
        emit("benchmark_compared", f"benchmark_{kind}", suite=suite, split=eff, parent=parent, candidate=cand, **_summarize(result, show_cases=True))  # which incidents got better or worse, so the gate's sentence can name them
    return results


# Development cases the version may be tuned on: the 4 controlled dev cases and the first 3 real AWS dev issues (a prefix of a sorted list, so the set is stable).
DEV_PLAN: list[tuple[str, str | None, int | None]] = [("controlled", "dev", None), ("petshop", "dev", 3)]
HELDOUT_PLAN: list[tuple[str, str | None, int | None]] = [("controlled", "heldout", None)]
# Held-out real AWS issues are optional: each one costs up to max_steps requests per version. Set options.heldout_petshop_cases to include them.


@node("benchmark_dev")
def benchmark_dev(state: State) -> dict:
    res = _benchmark_pairs(state, plans(state.get("options"))[0], "dev")
    return {"benchmarks": {**(state.get("benchmarks") or {}), "dev": res}, "_summary": {"pairs": len(res)}}


def after_benchmark_dev(state: State) -> str:
    if state.get("halt"):
        return END
    dev = (state.get("benchmarks") or {}).get("dev") or {}
    regressed = sum(v["summary"].get("regressed", 0) for v in dev.values())
    return "gate" if regressed else "benchmark_heldout"


@node("benchmark_heldout")
def benchmark_heldout(state: State) -> dict:
    n = int((state.get("options") or {}).get("heldout_petshop_cases") or 0)
    res = _benchmark_pairs(state, plans(state.get("options"))[1], "heldout")
    return {"benchmarks": {**(state.get("benchmarks") or {}), "heldout": res}, "_summary": {"pairs": len(res)}}


def _lookups(benchmark_id: str) -> int:
    """The tool calls a benchmark's runs made: what a version costs on the test incidents."""
    bm = benchmark.get(benchmark_id) or {"cases": []}
    return sum(sum(1 for s in rs.list_steps(c["run_id"]) if s["kind"] == "tool_call") for c in bm["cases"] if c.get("run_id"))
@node("gate")
def gate(state: State) -> dict:
    """Promotion rules. Plain code. No regression on dev or held-out, at least one improvement, held-out must have run. A person still has to approve."""
    emit = _emitter(state)
    parent, cand = state["active_version"], state["candidate_version"]
    bms = state.get("benchmarks") or {}
    reasons: list[str] = []
    improved = regressed = 0
    for part in ("dev", "heldout"):
        for key, pair in (bms.get(part) or {}).items():
            improved += pair["summary"].get("improved", 0)
            regressed += pair["summary"].get("regressed", 0)
            a, b = benchmark.get(pair["parent_id"]), benchmark.get(pair["candidate_id"])
            comp = benchmark.comparison(pair["parent_id"], pair["candidate_id"], withhold_heldout_outcomes=False)
            for r in versions.check_promotion(parent, cand, a, b, comp, reason="gate check"):
                if r not in reasons:
                    reasons.append(f"{part} {key}: {r}")
    notes: list[str] = []
    if parent != versions.active_version():
        reasons.append(f"{parent} is not the active version ({versions.active_version()}); a promotion must beat the version in use. Make {parent} active first, or reject.")
    if not bms.get("heldout"):
        reasons.append("held-out cases were not run, so promotion cannot be allowed")
    elif "petshop/heldout" not in bms["heldout"]:
        notes.append("Held-out real AWS cases were not run in this loop. Only the held-out training cases were.")
    cheaper_note = None
    if improved == 0 and state.get("cheaper") and not regressed:
        # A cheaper version cannot do better than a version that already solves everything: it passes when it does as well with fewer lookups.
        lookups = {"parent": 0, "candidate": 0}
        for part in ("dev", "heldout"):
            for pair in (bms.get(part) or {}).values():
                lookups["parent"] += _lookups(pair["parent_id"])
                lookups["candidate"] += _lookups(pair["candidate_id"])
        if lookups["candidate"] < lookups["parent"]:
            cheaper_note = f"It used {lookups['candidate']} lookups on the test incidents where {parent} used {lookups['parent']}, with the same results."
            notes.append(cheaper_note)
        else:
            reasons.append(f"it did not use fewer lookups than {parent} ({lookups['candidate']} against {lookups['parent']})")
    elif improved == 0:
        reasons.append("no case improved on dev or held-out")
    if regressed:
        reasons.append(f"{regressed} case(s) regressed")
    allowed = not reasons
    result = {"allowed": allowed, "reasons": reasons, "improved": improved, "regressed": regressed, "notes": notes, "cheaper": cheaper_note}
    emit("gate_result", "gate", **result, note="The gate allows a request for approval. It never activates a version.")
    update: dict = {"gate": result, "_summary": {"allowed": allowed}}
    if not allowed:
        update["outcome"] = "gate_blocked"
    return update


def after_gate(state: State) -> str:
    if state.get("halt"):
        return END
    if (state.get("gate") or {}).get("allowed"):
        return "await_approval"
    return "retry_improve" if (state.get("options") or {}).get("gate_retry") and int(state.get("gate_attempt") or 0) < 1 else END
@node("retry_improve")
def retry_improve(state: State) -> dict:
    """One more draft, with the gate's reasons in front of the improver. The blocked candidate stays on disk, unused."""
    reasons = list((state.get("gate") or {}).get("reasons") or [])[:8]
    for part in ("dev", "heldout"):  # per-suite outcomes, as counts: no case ids go to the improver
        for key, pair in ((state.get("benchmarks") or {}).get(part) or {}).items():
            s = pair.get("summary") or {}
            reasons.append(f"Outcome on {key}: {s.get('improved', 0)} better, {s.get('regressed', 0)} worse, {s.get('unchanged', 0)} the same")
    _emitter(state)("gate_retry", "gate", reasons=reasons, blocked=state.get("candidate_version"), note="The gate blocked the first candidate. The improver gets one more try with the gate's reasons.")
    return {"gate_attempt": 1, "gate_feedback": reasons, "attempt": 0, "planned_version": None, "validation": {}, "candidate_version": None, "benchmarks": {}, "outcome": None, "_summary": {"retry": True}}


@node("await_approval")
def await_approval(state: State) -> dict:
    """Human in the loop: LangGraph pauses here. Approve or Reject in the UI resumes the graph."""
    emit = _emitter(state)
    if (store.get_run(state["run_id"]) or {}).get("status") != "awaiting_approval":  # on resume this code runs again: do not announce twice
        store.update_run(state["run_id"], status="awaiting_approval", candidate_version=state.get("candidate_version"))
        emit("awaiting_approval", "await_approval", version=state.get("candidate_version"), parent=state["active_version"], gate=state.get("gate"))
    decision = interrupt({"kind": "approval", "version": state.get("candidate_version")})
    store.update_run(state["run_id"], status="running")
    approved = bool((decision or {}).get("approved"))
    emit("approval_recorded", "await_approval", approved=approved, reason=(decision or {}).get("reason", ""))
    return {"approval": {"approved": approved, "reason": (decision or {}).get("reason", "")}, "_summary": {"approved": approved}}


def after_approval(state: State) -> str:
    return "activate" if (state.get("approval") or {}).get("approved") else "human_rejected"


@node("human_rejected")
def human_rejected(state: State) -> dict:
    _emitter(state)("rejected", "await_approval", version=state.get("candidate_version"), reason=(state.get("approval") or {}).get("reason", ""))
    return {"outcome": "human_rejected", "_summary": {"outcome": "human_rejected"}}


@node("activate")
def activate(state: State) -> dict:
    """Makes the approved version the active one, through the existing promotion guard. No restart: versions are read from disk on every call."""
    emit = _emitter(state)
    cand = state["candidate_version"]
    dev = (state.get("benchmarks") or {}).get("dev") or {}
    key = "controlled/dev" if "controlled/dev" in dev else next(iter(dev), None)
    pair = dev.get(key) if key else None
    a = benchmark.get(pair["parent_id"]) if pair else None
    b = benchmark.get(pair["candidate_id"]) if pair else None
    comp = benchmark.comparison(pair["parent_id"], pair["candidate_id"], withhold_heldout_outcomes=False) if pair else None
    reason = f"Approved by a person in orchestrator run {state['run_id']}. " + ((state.get("approval") or {}).get("reason") or "")
    out = versions.activate(cand, a, b, comp, reason.strip(), actor="orchestrator-approval")
    emit("activated", "activate", version=cand, parent=state["active_version"], forced=out.get("forced"))
    return {"outcome": "activated", "_summary": {"active": cand}}


# ------------------------------------------------------------------ build
def route_start(state: State) -> str:
    return "improve" if state.get("mode") == "improve_only" else "ingest"


def build_graph(checkpointer) -> Any:
    g = StateGraph(State)
    for name, fn in [("ingest", ingest), ("detect", detect), ("investigate", investigate), ("judge", judge), ("repair_plan", repair_plan), ("repair_explain", repair_explain), ("repair_gate", repair_gate), ("repair_approval", repair_approval), ("repair_simulate", repair_simulate), ("after_repair", after_repair_node), ("skip_improve", skip_improve), ("finish_passed", finish_passed), ("improve", improve),
                     ("validate", validate), ("draft_rejected", draft_rejected), ("write_version", write_version), ("benchmark_dev", benchmark_dev),
                     ("benchmark_heldout", benchmark_heldout), ("gate", gate), ("retry_improve", retry_improve), ("await_approval", await_approval), ("human_rejected", human_rejected), ("activate", activate)]:
        g.add_node(name, fn)
    g.add_conditional_edges(START, route_start, {"improve": "improve", "ingest": "ingest"})
    g.add_conditional_edges("ingest", _route("ingest", "detect"), {"detect": "detect", END: END})
    g.add_conditional_edges("detect", _route("detect", "investigate"), {"investigate": "investigate", END: END})
    g.add_conditional_edges("investigate", _route("investigate", "judge"), {"judge": "judge", END: END})
    g.add_conditional_edges("judge", _route("judge", "repair_plan"), {"repair_plan": "repair_plan", END: END})
    g.add_conditional_edges("repair_plan", _route("repair_plan", "repair_explain"), {"repair_explain": "repair_explain", END: END})
    g.add_conditional_edges("repair_explain", _route("repair_explain", "repair_gate"), {"repair_gate": "repair_gate", END: END})
    g.add_conditional_edges("repair_gate", after_repair_gate, {"repair_simulate": "repair_simulate", "repair_approval": "repair_approval", "after_repair": "after_repair", END: END})
    g.add_conditional_edges("repair_approval", after_repair_approval, {"repair_simulate": "repair_simulate", "after_repair": "after_repair"})
    g.add_edge("repair_simulate", "after_repair")
    g.add_conditional_edges("after_repair", after_repair, {"improve": "improve", "finish_passed": "finish_passed", "skip_improve": "skip_improve", END: END})
    g.add_edge("finish_passed", END)
    g.add_edge("skip_improve", END)
    g.add_conditional_edges("improve", _route("improve", "validate"), {"validate": "validate", END: END})
    g.add_conditional_edges("validate", after_validate, {"write_version": "write_version", "improve": "improve", "draft_rejected": "draft_rejected", END: END})
    g.add_edge("draft_rejected", END)
    g.add_conditional_edges("write_version", _route("write_version", "benchmark_dev"), {"benchmark_dev": "benchmark_dev", END: END})
    g.add_conditional_edges("benchmark_dev", after_benchmark_dev, {"gate": "gate", "benchmark_heldout": "benchmark_heldout", END: END})
    g.add_conditional_edges("benchmark_heldout", _route("benchmark_heldout", "gate"), {"gate": "gate", END: END})
    g.add_conditional_edges("gate", after_gate, {"await_approval": "await_approval", "retry_improve": "retry_improve", END: END})
    g.add_edge("retry_improve", "improve")
    g.add_conditional_edges("await_approval", after_approval, {"activate": "activate", "human_rejected": "human_rejected"})
    g.add_edge("human_rejected", END)
    g.add_edge("activate", END)
    return g.compile(checkpointer=checkpointer)


# ------------------------------------------------------------------ budget
def plans(options: dict | None = None) -> tuple[list, list]:
    """The cases a loop is measured on: the fixed test set when a shift gives one, otherwise the usual development and held-out cases."""
    fixed = (options or {}).get("test_set")
    if fixed:
        items = [(s, sp, cap) for s, sp, cap in fixed]
        return [i for i in items if proposals.effective_split(i[0], i[1]) == "dev"], [i for i in items if proposals.effective_split(i[0], i[1]) == "heldout"]
    n = int((options or {}).get("heldout_petshop_cases") or 0)
    return DEV_PLAN, HELDOUT_PLAN + ([("petshop", "heldout", n)] if n > 0 else [])


def estimate_loop(version: str, provider, options: dict | None = None) -> dict:
    """Worst-case free-model requests of one full loop: one investigation, the improver agent, and the candidate's benchmarks (the parent's are free when a saved result is reusable).
    The candidate is assumed to have the parent's step limit."""
    steps = versions.config_for(version).limits.max_steps
    dev, held = plans(options)
    bench = parent_bench = 0
    for suite, split, cap in dev + held:
        cases = len(_expected_cases(suite, split, cap))
        bench += cases * steps
        if _find_reusable(version, suite, split, provider, cap) is None:
            parent_bench += cases * steps
    from ..agents.improver_agent import MAX_MODEL_CALLS
    parts = {"investigation": steps, "improver": MAX_MODEL_CALLS, "candidate_benchmarks": bench, "parent_benchmarks_not_saved": parent_bench}
    return {"parts": parts, "total": sum(parts.values()), "investigation_only": steps}
