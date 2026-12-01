"""Read-only evidence access used by investigator tools.

Future connectors (CloudWatch Logs, OpenSearch, OpenTelemetry) implement `EvidenceRepository`. The investigator
only sees `source_alias` (neutral), never the original file name.
"""
from __future__ import annotations
from typing import Protocol
from .store import connect

MAX_ROWS = 50
MAX_METRIC_POINTS = 20000
SEVERE = ("ERROR", "CRITICAL", "FATAL")
_COLUMNS = "id, ts_utc, timestamp, service, level, message, kind, source_alias, source_line"


class EvidenceRepository(Protocol):
    def search(self, incident_id: str, *, query: str | None = None, service: str | None = None, level: str | None = None,
               since: str | None = None, until: str | None = None, limit: int = 20) -> list[dict]: ...
    def get(self, incident_id: str, evidence_id: str) -> dict | None: ...
    def list_services(self, incident_id: str) -> list[dict]: ...
    def service_summary(self, incident_id: str, service: str) -> dict | None: ...
    def metric_points(self, incident_id: str) -> list[dict]: ...
    def structure_edges(self, incident_id: str, component: str) -> list[dict]: ...


def _view(row) -> dict:
    return {"id": row["id"], "timestamp": row["ts_utc"] or row["timestamp"], "service": row["service"], "level": row["level"],
            "message": row["message"], "kind": row["kind"], "source": f"{row['source_alias']}:{row['source_line']}"}


def _escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


class SqliteEvidenceRepository:
    def search(self, incident_id, *, query=None, service=None, level=None, since=None, until=None, limit=20):
        sql = f"SELECT {_COLUMNS} FROM evidence WHERE incident_id = ?"
        params: list = [incident_id]
        if query:
            sql += " AND message LIKE ? ESCAPE '\\'"
            params.append(f"%{_escape(query)}%")
        if service:
            sql += " AND service = ?"
            params.append(service)
        if level:
            sql += " AND level = ?"
            params.append(level.upper())
        if since:
            sql += " AND ts_utc >= ?"
            params.append(since)
        if until:
            sql += " AND ts_utc <= ?"
            params.append(until)
        # Structure rows (recorded component-graph edges, untimed) come last so they never crowd out observations.
        sql += " ORDER BY CASE WHEN kind = 'structure' THEN 1 ELSE 0 END, COALESCE(ts_utc, ''), source_line LIMIT ?"
        params.append(max(1, min(limit, MAX_ROWS)))
        with connect() as conn:
            return [_view(r) for r in conn.execute(sql, params).fetchall()]

    def get(self, incident_id, evidence_id):
        with connect() as conn:
            row = conn.execute(f"SELECT {_COLUMNS} FROM evidence WHERE incident_id = ? AND id = ?", (incident_id, evidence_id)).fetchone()
        return _view(row) if row else None

    def list_services(self, incident_id):
        with connect() as conn:
            rows = conn.execute(
                "SELECT service, COUNT(*) AS events, SUM(CASE WHEN level IN ('ERROR','CRITICAL','FATAL') THEN 1 ELSE 0 END) AS errors "
                "FROM evidence WHERE incident_id = ? AND kind != 'structure' GROUP BY service ORDER BY service", (incident_id,)).fetchall()
        return [{"service": r["service"], "events": r["events"], "errors": r["errors"]} for r in rows]

    def service_summary(self, incident_id, service):
        with connect() as conn:
            rows = conn.execute(f"SELECT {_COLUMNS} FROM evidence WHERE incident_id = ? AND service = ? AND kind != 'structure' ORDER BY COALESCE(ts_utc, ''), source_line", (incident_id, service)).fetchall()
        if not rows:
            return None
        by_level: dict[str, int] = {}
        for r in rows:
            by_level[r["level"]] = by_level.get(r["level"], 0) + 1
        stamps = [r["ts_utc"] for r in rows if r["ts_utc"]]
        severe_ids = [r["id"] for r in rows if r["level"] in SEVERE][:10]
        return {"service": service, "events": len(rows), "levels": dict(sorted(by_level.items())),
                "first_timestamp": min(stamps) if stamps else None, "last_timestamp": max(stamps) if stamps else None,
                "severe_evidence_ids": severe_ids}
    def metric_points(self, incident_id):
        """Every metric-kind row of this incident as {id, ts, service, metric, value}, capped at MAX_METRIC_POINTS.
        Used by the deterministic metric tools. The value is read from the stored attributes, falling back to the message `name=value`."""
        import json
        with connect() as conn:
            rows = conn.execute("SELECT id, ts_utc, service, message, attributes FROM evidence WHERE incident_id = ? AND kind = 'metric' "
                                "ORDER BY COALESCE(ts_utc, ''), source_line LIMIT ?", (incident_id, MAX_METRIC_POINTS)).fetchall()
        out = []
        for r in rows:
            try:
                attrs = json.loads(r["attributes"] or "{}")
            except ValueError:
                attrs = {}
            name, value = attrs.get("metric"), attrs.get("value")
            if (not name or value is None) and "=" in r["message"]:
                head, _, tail = r["message"].partition("=")
                name = name or head
                try:
                    value = float(tail)
                except ValueError:
                    value = None
            if name and value is not None:
                out.append({"id": r["id"], "ts": r["ts_utc"], "service": r["service"], "metric": str(name), "value": value})
        return out
    def structure_edges(self, incident_id, component):
        """Structure rows (recorded component-graph edges) of this incident that touch `component`, as {id, source, target}, in a stable order."""
        import json
        with connect() as conn:
            rows = conn.execute("SELECT id, attributes FROM evidence WHERE incident_id = ? AND kind = 'structure' ORDER BY source_line, id", (incident_id,)).fetchall()
        out = []
        for r in rows:
            try:
                a = json.loads(r["attributes"] or "{}")
            except ValueError:
                continue
            if isinstance(a.get("source"), str) and isinstance(a.get("target"), str) and component in (a["source"], a["target"]):
                out.append({"id": r["id"], "source": a["source"], "target": a["target"]})
        return out
