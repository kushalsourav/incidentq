"""Worlds for the MCP indirect-leak tests (task 6.6, Requirements 10.13 to 10.20, 10.29).

A "world" is a temporary database plus a temporary manifest directory. Three worlds are built from the same four controlled cases:

  dev      the committed labels, split `dev`
  swapped  the same cases and evidence with every Label_Field replaced (root-cause text, component, mechanism words, supporting and
           contradicting evidence, notes; the healthy and the insufficient-evidence cases exchange their outcomes). Only labels differ.
  heldout  the committed labels, split `heldout`, with neutral incident ids and file names (the `ctrl_*` ids are an accepted, disclosed residual)

The same scripted runs, evaluations, proposals and benchmarks are created in every world, then every MCP tool is called over real stdio
(the `mcp` package) and the underlying service functions are called directly. The outputs are kept so that tests only analyse them.
Only INSERTs into the temporary database are made; nothing touches backend/data.
"""
from __future__ import annotations
import copy
import json
import os
import re
import shutil
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
import anyio
import pytest
from fastapi.testclient import TestClient
from app.api_investigations import provider_source
from app.evaluation import service as evaluation_service
from app.improvement import benchmark, proposals
from app.main import app
from tests import historical_rows as H
from tests.conftest import UNLABELED_FIXTURE
from tests.fakes import FakeSource, ScriptedProvider, final, tool

REPO = Path(__file__).resolve().parents[2]
CASES = ("case_001", "case_002", "case_003", "case_004")
CLAIM_SUMMARY = "The alert looks transient and the system healthy; the evidence is insufficient to say more."  # Investigator-produced answer text
ABSTAIN_SUMMARY = "Evidence is insufficient; this may be a transient condition."
CITED_LINE = {"case_001": 5, "case_002": 3, "case_003": 5, "case_004": 3}  # a context line in every label variant, so failures do not depend on the label
OUTCOME_WORD = re.compile(r"insufficient|healthy|false alarm|transient|root cause", re.IGNORECASE)


def build_manifests(dst: Path, variant: str) -> None:
    # Only the four dev cases: the held-out files in the same folder have their own tests (tests/test_heldout_cases.py)
    shutil.copytree(REPO / "datasets" / "controlled", dst, ignore=shutil.ignore_patterns("case_00[5-9]*", "*.md"))
    paths = sorted(dst.glob("case_*_manifest.json"))
    raws = {p.name[:8]: json.loads(p.read_text()) for p in paths}
    if variant == "swapped":
        for case in ("case_001", "case_003"):
            truth = raws[case]["ground_truth"]
            ev = truth["evidence"]
            ev["supporting"], ev["contradicting"] = ev["contradicting"], ev["supporting"]
            truth["root_cause"] = {"text": f"zzq sentinel handshake loop in cache-gw {case}", "component": "cache-gw", "aliases": ["zzq cache"],
                                   "mechanism_groups": [["zzq handshake loop"]]}
            raws[case]["notes"] = f"ZZQ-SENTINEL-NOTE {case}"
        a, b = raws["case_002"], raws["case_004"]
        for key in ("expected_outcome", "ground_truth", "notes"):
            a[key], b[key] = b[key], a[key]
    elif variant == "heldout":
        for i, case in enumerate(CASES, 1):
            raw = raws[case]
            raw["split"], raw["incident_id"] = "heldout", f"held_{i}"
            (dst / raw["evidence_file"]).rename(dst / f"held_{i}.jsonl")
            raw["evidence_file"] = f"held_{i}.jsonl"
    for p in paths:
        p.write_text(json.dumps(raws[p.name[:8]], indent=1))
        if variant == "heldout":
            p.rename(p.with_name(f"held_{CASES.index(p.name[:8]) + 1}_manifest.json"))


def label_strings(manifest_dir: Path) -> list[str]:
    """Label_Field text that must never be served: root-cause text and evaluator notes."""
    out = []
    for p in sorted(manifest_dir.glob("*_manifest.json")):
        raw = json.loads(p.read_text())
        rc = raw["ground_truth"].get("root_cause")
        out += [s for s in ((rc or {}).get("text"), raw.get("notes")) if s]
    return out


