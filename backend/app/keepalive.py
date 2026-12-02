"""Keeps a free-tier host awake by calling the backend's own public address.

A free web host puts a service to sleep after a quiet period. Only requests that arrive through the PUBLIC https address count as traffic, so
this loop calls `<public base>/ping` (never localhost) every 5 to 10 minutes with a little random jitter. It runs for the whole life of the
process, even when nobody has the site open.

- The public base is INCIDENTIQ_KEEPALIVE_URL, or else RENDER_EXTERNAL_URL (Render sets it). Without a public https base (local development) the loop is off.
- INCIDENTIQ_KEEPALIVE=off turns it off. INCIDENTIQ_KEEPALIVE_INTERVAL_SECONDS sets the interval (default 600, clamped to 300-600).
- It never raises and never stops: a failed ping logs one warning and waits for the next interval. No tight retries.
- It shares no state with the scheduler, the orchestrator, the model budget or the database, and it never calls a model.
"""
from __future__ import annotations
import asyncio
import ipaddress
import logging
import os
import random
from datetime import datetime, timezone
from urllib.parse import urlparse
import httpx
log = logging.getLogger("incidentiq.keepalive")
MIN_INTERVAL_S = 300
MAX_INTERVAL_S = 600
DEFAULT_INTERVAL_S = 600
JITTER_S = 20.0
USER_AGENT = "IncidentIQ-keepalive"
PING_PATH = "/ping"
TIMEOUT_S = 10.0
_OFF = {"off", "0", "false", "no"}
_PRIVATE_SUFFIXES = (".local", ".localhost", ".internal", ".lan", ".home", ".corp")
_state: dict = {"last_ping_at": None, "last_result": None}
def public_https_base(raw: str | None) -> str | None:
    """The address without a trailing slash when it is a public https URL, else None. Localhost, private and link-local addresses,
    plain http, credentials and single-label host names (such as a Docker service name) are refused."""
    if not raw:
        return None
    try:
        parsed = urlparse(raw.strip())
        host = (parsed.hostname or "").lower()
    except ValueError:
        return None
    if parsed.scheme != "https" or not host or parsed.username or parsed.password:
        return None
    try:
        if not ipaddress.ip_address(host).is_global:
            return None
    except ValueError:
        if "." not in host or host.endswith(_PRIVATE_SUFFIXES) or host == "localhost":
            return None
    return f"https://{parsed.netloc}{parsed.path}".rstrip("/")
def base_url() -> str | None:
    """INCIDENTIQ_KEEPALIVE_URL when set (an invalid value is not replaced by the Render address), otherwise RENDER_EXTERNAL_URL."""
    explicit = (os.environ.get("INCIDENTIQ_KEEPALIVE_URL") or "").strip()
    return public_https_base(explicit or os.environ.get("RENDER_EXTERNAL_URL"))
def switched_off() -> bool:
    return (os.environ.get("INCIDENTIQ_KEEPALIVE") or "").strip().lower() in _OFF
def enabled() -> bool:
    return not switched_off() and base_url() is not None
def interval_seconds() -> int:
    """The configured interval, kept inside 5 to 10 minutes. A missing or invalid value means 10 minutes."""
    try:
        value = int(float(os.environ.get("INCIDENTIQ_KEEPALIVE_INTERVAL_SECONDS", DEFAULT_INTERVAL_S)))
    except ValueError:
        value = DEFAULT_INTERVAL_S
    return max(MIN_INTERVAL_S, min(MAX_INTERVAL_S, value))
def status() -> dict:
    """What the system status shows. Read-only; never holds the address."""
    on = enabled()
    reason = None if on else ("Turned off" if switched_off() else "No public https address is known, as on a local machine")
    return {"enabled": on, "interval_seconds": interval_seconds() if on else None, "last_ping_at": _state["last_ping_at"], "last_result": _state["last_result"], "reason": reason}
def reset_state() -> None:
    _state.update(last_ping_at=None, last_result=None)
async def ping_once(client, url: str) -> bool:
    """One GET <base>/ping. Records the time and the result. Never raises."""
    _state["last_ping_at"] = datetime.now(timezone.utc).isoformat()
    try:
        response = await client.get(url)
        ok = response.status_code == 200
        _state["last_result"] = "ok" if ok else f"HTTP {response.status_code}"
        if not ok:
            log.warning("keep-alive ping answered HTTP %s", response.status_code)
        return ok
    except Exception as exc:  # noqa: BLE001 - the loop must survive anything; CancelledError is not an Exception and still stops it
        _state["last_result"] = f"failed: {type(exc).__name__}"
        log.warning("keep-alive ping failed: %s", type(exc).__name__)
        return False
async def run_forever(*, client_factory=None, sleep=asyncio.sleep, jitter=random.uniform, max_loops: int | None = None) -> None:
    """Sleeps one interval (plus or minus 20 s), then pings, forever. `max_loops` exists for tests."""
    base = base_url()
    if base is None or switched_off():
        return
    make = client_factory or (lambda: httpx.AsyncClient(timeout=TIMEOUT_S, headers={"User-Agent": USER_AGENT}, follow_redirects=False))
    url = base + PING_PATH
    loops = 0
    async with make() as client:
        while max_loops is None or loops < max_loops:
            loops += 1
            try:
                await sleep(max(1.0, interval_seconds() + jitter(-JITTER_S, JITTER_S)))
                await ping_once(client, url)
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 - never stop
                log.warning("keep-alive loop error: %s", type(exc).__name__)
                await sleep(MIN_INTERVAL_S)
class _SkipPing(logging.Filter):
    """Drops uvicorn access-log lines for /ping, so the keep-alive does not fill the request log."""
    def filter(self, record: logging.LogRecord) -> bool:
        args = record.args if isinstance(record.args, tuple) else ()
        return not any(isinstance(a, str) and (a == PING_PATH or a.startswith(PING_PATH + "?")) for a in args)
def install_log_filter() -> None:
    logger = logging.getLogger("uvicorn.access")
    if not any(isinstance(f, _SkipPing) for f in logger.filters):
        logger.addFilter(_SkipPing())
