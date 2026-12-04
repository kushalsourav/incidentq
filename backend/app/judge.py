"""Judge mode (INCIDENTIQ_JUDGE_MODE=on): a public instance where anyone can read, but only people with the judge code can spend model calls or write.

- Reading stays open. Every request that is not GET, HEAD or OPTIONS (investigate, live replay, improve, repair approval, public outage import, upload,
  benchmarks, source syncs, ...) needs the code in the `X-Judge-Code` header. The check is one rule on the HTTP method, so a route added later is
  protected by default. The code is compared with hmac.compare_digest. With the mode on and no code configured, every such request is refused (503).
- Daily limits shared by all judges: INCIDENTIQ_JUDGE_LOOPS_PER_DAY (default 8), INCIDENTIQ_JUDGE_INVESTIGATIONS_PER_DAY (default 40) and
  INCIDENTIQ_JUDGE_SHIFTS_PER_DAY (default 3, one shift is many incidents and one learning round), counted in memory per UTC day. A restart starts the count again; the model providers' own limits and the local model budgets still apply.
- On every start the database is replaced by a copy of the demo snapshot, so a judge never sees the data of an earlier session. Runs a judge starts
  disappear at the next restart. The snapshot is never taken from, and the database is never placed in, backend/data.
- The scheduler is off in judge mode (monitoring/scheduler.py), so nothing spends model quota on its own.
- Held-out cases are not seeded and their labels are hidden, as in the read-only public demo.

This is a shared secret in front of a demo, not user accounts. Keep the code out of the repository and the browser's address bar.
"""
from __future__ import annotations
import hmac
import json
import logging
import os
import re
import threading
from datetime import datetime, timezone
from pathlib import Path
from fastapi import HTTPException
log = logging.getLogger("incidentiq.judge")
OFF_VALUES = {"", "off", "0", "false", "no"}
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
CODE_HEADER = "x-judge-code"
BACKEND_DIR = Path(__file__).resolve().parents[1]
PROTECTED_DATA_DIR = BACKEND_DIR / "data"
DEFAULT_SNAPSHOT = "/snapshot/incidentiq.demo.sqlite"
SHARED_QUOTA_NOTE = "Live runs use free model quotas shared by all judges. Runs you start may disappear when the server restarts."
def enabled() -> bool:
    """Fails closed like read-only mode: any value other than an explicit off (or unset) turns judge mode on."""
    return (os.environ.get("INCIDENTIQ_JUDGE_MODE") or "off").strip().lower() not in OFF_VALUES
def configured_code() -> str:
    return os.environ.get("INCIDENTIQ_JUDGE_CODE") or ""
def code_matches(supplied: str | bytes | None) -> bool:
    expected = configured_code().encode("utf-8")
    if not expected or not supplied:
        return False
    given = supplied if isinstance(supplied, bytes) else supplied.encode("utf-8")
    return hmac.compare_digest(given, expected)
