"""Label isolation for the v3 agent config pair (Task 18.2).

No run of v3 may be trusted unless its prompt and config contain no benchmark label wording. The checks read label
text only inside this test process. Assertion messages never print label text, only a count and the file name.
"""
from __future__ import annotations
import json
import re
from pathlib import Path
import pytest

REPO = Path(__file__).resolve().parents[2]
CONFIG_DIR = REPO / "backend" / "agent_config"
V3_FILES = ["investigator.v3.system.md", "investigator.v3.json"]
PETSHOP_DIR = REPO / "backend" / "tests" / "fixtures" / "petshop" / "raw"
NGRAM = 6
STUB_PROPOSAL_ID = "prop_4af6fa5772bd4e1b"


def normalise(text: str) -> list[str]:
    """Lower-case words with punctuation removed ('connection-pool' and 'connection pool' compare equal)."""
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).split()


def ngrams(words: list[str], n: int = NGRAM) -> set[tuple[str, ...]]:
    return {tuple(words[i:i + n]) for i in range(len(words) - n + 1)}


def _strings(obj) -> list[str]:
    if isinstance(obj, str):
        return [obj]
    if isinstance(obj, dict):
        return [s for v in obj.values() for s in _strings(v)]
    if isinstance(obj, (list, tuple)):
        return [s for v in obj for s in _strings(v)]
    return []


def _controlled_manifests() -> list[dict]:
    paths = sorted((REPO / "datasets" / "controlled").glob("*_manifest.json"))
    assert paths, "no controlled manifests found"
    return [json.loads(p.read_text()) for p in paths]


def label_texts() -> list[str]:
    """Every label, notes, root-cause or expected-outcome string of the controlled manifests and PetShop fixtures."""
    out: list[str] = []
    for m in _controlled_manifests():
        for key in ("notes", "ground_truth", "expected_outcome", "display_label"):
            out.extend(_strings(m.get(key)))
    for target in sorted(PETSHOP_DIR.glob("dataset/*/*/issue_*/target.json")):
        out.extend(_strings(json.loads(target.read_text())))
    assert out
    return out


def identifiers() -> list[str]:
    """Incident ids, titles, case ids and source file names of the controlled manifests."""
    out: list[str] = []
    for m in _controlled_manifests():
        out.extend(str(m[k]) for k in ("case_id", "incident_id", "title", "evidence_file"))
    return out


def overlapping_ngrams(text: str, labels: list[str], n: int = NGRAM) -> set[tuple[str, ...]]:
    found = ngrams(normalise(text), n)
    label_grams: set[tuple[str, ...]] = set()
    for label in labels:
        label_grams |= ngrams(normalise(label), n)
    return found & label_grams


def contains_phrase(text: str, phrase: str) -> bool:
    p = normalise(phrase)
    t = normalise(text)
    return bool(p) and any(t[i:i + len(p)] == p for i in range(len(t) - len(p) + 1))


def _root_cause_texts() -> list[str]:
    out = [m["ground_truth"]["root_cause"]["text"] for m in _controlled_manifests()
           if m.get("ground_truth", {}).get("root_cause")]
    for target in sorted(PETSHOP_DIR.glob("dataset/*/*/issue_*/target.json")):
        out.append(json.loads(target.read_text())["root_cause"]["node"])
    return out


@pytest.mark.parametrize("name", V3_FILES)
def test_v3_has_no_six_word_overlap_with_any_label_text(name):
    overlap = overlapping_ngrams((CONFIG_DIR / name).read_text(), label_texts())
    assert not overlap, f"{name}: {len(overlap)} label n-gram(s) of {NGRAM}+ words appear in the file"


@pytest.mark.parametrize("name", V3_FILES)
def test_v3_has_no_root_cause_text_or_identifier(name):
    text = (CONFIG_DIR / name).read_text()
    leaked = [p for p in _root_cause_texts() + identifiers() if contains_phrase(text, p)]
    assert not leaked, f"{name}: {len(leaked)} root-cause text(s) or case identifier(s) appear in the file"
    assert not any(i in text for i in identifiers() if re.search(r"[_.]", i)), f"{name}: a raw id or file name appears"


@pytest.mark.parametrize("name", V3_FILES)
def test_v3_does_not_mention_stub_or_proposal(name):
    text = (CONFIG_DIR / name).read_text().lower()
    assert "stub" not in text
    assert "proposal" not in text
    assert STUB_PROPOSAL_ID not in text


def test_ngram_checker_detects_overlap_so_the_gate_cannot_pass_vacuously():
    labels = label_texts()
    long_label = next(s for s in labels if len(normalise(s)) >= 8)
    words = normalise(long_label)[:NGRAM + 1]
    # Same words with different case and punctuation must still be detected.
    disguised = "Some unrelated prefix. " + ", ".join(w.upper() for w in words) + "! And a suffix."
    assert overlapping_ngrams(disguised, labels)
    # A text with only NGRAM-1 consecutive words from the label, then a break, is not an overlap.
    broken = " ".join(words[:NGRAM - 1]) + " zzzz " + " ".join(words[NGRAM - 1:])
    assert not overlapping_ngrams(broken, [" ".join(words)])
    assert overlapping_ngrams(" ".join(words), [" ".join(words)])
    assert not overlapping_ngrams("completely unrelated sentence about nothing in particular here", labels)


def test_phrase_checker_detects_root_cause_text():
    text = _root_cause_texts()[0]
    assert contains_phrase(f"prefix {text.upper()} suffix", text)
    assert not contains_phrase("nothing relevant", text)
