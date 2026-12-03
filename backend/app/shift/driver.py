"""A shift: a few unseen incidents, one after another, then one round of learning from the ones the champion could not solve.
It adds no new analysis. Each incident is an ordinary live orchestrator run (page, investigate, referee, repair), and the learning round is an ordinary improve run
(improver, validator, fixed test set, gate, one person's decision). The driver starts them in order, keeps the failure bank, and writes the story as events.
Nothing here promotes a version: only the person's answer to the promotion card does."""
from __future__ import annotations
import threading
import time
from ..improvement import versions
from ..live import replay
from ..orchestrator import service
from ..orchestrator import store as orch
from ..store import get_incident
from . import plan as shift_plan
from . import store
MAX_WAIT_INCIDENT_S = 20 * 60
MAX_WAIT_LEARNING_S = 120 * 60
MAX_WAIT_DECISION_S = 60 * 60
POLL_S = 1.0
class ShiftError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
# Events of a sub-run that the shift story repeats, and the name they get there.
MIRROR = {"anomaly_detected": "paged", "repair_simulated": "repair_simulated", "repair_left_for_person": "repair_left_for_person", "recovery_checked": "recovery_checked",
          "improver_stopped": "improver_stopped", "draft_ready": "drafted", "champion_rerun": "champion_rerun", "benchmark_compared": "benchmark_compared",
          "gate_result": "gate_result", "gate_retry": "gate_retry", "validation_result": "draft_checked"}
def _emit(sid: str, kind: str, **data) -> None:
    store.add_event(sid, kind, data)
def _stop_requested(sid: str) -> bool:
    s = store.get(sid)
    return bool(s and (s["state"].get("stop_requested") or s["status"] in store.TERMINAL))
def request_stop(sid: str) -> dict | None:
    s = store.get(sid)
    if s is None or s["status"] in store.TERMINAL:
        return s
    store.update(sid, state={**s["state"], "stop_requested": True})
    return store.get(sid)
def _wait(sid: str, run_id: str, index: int | None, timeout: float, on_waiting=None) -> dict:
    """Waits for a sub-run to finish, copying the events the shift story needs. `on_waiting` is called once when the run pauses for a person. Returns the run."""
    seen = 0
    deadline = time.monotonic() + timeout
    waited = False
    while True:
        for e in orch.events_after(run_id, seen, 500):
            seen = e["id"]
            kind = MIRROR.get(e["kind"])
            if kind and not (e["kind"] == "validation_result" and e["data"].get("source") != "validator"):
                _emit(sid, kind, run_id=run_id, index=index, **{k: v for k, v in e["data"].items() if k not in ("run_id", "index")})
        run = orch.get_run(run_id) or {}
        if run.get("status") in ("completed", "failed"):
            for e in orch.events_after(run_id, seen, 500):  # events written just before the status changed
                kind = MIRROR.get(e["kind"])
                if kind and not (e["kind"] == "validation_result" and e["data"].get("source") != "validator"):
                    _emit(sid, kind, run_id=run_id, index=index, **{k: v for k, v in e["data"].items() if k not in ("run_id", "index")})
            return run
        if run.get("status") == "awaiting_approval" and on_waiting and not waited:
            waited = True
            on_waiting(run)
            deadline = time.monotonic() + MAX_WAIT_DECISION_S
        elif run.get("status") == "running" and waited:
            waited = False
            deadline = time.monotonic() + timeout
        if time.monotonic() > deadline:
            raise ShiftError("timeout", "A step took too long, so the shift stopped.")
        time.sleep(POLL_S)
def _events(run_id: str) -> list[dict]:
    out, after = [], 0
    while True:
        batch = orch.events_after(run_id, after, 1000)
        if not batch:
            return out
        out.extend(batch)
        after = batch[-1]["id"]
def _last(events: list[dict], kind: str, **where) -> dict | None:
    for e in reversed(events):
        if e["kind"] == kind and all(e["data"].get(k) == v for k, v in where.items()):
            return e["data"]
    return None
def verdict_of(run: dict, events: list[dict]) -> str:
    """One plain word for how the investigation went. 'proven' means the referee passed it; the others are the ways it failed to."""
    state = run.get("state") or {}
    outcome = state.get("outcome")
    if outcome == "no_anomaly":
        return "no_alert"
    if outcome in ("budget", "failed") or run.get("status") == "failed":
        return "stopped"
    if state.get("passed"):
        return "proven"
    inv = _last(events, "agent_finished", agent="investigator") or {}
    if not inv.get("answer_status"):
        return "ran_out"
    return "declined" if inv["answer_status"] == "insufficient_evidence" else "not_proven"
