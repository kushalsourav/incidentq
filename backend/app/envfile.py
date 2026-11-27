"""Optional loading of `backend/.env` (or the file named by INCIDENTIQ_ENV_FILE) into the process environment.

Rules: only INCIDENTIQ_* keys are accepted; variables already set in the real environment win; values are never
logged; a file readable by other users produces a warning (names only). No third-party dependency.
"""
from __future__ import annotations
import logging
import os
import re
import stat
from pathlib import Path

log = logging.getLogger("incidentiq.env")
DEFAULT_ENV_FILE = Path(__file__).resolve().parents[1] / ".env"
_LINE = re.compile(r"^\s*(?:export\s+)?(INCIDENTIQ_[A-Z0-9_]+)\s*=\s*(.*?)\s*$")


def _unquote(value: str) -> str:
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
        return value[1:-1]
    # strip an inline comment on unquoted values
    return re.sub(r"\s+#.*$", "", value)


def parse_env_text(text: str) -> dict[str, str]:
    out: dict[str, str] = {}
    for raw in text.splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        match = _LINE.match(raw)
        if match:
            out[match.group(1)] = _unquote(match.group(2))
    return out


def load_env_file(path: Path | str | None = None, environ: dict | None = None) -> list[str]:
    """Load the env file. Returns the names of variables that were set from it (never values)."""
    environ = os.environ if environ is None else environ
    path = Path(path or environ.get("INCIDENTIQ_ENV_FILE") or DEFAULT_ENV_FILE)
    if not path.is_file():
        return []
    try:
        mode = path.stat().st_mode
        if mode & (stat.S_IRGRP | stat.S_IROTH):
            log.warning("%s is readable by other users; run `chmod 600` on it (it may hold model credentials)", path.name)
        values = parse_env_text(path.read_text(encoding="utf-8"))
    except OSError as exc:
        log.warning("Could not read %s: %s", path.name, type(exc).__name__)
        return []
    loaded = []
    for key, value in values.items():
        if value and not environ.get(key):
            environ[key] = value
            loaded.append(key)
    return loaded
