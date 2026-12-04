"""Deterministic validator for a draft investigator version. Plain code: no model is asked whether a draft is acceptable.

A draft is a folder with exactly these files: investigator.json, system.md, CHANGE_SPEC.md and tools/*.json.
It is valid only if it loads as an agent config, its tool specs pass the spec validator, it asks for no tool that does not exist,
its limits stay inside fixed bounds, it differs from its parent, its text carries no label, case id or incident title, and its change spec is filled in.
"""
from __future__ import annotations
import json
import re
from pathlib import Path
from ..improvement import proposals, versions
from ..investigator.config import ConfigError, load_config_at
from ..investigator.tool_specs import BUILTIN_TOOLS
from ..store import list_incidents

ALLOWED_TOP = {"investigator.json", "system.md", "CHANGE_SPEC.md", "tools"}
MAX_PROMPT_CHARS = 12000
MAX_CONFIG_BYTES = 3000
MAX_CHANGE_SPEC_CHARS = 6000
MAX_FILES = 12
BOUNDS = {"max_steps": (1, 12), "max_tool_calls": (1, 14), "model_call_timeout_s": (5, 120), "total_timeout_s": (30, 600), "max_output_tokens": (500, 4000)}
FORBIDDEN_WORDS = re.compile(r"ground[_ ]?truth|expected[_ ]outcome|root[_ ]cause[_ ]label|held[- ]?out case|benchmark manifest", re.I)
REQUIRED_SPEC_SECTIONS = ("Problem", "Change", "Expected effect", "Risks")


def draft_root() -> Path:
    return versions.generated_root() / ".drafts"


def draft_dir(run_id: str) -> Path:
    return draft_root() / run_id


def safe_relative(name: str) -> Path | None:
    """A draft file name the improver may write, or None. No absolute paths, no '..', only the allowed layout."""
    p = Path(name)
    if p.is_absolute() or ".." in p.parts or not p.parts:
        return None
    if len(p.parts) == 1 and p.name in ("investigator.json", "system.md", "CHANGE_SPEC.md"):
        return p
    if len(p.parts) == 2 and p.parts[0] == "tools" and re.fullmatch(r"[a-z][a-z0-9_]{2,39}\.json", p.parts[1]):
        return p
    return None


def _all_text(base: Path) -> str:
    return "\n".join(f.read_text(encoding="utf-8", errors="replace") for f in sorted(base.rglob("*")) if f.is_file())


def validate_draft(base: Path, *, planned_version: str, parent_version: str) -> list[str]:
    """Returns a list of problems. Empty means the draft is valid."""
    errors: list[str] = []
    if not base.is_dir():
        return ["no draft has been written yet"]
    files = [f for f in base.rglob("*") if f.is_file()]
    if len(files) > MAX_FILES:
        errors.append(f"too many files ({len(files)}; at most {MAX_FILES})")
    for f in files:
        rel = f.relative_to(base)
        if safe_relative(str(rel)) is None:
            errors.append(f"file '{rel}' is not allowed. Allowed: investigator.json, system.md, CHANGE_SPEC.md, tools/<name>.json")
    for top in base.iterdir():
        if top.name not in ALLOWED_TOP:
            errors.append(f"'{top.name}' is not allowed in a draft")
    for needed in ("investigator.json", "system.md", "CHANGE_SPEC.md"):
        if not (base / needed).is_file():
            errors.append(f"missing {needed}")
    if errors:
        return errors
    cfg_path = base / "investigator.json"
    if cfg_path.stat().st_size > MAX_CONFIG_BYTES:
        errors.append(f"investigator.json is larger than {MAX_CONFIG_BYTES} bytes")
    prompt = (base / "system.md").read_text(encoding="utf-8")
    if len(prompt) > MAX_PROMPT_CHARS:
        errors.append(f"system.md is longer than {MAX_PROMPT_CHARS} characters")
    spec_text = (base / "CHANGE_SPEC.md").read_text(encoding="utf-8")
    if len(spec_text) > MAX_CHANGE_SPEC_CHARS:
        errors.append(f"CHANGE_SPEC.md is longer than {MAX_CHANGE_SPEC_CHARS} characters")
    try:
        raw = json.loads(cfg_path.read_text(encoding="utf-8"))
        cfg = load_config_at(base, "investigator.json")
    except (ValueError, ConfigError, KeyError, TypeError, OSError) as exc:
        return errors + [f"investigator.json does not load: {str(exc)[:300]}"]
    if cfg.version != planned_version:
        errors.append(f"investigator.json must have \"version\": \"{planned_version}\" (it has \"{cfg.version}\")")
    if raw.get("system_prompt_file") != "system.md":
        errors.append("system_prompt_file must be \"system.md\"")
    bad_tools = sorted(set(cfg.tools) - BUILTIN_TOOLS)
    if bad_tools:
        errors.append(f"unknown built-in tool(s) {bad_tools}; new tools belong in tool_specs. Built-in: {sorted(BUILTIN_TOOLS)}")
    if not cfg.tools and not cfg.tool_specs:
        errors.append("the version has no tools")
    for key, (lo, hi) in BOUNDS.items():
        v = getattr(cfg.limits, key)
        if not (lo <= v <= hi):
            errors.append(f"limits.{key} = {v} is outside {lo} to {hi}")
    if not (0.0 <= cfg.temperature <= 0.5):
        errors.append("temperature must be between 0 and 0.5")
    listed = {Path(p).as_posix() for p in raw.get("tool_specs") or []}
    on_disk = {f.relative_to(base).as_posix() for f in (base / "tools").glob("*.json")} if (base / "tools").is_dir() else set()
    if listed != on_disk:
        errors.append(f"tool_specs and tools/ differ. Listed only: {sorted(listed - on_disk)}; on disk only: {sorted(on_disk - listed)}")
    # label isolation and case-specific hints
    text = _all_text(base)
    if FORBIDDEN_WORDS.search(text):
        errors.append("the draft mentions ground truth, expected outcomes or held-out cases; remove it")
    if proposals.contains_label_text(text):
        errors.append("the draft contains text copied from a known root-cause label")
    ids = [i["id"] for i in list_incidents()]
    hit = next((i for i in ids if len(i) > 6 and i in text), None)
    if hit:
        errors.append("the draft names a case id; instructions must be general, not about one case")
    titles = [i["title"] for i in list_incidents() if len(i.get("title", "")) > 20]
    if any(t in text for t in titles):
        errors.append("the draft contains an incident title")
    # change spec
    sections = versions.parse_change_spec(spec_text)
    for s in REQUIRED_SPEC_SECTIONS:
        if len(sections.get(s, "")) < 15 or TEMPLATE_MARK in sections.get(s, ""):
            errors.append(f"CHANGE_SPEC.md needs a filled-in '## {s}' section (the template text must be replaced)")
    # it must actually change something
    try:
        parent = versions.config_for(parent_version)
        if (parent.system_prompt.strip() == cfg.system_prompt.strip() and set(parent.tools) == set(cfg.tools) and not cfg.tool_specs
                and parent.limits == cfg.limits and parent.final_answer_reserve_steps == cfg.final_answer_reserve_steps and parent.repair_turns == cfg.repair_turns):
            errors.append(f"the draft is identical to its parent {parent_version}: change the instructions, a limit or add a tool spec")
    except versions.VersionError:
        errors.append(f"parent version {parent_version} cannot be loaded")
    return errors