@dataclass
class World:
    name: str
    manifest_dir: Path
    incident_of: dict[str, str] = field(default_factory=dict)     # case id -> incident id
    ids: dict[str, str] = field(default_factory=dict)             # symbol -> real id
    hist_ids: dict[str, str] = field(default_factory=dict)        # case id -> id of the historical-shape copy of its claim evaluation
    out: dict[str, Any] = field(default_factory=dict)             # MCP call label -> parsed output
    svc: dict[str, Any] = field(default_factory=dict)             # service-function label -> output
    proposal_status: dict[str, int] = field(default_factory=dict)
    labels: list[str] = field(default_factory=list)

    def symbolic(self, obj: Any) -> Any:
        """Replace real ids by symbols and drop timestamps and hashes, so that worlds can be compared."""
        # A historical-shape copy has the same created_at as the row it was copied from, so which of the two a "latest" lookup returns is arbitrary.
        # Both are served identically (tested), so they share one symbol.
        pairs = [(real, sym) for sym, real in self.ids.items()] + [(real, f"eval:{case}:claim") for case, real in self.hist_ids.items()]
        pairs.sort(key=lambda p: -len(p[0]))
        ts, digest = re.compile(r"\d{4}-\d\d-\d\dT[\d:.]+(?:\+00:00|Z)?"), re.compile(r"\b[0-9a-f]{64}\b")

        def walk(v):
            if isinstance(v, str):
                for real, sym in pairs:
                    v = v.replace(real, sym)
                return digest.sub("<hash>", ts.sub("<ts>", v))
            if isinstance(v, dict):
                return {walk(k): walk(x) for k, x in v.items()}
            if isinstance(v, list):
                return [walk(x) for x in v]
            return v
        return walk(copy.deepcopy(obj))


def _roundtrip(obj):
    return json.loads(json.dumps(obj, default=str))


def build_world(name: str, variant: str, root: Path) -> World:
    manifest_dir = root / f"{name}_manifests"
    build_manifests(manifest_dir, variant)
    w = World(name, manifest_dir, labels=label_strings(manifest_dir))
    with pytest.MonkeyPatch.context() as mp:
        mp.setenv("INCIDENTIQ_DB_PATH", str(root / f"{name}.sqlite"))
        mp.setenv("INCIDENTIQ_BENCHMARK_DIR", str(manifest_dir))
        mp.setenv("INCIDENTIQ_ENV_FILE", str(root / "no-such.env"))
        mp.setenv("INCIDENTIQ_MODEL_MIN_INTERVAL_S", "0")
        mp.setenv("INCIDENTIQ_MIN_LOOKUPS", "0")
        mp.setenv("INCIDENTIQ_SEED_ALL_CASES", "on")  # these worlds use every controlled case, not only the ten of the catalog
        for var in ("INCIDENTIQ_MODEL_PROVIDER", "INCIDENTIQ_MODEL_ID", "INCIDENTIQ_MODEL_API_KEY", "INCIDENTIQ_MODEL_BASE_URL", "INCIDENTIQ_MODEL_POLICY",
                    "INCIDENTIQ_PUBLIC_DEMO", "INCIDENTIQ_HIDE_HELDOUT_LABELS", "INCIDENTIQ_SCHEDULER"):
            mp.delenv(var, raising=False)
        assert os.environ["INCIDENTIQ_DB_PATH"].startswith(str(root))  # never the real database
        try:
            with TestClient(app) as client:
                _populate(w, client, variant)
            _collect(w)
        finally:
            app.dependency_overrides.clear()
    return w


def _use(provider) -> None:
    app.dependency_overrides[provider_source] = lambda: FakeSource(provider)


def _evidence_by_line(client, incident_id: str) -> dict[int, str]:
    return {r["source_line"]: r["id"] for r in client.get(f"/api/incidents/{incident_id}/evidence").json()["items"]}


def _run_and_evaluate(client, incident_id: str, provider) -> tuple[str, str]:
    _use(provider)
    r = client.post(f"/api/incidents/{incident_id}/investigations")
    assert r.status_code in (200, 201, 202), r.text
    run_id = r.json()["id"]
    e = client.post(f"/api/investigations/{run_id}/evaluations")
    assert e.status_code in (200, 201), e.text
    return run_id, e.json()["id"]