def _start_incident(sid: str, source: str, speed: float, model: str, tag: str) -> tuple[dict, dict]:
    rep = replay.start("petshop", source, speed)
    try:
        run = service.start("live", incident_id=rep["incident_id"], replay_id=rep["id"],
                            options={"full_loop": False, "model": model, "shift": True, "shift_id": sid, "heldout_petshop_cases": 0, "tag": tag})
    except Exception:
        replay.request_stop(rep["id"])
        raise
    replay._update(rep["id"], orchestrator_run_id=run["id"])
    store.update(sid, current_run_id=run["id"])
    return rep, run
def _solve(sid: str, index: int, total: int, source: str, speed: float, model: str, tag: str) -> dict:
    """One incident through the champion. Returns what the shift keeps: verdict, ids, repair sentence."""
    version = versions.active_version()
    rep, run = _start_incident(sid, source, speed, model, tag)
    _emit(sid, "incident_started" if tag == "incident" else "rerun_started", index=index, total=total, run_id=run["id"], replay_id=rep["id"], incident_id=rep["incident_id"], version=version)
    try:
        done = _wait(sid, run["id"], index, MAX_WAIT_INCIDENT_S, on_waiting=lambda r: service.decide(r["id"], False, "A shift does not stop for a repair."))
    except ShiftError:
        replay.request_stop(rep["id"])
        raise
    events = _events(run["id"])
    verdict = verdict_of(done, events)
    state = done.get("state") or {}
    sim = _last(events, "repair_simulated")
    left = _last(events, "repair_left_for_person")
    inc = get_incident(rep["incident_id"]) or {}
    return {"index": index, "source": source, "run_id": run["id"], "incident_id": rep["incident_id"], "version": version, "title": inc.get("title"), "verdict": verdict,
            "passed": verdict == "proven", "investigation_run_id": state.get("investigation_run_id"), "evaluation_id": state.get("evaluation_id"),
            "repair": sim["sentence"] if sim else None, "left_for_person": bool(left), "message": (done.get("error") or state.get("error")) if verdict == "stopped" else None}
def _finish_incident(sid: str, r: dict) -> None:
    _emit(sid, "incident_finished", **{k: v for k, v in r.items() if k not in ("investigation_run_id", "evaluation_id")})
def _promote_card(sid: str, run: dict) -> None:
    state = (orch.get_run(run["id"]) or {}).get("state") or {}
    cand = state.get("candidate_version") or run.get("candidate_version")
    info = versions.get_version(cand) if cand else None
    spec = (info or {}).get("change_spec") or {}
    summaries = {}
    for part in ("dev", "heldout"):
        for key, pair in ((state.get("benchmarks") or {}).get(part) or {}).items():
            s = pair.get("summary") or {}
            summaries[key] = {"improved": s.get("improved", 0), "regressed": s.get("regressed", 0), "unchanged": s.get("unchanged", s.get("same", 0)), "total": s.get("total")}
    _emit(sid, "promote_ready", run_id=run["id"], candidate=cand, parent=state.get("active_version"), problem=spec.get("Problem"), change=spec.get("Change"), expected=spec.get("Expected effect"),
          risks=spec.get("Risks"), benchmarks=summaries, gate=state.get("gate"))
    store.update(sid, status="awaiting_decision")
def _learn(sid: str, bank: list[dict], speed: float, model: str) -> dict:
    """One round of learning from every banked failure together. Returns {outcome, candidate, activated}."""
    champion = versions.active_version()
    _emit(sid, "learning_started", failures=len(bank), champion=champion, test_set=shift_plan.test_set_size(), note="The improver reads all the banked failures together. It sees how the champion worked, not the right answers.")
    options = {"failure_cases": [{"incident_id": b["incident_id"], "run_id": b["investigation_run_id"], "evaluation_id": b["evaluation_id"]} for b in bank],
               "test_set": [list(t) for t in shift_plan.TEST_SET], "gate_retry": True, "shift": True, "shift_id": sid, "model": model, "full_loop": True}
    run = service.start("improve_only", options=options)
    store.update(sid, current_run_id=run["id"])
    _emit(sid, "learning_run", run_id=run["id"])
    def waiting(r: dict) -> None:
        _promote_card(sid, r)
    done = _wait(sid, run["id"], None, MAX_WAIT_LEARNING_S, on_waiting=waiting)
    s = store.get(sid)
    if s and s["status"] == "awaiting_decision":
        store.update(sid, status="running")
    state = done.get("state") or {}
    outcome = state.get("outcome") or ("failed" if done.get("status") == "failed" else "completed")
    approval = state.get("approval")
    if approval is not None:
        _emit(sid, "promotion_decided", approved=bool(approval.get("approved")), reason=approval.get("reason") or "", candidate=state.get("candidate_version"))
    text = {
        "activated": f"{state.get('candidate_version')} is now the champion.",
        "human_rejected": "You chose not to promote the new candidate. The champion stays.",
        "gate_blocked": "The gate blocked the candidate twice, so the round ended and the champion stays.",
        "draft_rejected": "The validator rejected the draft twice, so no new version was written.",
        "improver_error": "The improver stopped with an error and left no valid draft, so the round ended.",
        "budget": done.get("error") or "The free-model requests for today ran out.",
        "failed": done.get("error") or "The learning round stopped because of an error.",
    }.get(outcome, "The learning round ended.")
    _emit(sid, "learning_finished", outcome=outcome, candidate=state.get("candidate_version"), text=text, run_id=run["id"])
    return {"outcome": outcome, "candidate": state.get("candidate_version"), "activated": outcome == "activated"}
