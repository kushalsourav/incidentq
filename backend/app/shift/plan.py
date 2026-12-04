"""What a shift is made of, and what it could cost at most.
The incidents are unseen PetShop issues. The test set is fixed and small, and the same for both versions: it never includes an incident the shift streams, so a version is never measured on cases it was shown."""
from __future__ import annotations
import random
from functools import lru_cache
from ..improvement import benchmark, proposals, versions
from ..live import replay
DEFAULT_INCIDENTS = 3
MAX_INCIDENTS = 8
LEARN_AT = 1          # failures banked before the improver is asked to learn: the batch ends first, then it learns from all of them
MAX_ROUNDS = 1        # learning rounds in one shift
SPARE_INCIDENTS = 6   # extra incidents that may replace one whose entry service never changed (nobody is paged, so it costs no model requests)
# development cases it may be tuned on, held-out cases it never saw, and training cases
TEST_SET: list[tuple[str, str | None, int]] = [("petshop", "dev", 3), ("petshop", "heldout", 3), ("controlled", "dev", 2)]
REPAIR_AGENT_CALLS = 6
REPAIR_EXPLAIN_CALLS = 2
CANDIDATE_MAX_STEPS = 12  # the validator's upper bound for a draft, so the worst case is real
MAX_CONFIRMED = 5     # of the person's own confirmed incidents, in every test set
def test_set() -> list[tuple[str, str | None, int]]:
    """The fixed public cases, plus the person's own confirmed incidents when there are any: a new version must not get worse on any of them."""
    from .. import confirmed
    return TEST_SET + ([("confirmed", "dev", MAX_CONFIRMED)] if confirmed.incident_ids() else [])
def test_heldout_ids() -> list[str]:
    cap = next(c for s, sp, c in TEST_SET if s == "petshop" and sp == "heldout")
    return proposals.labeled_incidents("petshop", "heldout")[:cap]
@lru_cache(maxsize=512)
def would_page(source_id: str) -> bool:
    """True when the detector rules, run over everything this incident will stream, find a change on its entry service, so the stream would page someone.
    Data only: the entry service comes from the symptom record and no label is read. It lets a shift skip incidents that would page nobody, which would
    only cost the time of streaming them."""
    from ..detection.config import load_detection_config
    from ..detection.engine import detect
    from ..detection.service import load_rows
    from ..orchestrator.graph import ALARM_PREFIX, STREAM_DETECTION_VERSION
    rows = [r for r in load_rows([source_id]) if not (r.get("message") or "").startswith(ALARM_PREFIX)]
    entry = replay.entry_service(source_id)
    found = detect(rows, load_detection_config(STREAM_DETECTION_VERSION))["anomalies"]
    return any(a["category"] != "change" and (entry is None or a.get("service") == entry) for a in found)
def pick_sources(n: int, scenario: str | None = None, shuffle: bool = False) -> tuple[list[str], int]:
    """Unseen PetShop issues for a shift: never a test-set case, never the same twice, those not replayed before first, and those that would page somebody before
    those that would not. `shuffle` picks at random inside each group. Returns (ids, how many were replayed before)."""
    skip = set(test_heldout_ids())
    used = {r["source_incident_id"] for r in replay.list_replays(500)}
    pool = [c["id"] for c in replay.source_candidates("petshop", scenario) if c["id"] not in skip]
    fresh = [i for i in pool if i not in used]
    again = [i for i in pool if i in used]
    if shuffle:
        random.shuffle(fresh)
        random.shuffle(again)
    chosen: list[str] = []
    quiet: list[str] = []
    for group in (fresh, again):
        for i in group:
            if len(chosen) >= n:
                break
            (chosen if would_page(i) else quiet).append(i)
    chosen += quiet[: max(0, n - len(chosen))]
    return chosen, sum(1 for i in chosen if i in used)
def test_set_size() -> dict:
    out = {}
    for suite, split, cap in test_set():
        out[f"{suite}/{split}"] = min(cap, len(proposals.labeled_incidents(suite, split)))
    return out
def build(n: int, provider, champion: str | None = None, choice: str = "auto") -> dict:
    """Worst-case free-model requests of one shift, part by part, and whether the model's daily allowance covers them. The numbers are upper bounds."""
    from ..agents.improver_agent import MAX_MODEL_CALLS as IMPROVER_CALLS
    from ..investigator import model_policy as mp
    from ..orchestrator import graph as g
    n = max(1, min(MAX_INCIDENTS, n))
    champion = champion or versions.active_version()
    steps = versions.config_for(champion).limits.max_steps
    per_incident = steps + REPAIR_AGENT_CALLS + REPAIR_EXPLAIN_CALLS
    sizes = test_set_size()
    cases = sum(sizes.values())
    parent_bench = 0
    rerun_reasons: list[str] = []
    for suite, split, cap in test_set():
        found, why = g.reuse_report(champion, suite, split, provider, cap)
        if found is None:
            parent_bench += min(cap, sizes[f"{suite}/{split}"]) * steps
            if why and why != "no saved result":
                rerun_reasons.append(why)
    parts = {
        "incidents": n * per_incident,
        "improver": IMPROVER_CALLS * g.MAX_IMPROVE_ATTEMPTS * 2,                 # two drafts at most: the gate gets one retry
        "candidate_benchmarks": cases * CANDIDATE_MAX_STEPS * 2,
        "champion_benchmarks": parent_bench,
        "failure_bank_reruns": n * (CANDIDATE_MAX_STEPS + REPAIR_AGENT_CALLS + REPAIR_EXPLAIN_CALLS),
    }
    total = sum(parts.values())
    reserve = benchmark.reserve_requests()
    out = {"incidents": n, "champion": champion, "model_id": provider.model_id, "parts": parts, "total": total, "reserve": reserve, "test_set": sizes,
           "champion_rerun": sorted(set(rerun_reasons)), "learns_at": LEARN_AT}
    if not mp.is_remote_free(provider):
        return {**out, "available": True, "limited": False, "remaining": None, "sufficient": True}
    cap = provider.capacity() if hasattr(provider, "capacity") else {"available": False}
    if not cap.get("available"):
        return {**out, "available": False, "reason": "The daily request count could not be read."}
    free = cap["free_model_daily_requests"]
    remaining = free["remaining"]
    return {**out, "available": True, "limited": True, "remaining": remaining, "limit": free.get("limit"), "sufficient": remaining >= total + reserve, "resets_at": g.reset_words(provider)}