def warnings(base: Path, *, parent_version: str, failure_cases: list[dict]) -> list[str]:
    """Things a valid draft may still get wrong. Shown on screen; they do not reject the draft.
    A draft that adds no metric tool, when every failed case had only metrics and the version had no metric tools, only changes wording or limits: that cannot fix the cause."""
    from ..improvement.data_type import data_type, lacks_metric_tools
    out: list[str] = []
    if not failure_cases:
        return out
    try:
        parent = versions.config_for(parent_version)
        draft = load_config_at(base, "investigator.json")
    except (versions.VersionError, ConfigError, KeyError, OSError):
        return out
    if all(data_type(c["incident_id"]) == "metrics only" for c in failure_cases) and lacks_metric_tools(list(parent.tools), len(parent.tool_specs)) and lacks_metric_tools(list(draft.tools), len(draft.tool_specs)):
        out.append("Every failed case had only metrics, and neither the current version nor this draft has a metric tool. Changing wording or limits alone is unlikely to help.")
    return out
TEMPLATE_MARK = "TODO"
CHANGE_SPEC_TEMPLATE = """## Problem
TODO: describe the failure pattern you saw across development cases.
## Change
TODO: describe what you changed and why.
## Expected effect
TODO: what you expect to improve. Say it is an expectation, not a result.
## Risks
TODO: what could get worse.
"""


def prefill_draft(base: Path, *, parent_version: str, planned_version: str) -> bool:
    """Starts a draft as a copy of the parent version, so it always loads and the agent only edits. Returns False when a draft is already there."""
    if base.is_dir() and any(base.iterdir()):
        return False
    from ..investigator.config import version_dir
    src, name = version_dir(parent_version, versions.config_dir())
    raw = json.loads((src / name).read_text(encoding="utf-8"))
    prompt = (src / raw["system_prompt_file"]).read_text(encoding="utf-8")
    base.mkdir(parents=True, exist_ok=True)
    for rel in raw.get("tool_specs") or []:  # a generated parent: keep its tool specs
        target = base / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text((src / rel).read_text(encoding="utf-8"), encoding="utf-8")
    raw["version"], raw["system_prompt_file"] = planned_version, "system.md"
    (base / "investigator.json").write_text(json.dumps(raw, indent=2) + "\n", encoding="utf-8")
    (base / "system.md").write_text(prompt, encoding="utf-8")
    (base / "CHANGE_SPEC.md").write_text(CHANGE_SPEC_TEMPLATE, encoding="utf-8")
    return True


def finalize_change_spec(base: Path, *, parent_version: str, run_id: str) -> None:
    """The orchestrator, not the agent, fills in the parent and the run id, so they cannot be wrong."""
    text = (base / "CHANGE_SPEC.md").read_text(encoding="utf-8")
    sections = versions.parse_change_spec(text)
    sections["Parent version"] = parent_version
    sections["Orchestrator run id"] = run_id
    out = "# Change spec\n\n" + "\n\n".join(f"## {k}\n{sections[k]}" for k in versions.CHANGE_SPEC_SECTIONS) + "\n"
    (base / "CHANGE_SPEC.md").write_text(out, encoding="utf-8")
