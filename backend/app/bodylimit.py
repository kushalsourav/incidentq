"""Request body size limit, enforced before any route or multipart parsing (pure ASGI, so streamed bodies are counted).

Requests declaring a Content-Length above the limit get 413 immediately; bodies without a length (chunked) are cut
off with 413 as soon as the running total exceeds the limit. Default 3 MiB (upload limit 2 MiB plus form overhead);
override with INCIDENTIQ_MAX_BODY_BYTES.
"""
from __future__ import annotations
import json
import os

DEFAULT_LIMIT = 3 * 1024 * 1024


def limit() -> int:
    try:
        return max(1024, int(os.environ.get("INCIDENTIQ_MAX_BODY_BYTES", DEFAULT_LIMIT)))
    except ValueError:
        return DEFAULT_LIMIT


class BodyTooLarge(Exception):
    pass


class BodyLimitMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        cap = limit()
        headers = dict(scope.get("headers") or [])
        declared = headers.get(b"content-length")
        if declared is not None:
            try:
                if int(declared) > cap:
                    return await _reject(send, cap)
            except ValueError:
                return await _reject(send, cap, status=400, detail="Invalid Content-Length")
        seen = 0
        started = False

        async def counted_receive():
            nonlocal seen
            message = await receive()
            if message["type"] == "http.request":
                seen += len(message.get("body", b""))
                if seen > cap:
                    raise BodyTooLarge()
            return message

        async def tracking_send(message):
            nonlocal started
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, counted_receive, tracking_send)
        except BodyTooLarge:
            if not started:
                await _reject(send, cap)


async def _reject(send, cap: int, status: int = 413, detail: str | None = None):
    body = json.dumps({"detail": detail or f"Request body exceeds {cap} bytes"}).encode()
    await send({"type": "http.response.start", "status": status, "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
    await send({"type": "http.response.body", "body": body})