# ---------------------------------------------------------------- the code check (pure ASGI: nothing is read from the body)
async def _refuse(send, status: int, detail: str, why: str) -> None:
    body = json.dumps({"detail": detail, "judge": why}).encode()
    await send({"type": "http.response.start", "status": status, "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
    await send({"type": "http.response.body", "body": body})
class JudgeCodeMiddleware:
    def __init__(self, app):
        self.app = app
    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not enabled() or scope["method"].upper() in SAFE_METHODS:
            return await self.app(scope, receive, send)
        if not configured_code():
            return await _refuse(send, 503, "Judge mode is on but no judge code is set up on the server, so changes are refused.", "not_configured")
        supplied = dict(scope.get("headers") or []).get(CODE_HEADER.encode())
        if not supplied:
            return await _refuse(send, 401, "This needs the judge code.", "missing")
        if not code_matches(supplied):
            return await _refuse(send, 401, "That judge code is not right.", "wrong")
        return await self.app(scope, receive, send)
# ---------------------------------------------------------------- daily limits
KINDS = {
    "loop": ("INCIDENTIQ_JUDGE_LOOPS_PER_DAY", 8, "improvement loops"),
    "investigation": ("INCIDENTIQ_JUDGE_INVESTIGATIONS_PER_DAY", 40, "investigations"),
    "shift": ("INCIDENTIQ_JUDGE_SHIFTS_PER_DAY", 3, "batches"),
}
_lock = threading.Lock()
_used: dict = {"day": None, "loop": 0, "investigation": 0, "shift": 0}
def _today() -> str:
    return datetime.now(timezone.utc).date().isoformat()
def limit(kind: str) -> int:
    name, default, _ = KINDS[kind]
    try:
        return max(0, min(100_000, int(float(os.environ.get(name, default)))))
    except ValueError:
        return default
def _roll() -> None:
    if _used["day"] != _today():
        _used.update(day=_today(), loop=0, investigation=0, shift=0)
def reserve(kind: str) -> bool:
    """Counts one use of `kind` toward today's limit. Returns True when something was counted (False outside judge mode).
    Raises HTTP 429 with a plain message when the limit for today is reached. Call `refund` when the request then fails before any model call."""
    if not enabled():
        return False
    with _lock:
        _roll()
        cap = limit(kind)
        if _used[kind] >= cap:
            raise HTTPException(429, f"Today's limit of {cap} {KINDS[kind][2]} for all judges has been reached. It resets at 00:00 UTC; saved runs can still be opened and replayed.")
        _used[kind] += 1
    return True
def refund(kind: str) -> None:
    with _lock:
        _roll()
        _used[kind] = max(0, _used[kind] - 1)
def usage() -> dict:
    with _lock:
        _roll()
        return {k: {"used": _used[k], "limit": limit(k)} for k in KINDS}
def reset_usage() -> None:
    with _lock:
        _used.update(day=None, loop=0, investigation=0, shift=0)
def status() -> dict:
    """What /health reports. No code, no secret."""
    if not enabled():
        return {"enabled": False}
    return {"enabled": True, "code_configured": bool(configured_code()), "usage": usage(), "note": SHARED_QUOTA_NOTE}
def check_replayable() -> dict | None:
    """Judge mode, at start-up: log how many unseen cases each dataset can replay, and refuse to start when PetShop has none. Live replay accepts only unseen
    (held-out) issues and the featured tour case is one, so a snapshot built without them would start a server whose demo button fails. Build the snapshot
    with `scripts/demo/build_snapshot.py --judge`. INCIDENTIQ_JUDGE_REQUIRE_PETSHOP=off skips the refusal (local trials only)."""
    if not enabled():
        return None
    from .dataset_catalog import replayable_counts
    counts = replayable_counts()
    log.info("judge mode: unseen cases that can be replayed live: %s", ", ".join(f"{k} {v}" for k, v in counts.items()))
    if counts.get("petshop", 0) == 0 and (os.environ.get("INCIDENTIQ_JUDGE_REQUIRE_PETSHOP") or "on").strip().lower() not in OFF_VALUES:
        raise SnapshotError("Judge mode needs unseen PetShop issues in the demo snapshot, so live runs and the featured cases work. "
                            "Build the snapshot with: python3 scripts/demo/build_snapshot.py --judge")
    return counts
# ---------------------------------------------------------------- seeding from the demo snapshot
class SnapshotError(RuntimeError):
    """Judge mode cannot start safely: no usable snapshot, or the database location is not allowed."""
def _inside(path: Path, parent: Path) -> bool:
    try:
        path.resolve().relative_to(parent.resolve())
        return True
    except ValueError:
        return False
def seed_database() -> dict | None:
    """Replaces the database with a copy of the demo snapshot. Does nothing outside judge mode. Refuses (raises SnapshotError, so the server does not start with
    an empty or the wrong database) when the snapshot is missing or not an SQLite file, or when either path is inside backend/data."""
    if not enabled():
        return None
    from .store import db_path
    snapshot = Path(os.environ.get("INCIDENTIQ_DEMO_SNAPSHOT_FILE") or DEFAULT_SNAPSHOT)
    target = db_path()
    if _inside(snapshot, PROTECTED_DATA_DIR) or _inside(target, PROTECTED_DATA_DIR):
        raise SnapshotError("Judge mode never uses backend/data: set INCIDENTIQ_DB_PATH and INCIDENTIQ_DEMO_SNAPSHOT_FILE elsewhere")
    if not snapshot.is_file() or snapshot.stat().st_size == 0:
        raise SnapshotError("Judge mode needs the demo snapshot file (INCIDENTIQ_DEMO_SNAPSHOT_FILE); it was not found, so the server will not start with an empty database")
    with snapshot.open("rb") as handle:
        if handle.read(15) != b"SQLite format 3":
            raise SnapshotError("The demo snapshot is not an SQLite database file")
    import shutil
    target.parent.mkdir(parents=True, exist_ok=True)
    for suffix in ("", "-wal", "-shm", "-journal"):
        Path(str(target) + suffix).unlink(missing_ok=True)
    for suffix in ("", "-wal", "-shm"):  # state of runs from an earlier start belongs to the old database
        (target.parent / f"orchestrator_checkpoints.sqlite{suffix}").unlink(missing_ok=True)
    temporary = Path(str(target) + ".part")
    shutil.copyfile(snapshot, temporary)
    temporary.chmod(0o600)
    os.replace(temporary, target)
    champion = set_champion(target)
    return {"snapshot": snapshot.name, "bytes": target.stat().st_size, "champion": champion}
CHAMPION_PATTERN = re.compile(r"^v\d+$")
def set_champion(target: Path) -> str | None:
    """Every judge session starts a shift with the same champion: the investigator version named by INCIDENTIQ_JUDGE_CHAMPION (default v4), written into the fresh copy of the
    snapshot. Nothing is written when that version does not exist, so a missing version cannot leave the server without a working investigator."""
    import sqlite3
    wanted = (os.environ.get("INCIDENTIQ_JUDGE_CHAMPION") or "v4").strip()
    if not CHAMPION_PATTERN.match(wanted):
        return None
    from .improvement import versions
    try:
        known = {v["version"] for v in versions.discover() if v["valid"]}
    except Exception:  # noqa: BLE001 - a version folder that cannot be read must not stop the server from starting
        return None
    if wanted not in known:
        log.warning("judge mode: champion %s is not a valid investigator version, the snapshot's active version stays", wanted)
        return None
    with sqlite3.connect(target) as conn:
        conn.execute("INSERT INTO app_settings (key, value, updated_at) VALUES ('active_agent_version', ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                     (wanted, datetime.now(timezone.utc).isoformat()))
    return wanted