def _summary(results: list[dict], bank_n: int, learned: dict | None, reruns: list[dict], champion_start: str, champion_end: str, stopped: str | None, unlearned: int = 0) -> str:
    solved = sum(1 for r in results if r["passed"])
    scored = [r for r in results if r["verdict"] != "no_alert"]
    parts = [f"{solved} of {len(scored)} incident{'s were' if len(scored) != 1 else ' was'} proven" + (f" ({champion_start})." if champion_start == champion_end else f" ({champion_start} first, then {champion_end})." )]
    quiet = len(results) - len(scored)
    if quiet:
        parts.append(f"{quiet} other incident{'s' if quiet != 1 else ''} paged nobody (the entry service never changed), so {'they were' if quiet != 1 else 'it was'} set aside.")
    if stopped:
        parts.append(stopped)
    if learned:
        parts.append({"activated": f"The improver drafted {learned['candidate']}, the gate allowed it and you promoted it.",
                      "human_rejected": f"The improver drafted {learned['candidate']}, the gate allowed it and you did not promote it.",
                      "gate_blocked": "The improver's drafts were blocked by the gate, so nothing changed.",
                      "draft_rejected": "The improver's draft did not pass the validator, so nothing changed.",
                      "improver_error": "The improver stopped with an error, so nothing changed."}.get(learned["outcome"], "The learning round ended without a new version."))
    elif bank_n:
        parts.append(f"{bank_n} failure{'s' if bank_n != 1 else ''} stayed banked: no learning round ran.")
    if unlearned and learned:
        parts.append(f"{unlearned} later failure{'s' if unlearned != 1 else ''} stayed banked: a shift has one learning round.")
    if reruns:
        fixed = sum(1 for r in reruns if r["after"])
        parts.append((f"{champion_end} solved {fixed} of the {len(reruns)} case{'s' if len(reruns) != 1 else ''} it learned from. That shows the fix works on those cases, not that it holds on new ones: the fixed test set measured that."
                      if fixed else f"{champion_end} did not solve any of the {len(reruns)} case{'s' if len(reruns) != 1 else ''} it learned from."))
    return " ".join(parts)
