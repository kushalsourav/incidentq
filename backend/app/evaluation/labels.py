"""Ground-truth labels. Evaluator-side ONLY. Never import this from app.investigator."""
from __future__ import annotations
import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from ..benchmark_dir import manifest_paths
from ..ingestion import parse_evidence

SCHEMA_VERSION = 2
OUTCOMES = {"root_cause", "insufficient_evidence", "healthy"}
MATCH_POLICIES = {"keywords", "component_only"}
SPLITS = {"dev", "heldout"}


class ManifestError(ValueError):
    pass


@dataclass(frozen=True)
class RootCauseLabel:
    text: str
    component: str
    aliases: tuple[str, ...]
    mechanism_groups: tuple[tuple[str, ...], ...]
    match_policy: str = "keywords"


@dataclass(frozen=True)
class Label:
    case_id: str
    incident_id: str
    kind: str
    expected_outcome: str
    root_cause: RootCauseLabel | None
    supporting: tuple[tuple[str, int], ...]
    contradicting: tuple[tuple[str, int], ...]
    context: tuple[tuple[str, int], ...]
    digest: str = field(default="")
    suite: str = "controlled"
    split: str = "dev"
    provenance: dict = field(default_factory=dict, hash=False, compare=False)


def _refs(items: list, where: str) -> tuple[tuple[str, int], ...]:
    out = []
    for item in items:
        if not isinstance(item, dict) or "alias" not in item or not isinstance(item.get("line"), int):
            raise ManifestError(f"{where}: each evidence reference needs 'alias' and integer 'line'")
        out.append((str(item["alias"]), item["line"]))
    return tuple(out)


def parse_manifest(path: Path) -> Label:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ManifestError(f"{path.name}: cannot read manifest: {exc}") from exc
    if raw.get("schema_version") != SCHEMA_VERSION:
        raise ManifestError(f"{path.name}: unsupported schema_version {raw.get('schema_version')!r}")
    for key in ("case_id", "incident_id", "kind", "evidence_file", "expected_outcome", "ground_truth"):
        if key not in raw:
            raise ManifestError(f"{path.name}: missing field '{key}'")
    outcome = raw["expected_outcome"]
    if outcome not in OUTCOMES:
        raise ManifestError(f"{path.name}: invalid expected_outcome {outcome!r}")
    truth = raw["ground_truth"]
    rc_raw = truth.get("root_cause")
    root_cause = None
    if outcome == "root_cause":
        policy = (rc_raw or {}).get("match_policy", "keywords")
        if policy not in MATCH_POLICIES:
            raise ManifestError(f"{path.name}: invalid match_policy {policy!r}")
        if not rc_raw or not rc_raw.get("component") or (policy == "keywords" and not rc_raw.get("mechanism_groups")):
            raise ManifestError(f"{path.name}: root_cause outcome needs component and mechanism_groups (or match_policy component_only)")
        root_cause = RootCauseLabel(
            text=str(rc_raw.get("text", "")),
            component=str(rc_raw["component"]).casefold(),
            aliases=tuple(str(a).casefold() for a in rc_raw.get("aliases", [])),
            mechanism_groups=tuple(tuple(str(k).casefold() for k in group) for group in rc_raw.get("mechanism_groups", [])),
            match_policy=policy,
        )
    elif rc_raw:
        raise ManifestError(f"{path.name}: outcome {outcome!r} must not define a root_cause")
    evidence = truth.get("evidence", {})
    label = Label(
        case_id=raw["case_id"], incident_id=raw["incident_id"], kind=raw["kind"], expected_outcome=outcome,
        root_cause=root_cause,
        supporting=_refs(evidence.get("supporting", []), "supporting"),
        contradicting=_refs(evidence.get("contradicting", []), "contradicting"),
        context=_refs(evidence.get("context", []), "context"),
        digest=hashlib.sha256(json.dumps(raw["ground_truth"], sort_keys=True).encode("utf-8")).hexdigest(),
        suite=str(raw.get("suite", "controlled")), split=str(raw.get("split", "dev")), provenance=dict(raw.get("provenance", {})),
    )
    if label.split not in SPLITS:
        raise ManifestError(f"{path.name}: split must be one of {sorted(SPLITS)}")
    # Validate that every referenced line exists in the evidence file.
    evidence_path = path.parent / raw["evidence_file"]
    if not evidence_path.exists():
        raise ManifestError(f"{path.name}: evidence file {raw['evidence_file']} not found")
    refs = label.supporting + label.contradicting + label.context
    lines = {rec["source_line"] for rec in parse_evidence(evidence_path.read_bytes(), evidence_path.name)} if refs else set()
    for alias, line in label.supporting + label.contradicting + label.context:
        if alias != "file-1" or line not in lines:
            raise ManifestError(f"{path.name}: reference ({alias}, line {line}) does not exist in {raw['evidence_file']}")
    return label


_CACHE: dict[tuple[str, int, int], Label] = {}


def _cached(path: Path) -> Label:
    """parse_manifest memoized on (path, mtime, size): manifests are re-read whenever they change."""
    st = path.stat()
    key = (str(path), st.st_mtime_ns, st.st_size)
    if key not in _CACHE:
        _CACHE[key] = parse_manifest(path)
    return _CACHE[key]


def load_label(incident_id: str) -> Label | None:
    """Return the label for an incident, or None when the incident is unlabeled (for example a user upload)."""
    for manifest in manifest_paths():
        label = _cached(manifest)
        if label.incident_id == incident_id:
            return label
    # A live replay of a dataset issue is a new incident with the same rows. The referee uses the label of the issue it replays; the investigator never sees it.
    source = _replay_source(incident_id)
    if source:
        import dataclasses
        for manifest in manifest_paths():
            label = _cached(manifest)
            if label.incident_id == source:
                return dataclasses.replace(label, incident_id=incident_id)
    # A case whose owner confirmed the cause, or added the post-incident report: that is the known cause. Evaluator-side only.
    from ..confirmed import label_for as confirmed_label
    from ..official_report import label_for
    return confirmed_label(incident_id) or label_for(incident_id)
def _replay_source(incident_id: str) -> str | None:
    from ..store import get_incident
    inc = get_incident(incident_id)
    src = ((inc or {}).get("provenance") or {}).get("replay_of")
    return src if isinstance(src, str) and src != incident_id else None
