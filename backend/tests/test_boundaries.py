"""Ground-truth isolation, secret handling and structural boundary tests."""
import ast
import json
import shutil
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from app.api_investigations import provider_source
from app.main import app
from tests.conftest import dump_tables
from tests.fakes import FakeSource, ScriptedProvider, final, tool

REPO = Path(__file__).resolve().parents[2]
SENTINEL = "CANARY-7f3a91-DO-NOT-LEAK"
PACKAGE = REPO / "backend" / "app" / "investigator"


@pytest.fixture
def canary_client(tmp_path, monkeypatch):
    bench = tmp_path / "bench"
    bench.mkdir()
    shutil.copy(REPO / "datasets" / "controlled" / "case_001.jsonl", bench / "case_001.jsonl")
    manifest = json.loads((REPO / "datasets" / "controlled" / "case_001_manifest.json").read_text())
    manifest["ground_truth"]["root_cause"]["text"] += f" {SENTINEL}"
    manifest["notes"] += f" {SENTINEL}"
    manifest["ground_truth"]["root_cause"]["aliases"].append(SENTINEL.lower())
    (bench / "case_001_manifest.json").write_text(json.dumps(manifest))
    monkeypatch.setenv("INCIDENTIQ_BENCHMARK_DIR", str(bench))
    with TestClient(app) as c:
        yield c


def test_label_canary_never_reaches_investigator_or_public_surface(canary_client, evidence_ids_fn=None):
    client = canary_client
    rows = client.get("/api/incidents/sample_checkout/evidence").json()["items"]
    ids = {r["source_line"]: r["id"] for r in rows}
    provider = ScriptedProvider([tool("search_evidence", {}), tool("list_services", {}, "c2"), tool("service_summary", {"service": "payment-api"}, "c3"),
                                 tool("get_evidence", {"evidence_id": ids[2]}, "c4"),
                                 final(status="diagnosed", root_cause="payment-api connection pool exhaustion", root_cause_evidence_ids=[ids[2], ids[3]])])
    app.dependency_overrides[provider_source] = lambda: FakeSource(provider)
    run_id = client.post("/api/incidents/sample_checkout/investigations").json()["id"]
    pages = [client.get(p).text for p in ("/api/incidents", "/api/incidents/sample_checkout", "/api/incidents/sample_checkout/evidence", "/health",
                                          f"/api/incidents/sample_checkout/investigations", f"/api/investigations/{run_id}", f"/api/investigations/{run_id}/steps", f"/api/evidence/{ids[2]}")]
    assert json.loads(pages[-3])["status"] == "succeeded"
    blob = json.dumps(provider.requests) + "".join(pages) + dump_tables()
    assert SENTINEL not in blob and SENTINEL.lower() not in blob
    for forbidden in ("ground_truth", "expected_outcome", "mechanism_groups", "payment-api connection-pool exhaustion"):
        assert forbidden not in blob, forbidden
    # After the run is saved, the evaluation report (and only it) shows the label.
    ev_id = client.post(f"/api/investigations/{run_id}/evaluations").json()["id"]
    from app.store import connect
    with connect() as c:
        stored = json.dumps([dict(r) for r in c.execute("SELECT * FROM evaluations")])
    assert SENTINEL not in stored  # evaluation rows keep a hash, not label text
    assert SENTINEL in client.get(f"/api/evaluations/{ev_id}").text


def test_investigator_package_does_not_import_evaluator_or_labels():
    banned = ("evaluation", "labels", "cases", "benchmark_dir")
    for path in PACKAGE.glob("*.py"):
        tree = ast.parse(path.read_text())
        for node in ast.walk(tree):
            names = []
            if isinstance(node, ast.Import):
                names = [a.name for a in node.names]
            elif isinstance(node, ast.ImportFrom):
                names = [(node.module or "")] + [a.name for a in node.names]
            for name in names:
                assert not any(part in banned for part in name.split(".")), f"{path.name} imports {name}"
        text = path.read_text()
        assert "datasets" not in text and "_manifest" not in text and "ground_truth" not in text, path.name


def test_agent_config_and_prompt_contain_no_labels():
    text = "".join(p.read_text() for p in (REPO / "backend" / "agent_config").glob("*"))
    for word in ("ground_truth", "expected_outcome", "connection pool", "certificate", "payment-api"):
        assert word not in text.lower()