def _populate(w: World, client: TestClient, variant: str) -> None:
    ids = w.ids
    labeled = {}
    for p in sorted(w.manifest_dir.glob("*_manifest.json")):
        raw = json.loads(p.read_text())
        labeled[raw["case_id"]] = raw
    for case in CASES:
        raw = labeled[case]
        incident = w.incident_of[case] = raw["incident_id"]
        ids[f"inc:{case}"] = incident
        lines = _evidence_by_line(client, incident)
        cited = lines[CITED_LINE[case]]
        claim = ScriptedProvider([tool("search_evidence", {}), final(status="diagnosed", summary=CLAIM_SUMMARY, root_cause="backup caused outage",
                                                                    root_cause_evidence_ids=[cited], confidence=0.4)])
        abstain = ScriptedProvider([tool("search_evidence", {}), final(status="insufficient_evidence", summary=ABSTAIN_SUMMARY, confidence=0.3)])
        ids[f"run:{case}:abstain"], ids[f"eval:{case}:abstain"] = _run_and_evaluate(client, incident, abstain)
        ids[f"run:{case}:claim"], ids[f"eval:{case}:claim"] = _run_and_evaluate(client, incident, claim)
    # an unlabeled upload: it cites a row the run never retrieved, so it has a critical failure and a proposal like the labeled cases
    up = client.post("/api/incidents/upload", data={"title": "Unlabeled upload"}, files={"file": ("mine.jsonl", UNLABELED_FIXTURE, "application/x-ndjson")})
    assert up.status_code == 201, up.text
    upload = ids["inc:upload"] = up.json()["id"]
    lines = _evidence_by_line(client, upload)
    ids.update({f"ev:upload:{n}": real for n, real in lines.items()})  # the upload's evidence ids contain its random incident id
    script = [tool("search_evidence", {"service": "inventory"}), final(status="diagnosed", summary=CLAIM_SUMMARY, root_cause="queue backlog",
                                                                         root_cause_evidence_ids=[lines[1]], confidence=0.4)]
    ids["run:upload:claim"], ids["eval:upload:claim"] = _run_and_evaluate(client, upload, ScriptedProvider(script))
    # benchmarks over the four cases (inserted in the temporary database only)
    stamp = "2026-11-28T10:00:00+00:00", "2026-11-28T11:00:00+00:00"
    ids["bench:base"] = H.insert_benchmark("v1", stamp[0], [(w.incident_of[c], ids[f"run:{c}:abstain"], ids[f"eval:{c}:abstain"]) for c in CASES])
    ids["bench:cand"] = H.insert_benchmark("v2", stamp[1], [(w.incident_of[c], ids[f"run:{c}:claim"], ids[f"eval:{c}:claim"]) for c in CASES])
    # rows in the shape older code stored, for the same runs (the evaluation outcome text is the world's own label)
    for case in CASES:
        outcome = labeled[case]["expected_outcome"]
        w.hist_ids[case] = H.insert_historical_evaluation(ids[f"eval:{case}:claim"], outcome)
    # proposals through the real endpoint; held-out evaluations are refused by design
    for case in (*CASES, "upload"):
        r = client.post(f"/api/evaluations/{ids[f'eval:{case}:claim']}/proposals")
        w.proposal_status[case] = r.status_code
        if r.status_code == 201:
            ids[f"prop:{case}"] = r.json()["id"]
    if variant != "heldout":  # one only: two stored proposals with the same created_at would be ordered by their random ids
        ids["prop:case_004:hist"] = H.insert_historical_proposal(w.hist_ids["case_004"])


async def _mcp_calls(db: str, calls: list[tuple[str, str, dict]]) -> tuple[list[str], dict[str, Any]]:
    from mcp import ClientSession, StdioServerParameters
    from mcp.client.stdio import stdio_client
    backend = Path(__file__).resolve().parents[1]
    params = StdioServerParameters(command=sys.executable, args=[str(backend / "mcp_server" / "run.py")], cwd="/", env={**os.environ, "INCIDENTIQ_DB_PATH": db})
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tool_names = [t.name for t in (await session.list_tools()).tools]
            results = {}
            for label, name, args in calls:
                results[label] = json.loads((await session.call_tool(name, args)).content[0].text)
            return tool_names, results


