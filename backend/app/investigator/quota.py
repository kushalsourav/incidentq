"""Local request budgets and resting keys for the model providers.

Each API key has one slot: a requests-per-minute and a requests-per-day budget counted here, plus a "resting until" time set when the
provider answered 429. The counts live in memory for the life of the process. They are a conservative guard in front of the provider,
not the authority: the provider's own 429 is. After a restart the counts start at zero and the provider's answer corrects them.

Daily budgets reset at midnight in the provider's own time zone (OpenRouter: UTC; Google AI Studio: Pacific time).
Nothing in this module holds a key, only the slot number.
"""
from __future__ import annotations
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
UTC = timezone.utc
PACIFIC = ZoneInfo("America/Los_Angeles")
PER_MINUTE_REST_S = 60.0       # a key that hit a per-minute limit rests this long when the provider gave no Retry-After
MAX_REST_S = 26 * 3600.0       # no rest is ever longer than a day plus a daylight-saving margin
clock = time.time              # replaced in tests
def _now() -> float:
    return clock()
def seconds_until_midnight(tz, now: float | None = None) -> float:
    """Seconds from `now` to the next midnight in `tz` (at least 1)."""
    moment = datetime.fromtimestamp(_now() if now is None else now, tz)
    midnight = (moment + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return max(1.0, (midnight - moment).total_seconds())
def rest_seconds(retry_after: float | None, daily: bool, tz, now: float | None = None) -> float:
    """How long a key rests after a 429: the provider's Retry-After when it gave one, otherwise 60 s for a per-minute limit
    and until the next midnight in the provider's time zone for a daily limit."""
    if retry_after is not None and retry_after >= 0:
        return min(max(1.0, float(retry_after)), MAX_REST_S)
    if daily:
        return min(seconds_until_midnight(tz, now), MAX_REST_S)
    return PER_MINUTE_REST_S
@dataclass
class Slot:
    provider: str            # "openrouter" or "google_ai_studio"
    number: int              # 1-based key slot within the provider
    rpm: int
    rpd: int
    tz: object = UTC
    rest_until: float = 0.0
    rest_reason: str | None = None
    _minute: deque = field(default_factory=deque)   # request times in the last 60 s
    _day_key: str | None = None
    _day_used: int = 0
    _lock: threading.Lock = field(default_factory=threading.Lock)
    @property
    def label(self) -> str:
        return f"{self.provider}#{self.number}"
    def _roll(self, now: float) -> None:
        key = datetime.fromtimestamp(now, self.tz).date().isoformat()
        if key != self._day_key:
            self._day_key, self._day_used = key, 0
        while self._minute and now - self._minute[0] >= 60.0:
            self._minute.popleft()
    def resting(self, now: float | None = None) -> bool:
        return (_now() if now is None else now) < self.rest_until
    def acquire(self, now: float | None = None) -> str | None:
        """Count one request. Returns None when it may go ahead, or the reason it may not: "resting", "minute" or "day"."""
        now = _now() if now is None else now
        with self._lock:
            if now < self.rest_until:
                return "resting"
            self._roll(now)
            if self.rpd > 0 and self._day_used >= self.rpd:
                return "day"
            if self.rpm > 0 and len(self._minute) >= self.rpm:
                return "minute"
            self._minute.append(now)
            self._day_used += 1
            return None
    def minute_wait(self, now: float | None = None) -> float:
        """Seconds until the oldest request in the last minute leaves the window (0 when the per-minute budget has room)."""
        now = _now() if now is None else now
        with self._lock:
            self._roll(now)
            if self.rpm <= 0 or len(self._minute) < self.rpm:
                return 0.0
            return max(0.05, 60.0 - (now - self._minute[0]) + 0.05)
    def rest(self, seconds: float, reason: str, now: float | None = None) -> None:
        now = _now() if now is None else now
        with self._lock:
            self.rest_until = max(self.rest_until, now + seconds)
            self.rest_reason = reason
    def snapshot(self, now: float | None = None) -> dict:
        now = _now() if now is None else now
        with self._lock:
            self._roll(now)
            resting = now < self.rest_until
            return {"provider": self.provider, "slot": self.number,
                    "day_limit": self.rpd or None, "day_remaining": max(0, self.rpd - self._day_used) if self.rpd else None,
                    "minute_limit": self.rpm or None, "minute_remaining": max(0, self.rpm - len(self._minute)) if self.rpm else None,
                    "resting_until": datetime.fromtimestamp(self.rest_until, UTC).isoformat() if resting else None,
                    "resting_reason": self.rest_reason if resting else None}
class Registry:
    def __init__(self) -> None:
        self._slots: dict[str, Slot] = {}
        self._lock = threading.Lock()
    def slot(self, provider: str, number: int, *, rpm: int, rpd: int, tz=UTC) -> Slot:
        """The slot for this key, created on first use. Limits from the current environment replace the old ones; counts and rest stay."""
        label = f"{provider}#{number}"
        with self._lock:
            found = self._slots.get(label)
            if found is None:
                found = self._slots[label] = Slot(provider, number, rpm, rpd, tz)
            else:
                found.rpm, found.rpd, found.tz = rpm, rpd, tz
            return found
    def snapshot(self) -> list[dict]:
        with self._lock:
            slots = sorted(self._slots.values(), key=lambda s: (s.provider != "openrouter", s.provider, s.number))
        return [s.snapshot() for s in slots]
    def clear(self) -> None:
        with self._lock:
            self._slots.clear()
REGISTRY = Registry()
