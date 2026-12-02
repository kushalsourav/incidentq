"""Background scheduler for live sources. Off unless INCIDENTIQ_SCHEDULER=on. Syncs due sources one at a time."""
from __future__ import annotations
import asyncio
import logging
import os

log = logging.getLogger("incidentiq.scheduler")
TICK_SECONDS = 15


def enabled() -> bool:
    from ..judge import enabled as judge_mode
    from ..readonly import enabled as read_only
    return os.environ.get("INCIDENTIQ_SCHEDULER", "off").lower() == "on" and not read_only() and not judge_mode()  # never syncs on a read-only or judge-mode instance


async def run_forever(provider_source_factory, tick: float = TICK_SECONDS) -> None:
    from .service import due_sources
    from .sync import sync_source
    while True:
        try:
            for source in await asyncio.to_thread(due_sources):
                try:
                    await asyncio.to_thread(sync_source, source["id"], provider_source=provider_source_factory())
                except Exception as exc:  # noqa: BLE001 - one source must not stop the others
                    log.warning("scheduled sync of %s failed: %s", source["id"], type(exc).__name__)
        except Exception as exc:  # noqa: BLE001
            log.warning("scheduler tick failed: %s", type(exc).__name__)
        await asyncio.sleep(tick)