def _run(sid: str, sources: list[str], target: int, speed: float, model: str) -> None:
    """`sources` holds the incidents to try, `target` how many must page. An incident whose entry service never changed pages nobody, so it is set aside and the next one is used."""
    results: list[dict] = []
    bank: list[dict] = []
    reruns: list[dict] = []
    learned: dict | None = None
    learned_from = 0
    stopped: str | None = None
    champion_start = versions.active_version()
    try:
        for source in sources:
            if _stop_requested(sid):
                stopped = "You stopped the shift."
                break
            if sum(1 for x in results if x["verdict"] != "no_alert") >= target:
                break
            r = _solve(sid, sum(1 for x in results if x["verdict"] != "no_alert"), target, source, speed, model, "incident")
            results.append(r)
            _finish_incident(sid, r)
            if r["verdict"] == "stopped":
                stopped = r["message"] or "The shift stopped because a step could not run."
                break
            if not r["passed"] and r["verdict"] != "no_alert":
                bank.append(r)
                _emit(sid, "bank_changed", count=len(bank))
            if len(bank) >= shift_plan.LEARN_AT and learned is None:
                learned_from = len(bank)
                learned = _learn(sid, bank, speed, model)
                if learned["outcome"] in ("budget", "failed"):
                    stopped = "The learning round could not finish."
                    break
        if not stopped and bank and learned is None and not _stop_requested(sid):
            learned_from = len(bank)
            learned = _learn(sid, bank, speed, model)
        if learned and learned["activated"] and not _stop_requested(sid):
            for j, b in enumerate(bank[:learned_from]):
                r = _solve(sid, j, learned_from, b["source"], speed, model, "rerun")
                rr = {"index": j, "before": False, "after": r["passed"], "title": r["title"], "run_id": r["run_id"], "verdict": r["verdict"]}
                reruns.append(rr)
                _emit(sid, "rerun_finished", **rr)
        champion_end = versions.active_version()
        text = _summary(results, len(bank) if not (learned and learned["activated"]) else 0, learned, reruns, champion_start, champion_end, stopped, len(bank) - learned_from)
        _emit(sid, "shift_finished", summary=text, champion_start=champion_start, champion_end=champion_end, stopped=bool(stopped), outcome=(learned or {}).get("outcome"))
        store.update(sid, status="stopped" if stopped else "completed", summary=text, champion_end=champion_end, current_run_id=None,
                     state={"results": [{k: v for k, v in r.items() if k not in ("investigation_run_id", "evaluation_id")} for r in results], "reruns": reruns, "learned": learned})
    except Exception as exc:  # noqa: BLE001 - recorded on the shift, in plain words first
        plain = str(exc) if isinstance(exc, (ShiftError, service.OrchestratorError, replay.ReplayError)) else "The shift stopped because of an internal error."
        _emit(sid, "shift_finished", summary=plain, champion_start=champion_start, champion_end=versions.active_version(), stopped=True, outcome="failed", technical=f"{type(exc).__name__}: {str(exc)[:300]}")
        store.update(sid, status="failed", error=plain, summary=plain, champion_end=versions.active_version(), current_run_id=None)
def start(n: int, speed: float, model: str = "auto", scenario: str | None = None) -> dict:
    """Checks that a shift can run now, then starts it in a thread. Raises ShiftError with a plain message and a code (conflict, unavailable, budget, empty)."""
    from ..investigator.provider import ProviderUnavailable, get_provider
    if store.active_shift() or orch.running_run() or any(r["status"] == "awaiting_approval" for r in orch.list_runs(20)):
        raise ShiftError("conflict", "A shift or another run is still active or waiting for a decision. Finish it first.")
    try:
        provider = get_provider(choice=model)
    except ProviderUnavailable as exc:
        raise ShiftError("unavailable", "No investigator model is set up on this machine." if "INCIDENTIQ_" in str(exc) else str(exc)[:200]) from exc
    n = max(1, min(shift_plan.MAX_INCIDENTS, int(n or shift_plan.DEFAULT_INCIDENTS)))
    budget = shift_plan.build(n, provider, choice=model)
    if not budget["available"]:
        raise ShiftError("unavailable", budget.get("reason") or "The model's daily allowance could not be read.")
    if not budget["sufficient"]:
        raise ShiftError("budget", f"Not enough free-model requests are left today for {n} incidents: up to {budget['total']} could be needed plus a reserve of {budget['reserve']}, and {budget['remaining']} are left. Try fewer incidents.")
    sources, replayed = shift_plan.pick_sources(n + shift_plan.SPARE_INCIDENTS, scenario)
    if not sources:
        raise ShiftError("empty", "No unseen PetShop incident is imported, so there is nothing to stream. Import the dataset first.")
    champion = versions.active_version()
    n = min(n, len(sources))
    sh = store.create(n, speed, champion, {"model": model, "sources": sources, "target": n, "scenario": scenario, "test_set": [list(t) for t in shift_plan.TEST_SET]})
    _emit(sh["id"], "shift_started", incidents=n, spares=len(sources) - n, champion=champion, model_id=provider.model_id, test_set=budget["test_set"], plan=budget["parts"], worst_case=budget["total"],
          replayed_before=replayed, speed=speed, note="Unseen incidents come first. The test set is fixed, small and never one of the incidents streamed.")
    threading.Thread(target=_run, args=(sh["id"], sources, n, speed, model), daemon=True).start()
    return store.get(sh["id"])  # type: ignore[return-value]
def decide(sid: str, approved: bool, reason: str) -> dict:
    """The person's answer to 'Promote the new candidate?'. It resumes the learning run, which activates the version through the usual promotion guard, or ends the round."""
    s = store.get(sid)
    if s is None:
        raise ShiftError("not_found", "Unknown shift")
    if s["status"] != "awaiting_decision" or not s.get("current_run_id"):
        raise ShiftError("conflict", "This shift is not waiting for a decision")
    service.decide(s["current_run_id"], approved, reason)
    return store.get(sid)  # type: ignore[return-value]