def mcp_call_plan(w: World) -> list[tuple[str, str, dict]]:
    ids = w.ids
    plan: list[tuple[str, str, dict]] = [
        ("list_incidents", "list_incidents", {}), ("list_regression_failures", "list_regression_failures", {}), ("list_proposals", "list_proposals", {}),
        ("list_agent_versions", "list_agent_versions", {}), ("benchmark_list", "compare_benchmarks", {}),
        ("compare:base:cand", "compare_benchmarks", {"baseline_benchmark_id": ids["bench:base"], "candidate_benchmark_id": ids["bench:cand"]}),
        ("compare:cand:base", "compare_benchmarks", {"baseline_benchmark_id": ids["bench:cand"], "candidate_benchmark_id": ids["bench:base"]}),
        ("error:compare", "compare_benchmarks", {"baseline_benchmark_id": "bench_nope", "candidate_benchmark_id": ids["bench:cand"]}),
        ("error:get_incident", "get_incident", {"incident_id": "inc_nope"}), ("error:search_evidence", "search_evidence", {"incident_id": "inc_nope"}),
        ("error:get_investigation", "get_investigation", {"run_id": "run_nope"}), ("error:get_evaluation", "get_evaluation", {"evaluation_id": "eval_nope"}),
        ("error:get_proposal", "get_proposal", {"proposal_id": "prop_nope"}),
    ]
    for case in (*CASES, "upload"):
        inc = ids[f"inc:{case}"]
        plan += [(f"get_incident:{case}", "get_incident", {"incident_id": inc}),
                 (f"search_evidence:{case}", "search_evidence", {"incident_id": inc, "limit": 50}),
                 (f"get_investigation:{case}:claim", "get_investigation", {"run_id": ids[f"run:{case}:claim"]}),
                 (f"get_evaluation:{case}:claim", "get_evaluation", {"evaluation_id": ids[f"eval:{case}:claim"]})]
        if case != "upload":
            plan += [(f"get_investigation:{case}:abstain", "get_investigation", {"run_id": ids[f"run:{case}:abstain"]}),
                     (f"get_evaluation:{case}:abstain", "get_evaluation", {"evaluation_id": ids[f"eval:{case}:abstain"]}),
                     (f"get_evaluation:{case}:hist", "get_evaluation", {"evaluation_id": w.hist_ids[case]})]
        if f"prop:{case}" in ids:
            plan.append((f"get_proposal:{case}", "get_proposal", {"proposal_id": ids[f"prop:{case}"]}))
    if "prop:case_004:hist" in ids:
        plan.append(("get_proposal:case_004:hist", "get_proposal", {"proposal_id": ids["prop:case_004:hist"]}))
    return plan


def _collect(w: World) -> None:
    db = os.environ["INCIDENTIQ_DB_PATH"]
    tool_names, w.out = anyio.run(_mcp_calls, db, mcp_call_plan(w))
    w.svc["tool_names"] = tool_names
    ids = w.ids
    for case in CASES:
        for kind in ("claim", "abstain"):
            ev = ids[f"eval:{case}:{kind}"]
            w.svc[f"get_evaluation:{case}:{kind}"] = _roundtrip(evaluation_service.get_evaluation(ev, include_ground_truth=False))
            w.svc[f"strip:{case}:{kind}"] = _roundtrip(evaluation_service.strip_label_details(
                evaluation_service.get_evaluation(ev, include_ground_truth=False, withhold_heldout_outcomes=False), heldout=evaluation_service.is_heldout_incident(w.incident_of[case])))
        w.svc[f"get_evaluation:{case}:hist"] = _roundtrip(evaluation_service.get_evaluation(w.hist_ids[case], include_ground_truth=False))
    w.svc["proposals"] = _roundtrip(proposals.list_proposals())
    w.svc["kiro_tasks"] = {sym: proposals.kiro_task(real) for sym, real in ids.items() if sym.startswith("prop:")}
    w.svc["comparison"] = _roundtrip(benchmark.comparison(ids["bench:base"], ids["bench:cand"]))
    w.svc["regressions"] = _roundtrip(benchmark.regressions(30))
    w.svc["label_text_in_proposals"] = [proposals.contains_label_text(t) for t in w.svc["kiro_tasks"].values()]
    w.svc["label_text_in_mcp_proposals"] = [proposals.contains_label_text(json.dumps(v)) for k, v in w.out.items() if k.startswith("get_proposal:")]
