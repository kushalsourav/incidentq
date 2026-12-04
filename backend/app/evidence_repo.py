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


def _record_view(rec) -> dict:
    return {"id": rec["id"], "timestamp": rec["as_of"], "service": rec["scope"], "level": "INFO", "message": rec["message"], "kind": "search", "source": "search:0"}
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
            if row is None:
                rec = conn.execute("SELECT * FROM search_records WHERE incident_id = ? AND id = ?", (incident_id, evidence_id)).fetchone()
                return _record_view(rec) if rec else None
        return _view(row)
    def record_empty_search(self, incident_id, *, query=None, service=None, level=None, since=None, until=None):
        """A search that found nothing is itself evidence of absence: it is stored (once per question and moment) under an id the answer may cite.
        The moment is the latest time in the data that had arrived, so the same question on the same data gives the same record, and a stream that has grown gives a new one."""
        import hashlib
        from datetime import datetime, timezone
        from .ingestion import redact
        scope = service or "all services"
        asked = []
        if query:
            asked.append(redact(query)[:80])
        if level:
            asked.append(f"{level.upper()} records")
        if since:
            asked.append(f"since {since}")
        if until:
            asked.append(f"until {until}")
        description = ", ".join(asked) or "any record"
        with connect() as conn:
            as_of = conn.execute("SELECT MAX(ts_utc) AS t FROM evidence WHERE incident_id = ? AND ts_utc IS NOT NULL AND kind != 'structure'", (incident_id,)).fetchone()["t"]
            message = f"search in {scope} for {description}: 0 results" + (f" at {as_of}" if as_of else "")
            rid = "srch_" + hashlib.sha256(f"{incident_id}|{message}".encode("utf-8")).hexdigest()[:20]
            conn.execute("INSERT OR IGNORE INTO search_records (id, incident_id, created_at, scope, description, as_of, message) VALUES (?,?,?,?,?,?,?)",
                         (rid, incident_id, datetime.now(timezone.utc).isoformat(), scope, description, as_of, message))
            rec = conn.execute("SELECT * FROM search_records WHERE id = ?", (rid,)).fetchone()
        return _record_view(rec)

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
