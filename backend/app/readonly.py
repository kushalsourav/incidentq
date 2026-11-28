"""Read-only mode for a public demo (INCIDENTIQ_READ_ONLY=on).

When enabled, every request that is not GET, HEAD or OPTIONS is refused with 403 before it reaches a route, so a
public demo can show saved incidents, runs, evaluations, graphs and benchmarks without exposing uploads, model
calls, connector syncs, version activation or any other write. This is not authentication; it is the minimum
control required before the unauthenticated API may be reached from outside localhost (see docs/SECURITY_REVIEW.md).
"""
from __future__ import annotations
import os
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


OFF_VALUES = {"", "off", "0", "false", "no"}
ON_VALUES = {"on", "1", "true", "yes"}


def enabled() -> bool:
    """Fails closed: only an explicit off value (or an unset variable) leaves the API writable. Any other value,
    including typos, enables read-only mode. INCIDENTIQ_PUBLIC_DEMO=on always forces read-only."""
    if os.environ.get("INCIDENTIQ_PUBLIC_DEMO", "").strip().lower() in ON_VALUES:
        return True
    return os.environ.get("INCIDENTIQ_READ_ONLY", "off").strip().lower() not in OFF_VALUES


class ReadOnlyMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        if enabled() and request.method.upper() not in SAFE_METHODS:
            return JSONResponse({"detail": "This IncidentIQ instance is read-only (public demo). Changes are disabled."}, status_code=403)
        return await call_next(request)