def test_evaluation_never_imports_into_investigator_direction_is_one_way():
    # metrics.py must stay pure: no I/O or investigator imports
    tree = ast.parse((REPO / "backend" / "app" / "evaluation" / "metrics.py").read_text())
    imported = {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)} | {a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
    assert not any(m and ("investigator" in m or "store" in m or "sqlite3" in m) for m in imported)


def test_api_key_never_stored_or_returned(client, monkeypatch, use_provider):
    secret = "sk-test-SUPER-SECRET-KEY-123"
    monkeypatch.setenv("INCIDENTIQ_MODEL_API_KEY", secret)
    use_provider(ScriptedProvider([tool("list_services", {}), final(status="insufficient_evidence")]))
    r = client.post("/api/incidents/sample_checkout/investigations")
    body = r.text + client.get("/health").text + client.get(f"/api/investigations/{r.json()['id']}/steps").text
    assert secret not in body and secret not in dump_tables()


def test_cors_allows_only_get_and_post():
    cors = next(m for m in app.user_middleware if m.cls.__name__ == "CORSMiddleware")
    assert set(cors.kwargs["allow_methods"]) == {"GET", "POST"}

# ---- Held-out controlled cases: identifiers, label text and gate checks (Tasks 11.3 controlled part, 11.6, 11.8) ----
# Assertion messages give counts and file names only. They never print label text or the prompt text.
import re
import subprocess
import sys
from app.improvement import proposals
from tests.test_v3_label_isolation import NGRAM, contains_phrase, ngrams, normalise, overlapping_ngrams
CONTROLLED = REPO / "datasets" / "controlled"
CONFIG_DIR = REPO / "backend" / "agent_config"
GATED_FILES = ["investigator.v1.system.md", "investigator.v1.json", "investigator.v3.system.md", "investigator.v3.json"]  # v1 and v3 are frozen
OUTCOME_WORDS = re.compile(r"insufficient|healthy|transient|false alarm|root cause|misleading|decoy", re.IGNORECASE)
HELDOUT_IDS = ["hold_a", "hold_b", "hold_c", "hold_d", "hold_e"]
def _manifests(split: str) -> list[tuple[Path, dict]]:
    out = [(p, json.loads(p.read_text())) for p in sorted(CONTROLLED.glob("*_manifest.json"))]
    return [(p, m) for p, m in out if m.get("split", "dev") == split]
def _strings(obj) -> list[str]:
    if isinstance(obj, str):
        return [obj]
    if isinstance(obj, dict):
        return [s for v in obj.values() for s in _strings(v)]
    if isinstance(obj, list):
        return [s for v in obj for s in _strings(v)]
    return []
def _label_phrases(m: dict) -> list[str]:
    """Label_Field text of a manifest that must not appear in an identifier: root-cause text, component, aliases, mechanism words, notes and the outcome value."""
    truth = m["ground_truth"]
    rc = truth.get("root_cause") or {}
    phrases = [rc.get("text", ""), rc.get("component", ""), *rc.get("aliases", []), *(k for g in rc.get("mechanism_groups", []) for k in g), m.get("notes", ""), m["expected_outcome"]]
    return [p for p in phrases if p]
def label_leaks(fields: dict[str, str], manifest: dict) -> list[str]:
    """Names of the fields that contain an outcome word or a phrase taken from the manifest's Label_Fields."""
    phrases = _label_phrases(manifest)
    return [name for name, text in fields.items() if OUTCOME_WORDS.search(text) or any(contains_phrase(text, p) for p in phrases)]
def _identifier_fields(path: Path, m: dict) -> dict[str, str]:
    return {"manifest file name": path.name, "evidence file name": m["evidence_file"], "case id": m["case_id"], "incident id": m["incident_id"], "title": m["title"]}
def test_the_five_heldout_manifests_exist_with_the_required_shape():
    held = _manifests("heldout")
    assert [m["incident_id"] for _, m in held] == HELDOUT_IDS
    for path, m in held:
        assert m["schema_version"] == 2 and m["kind"] == "controlled-synthetic" and m["split"] == "heldout", path.name
        evidence = [json.loads(line) for line in (CONTROLLED / m["evidence_file"]).read_text().splitlines() if line.strip()]
        assert 5 <= len(evidence) <= 8, path.name
        assert all(e["timestamp"].endswith("Z") for e in evidence), path.name  # UTC
    assert {m["expected_outcome"] for _, m in held} == {"root_cause", "insufficient_evidence", "healthy"}
def test_heldout_file_names_ids_and_titles_contain_no_outcome_word_or_label_text():
    for path, m in _manifests("heldout"):
        assert label_leaks(_identifier_fields(path, m), m) == [], path.name
def test_label_leak_check_reports_injected_label_text_so_it_cannot_pass_vacuously():
    for path, m in _manifests("heldout"):
        fields = _identifier_fields(path, m)
        for phrase in _label_phrases(m)[:3] + ["no healthy service"]:
            injected = {**fields, "title": f"Report: {phrase} seen"}
            assert label_leaks(injected, m) == ["title"], (path.name, "title")
            assert "source metadata" in label_leaks({**fields, "source metadata": f"x {phrase} y"}, m)
    # Observed symptom text passes: a title built from the symptom words of the evidence is not a leak
    path, m = _manifests("heldout")[0]
    assert label_leaks({"title": "Nightly statement batch ended with partial failure"}, m) == []
def test_heldout_manifest_label_text_has_no_six_word_overlap_with_v1_or_v3_prompt_and_config():
    labels = [s for _, m in _manifests("heldout") for key in ("notes", "ground_truth", "expected_outcome", "display_label") for s in _strings(m.get(key))]
    assert labels
    for name in GATED_FILES:
        assert not overlapping_ngrams((CONFIG_DIR / name).read_text(), labels), f"{name}: label n-gram overlap"
        text = (CONFIG_DIR / name).read_text()
        for _, m in _manifests("heldout"):
            rc = (m["ground_truth"].get("root_cause") or {}).get("text")
            assert not rc or not contains_phrase(text, rc), f"{name}: root-cause text appears"
            assert not any(contains_phrase(text, i) for i in (m["incident_id"], m["case_id"], m["title"])), f"{name}: identifier appears"
def test_proposals_contains_label_text_is_false_for_v1_and_v3_and_true_for_a_heldout_label():
    for name in GATED_FILES:
        assert not proposals.contains_label_text((CONFIG_DIR / name).read_text()), name
    rc = next(m["ground_truth"]["root_cause"]["text"] for _, m in _manifests("heldout") if m["ground_truth"].get("root_cause"))
    assert proposals.contains_label_text(f"prefix {rc.upper()} suffix")  # the gate is not vacuous for held-out labels
def test_guard_label_leak_hook_passes_v1_and_v3_and_blocks_a_path_to_the_heldout_files():
    guard = REPO / "scripts" / "hooks" / "guard_label_leak.py"
    def run(path: str, text: str) -> int:
        return subprocess.run([sys.executable, str(guard)], input=json.dumps({"tool_input": {"path": path, "text": text}}), capture_output=True, text=True, timeout=30).returncode
    for name in GATED_FILES:
        assert run(f"backend/agent_config/{name}", (CONFIG_DIR / name).read_text()) == 0, name
    assert run("backend/agent_config/investigator.v4.system.md", "see datasets/controlled/case_005_manifest.json") == 2
    assert run("backend/app/investigator/tools.py", "open('datasets/controlled/HELDOUT_SCENARIOS.md')") == 2
def test_heldout_evidence_is_independent_of_the_labels_the_dev_cases_and_the_outcome_words():
    held = _manifests("heldout")
    dev_text, dev_services = [], set()
    for _, m in _manifests("dev"):
        for line in (CONTROLLED / m["evidence_file"]).read_text().splitlines():
            rec = json.loads(line)
            dev_text.append(str(rec.get("message", rec.get("metric", ""))))
            dev_services.add(rec.get("service"))
    dev_grams = set().union(*(ngrams(normalise(t)) for t in dev_text))
    for path, m in held:
        rc_and_notes = [s for s in ((m["ground_truth"].get("root_cause") or {}).get("text"), m["notes"]) if s]
        for line in (CONTROLLED / m["evidence_file"]).read_text().splitlines():
            rec = json.loads(line)
            message = str(rec.get("message", rec.get("metric", "")))
            assert not ngrams(normalise(message)) & dev_grams, f"{path.name}: copies dev evidence wording"
            assert not overlapping_ngrams(message, rc_and_notes), f"{path.name}: evidence repeats label wording"
            assert not re.search(r"expected_outcome|ground_truth|held-?out|decoy|stratum|label", message, re.IGNORECASE), path.name
            assert rec["service"] not in dev_services, f"{path.name}: service name shared with a dev case"
