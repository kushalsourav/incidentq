"""SQLite incident/evidence storage for local-first development.

This is NOT yet a multi-tenant production storage layer.
"""
from __future__ import annotations

import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

DB_DEFAULT = Path(__file__).resolve().parents[1] / "data" / "incidentiq.sqlite"


def db_path() -> Path:
    return Path(os.environ.get("INCIDENTIQ_DB_PATH", str(DB_DEFAULT)))


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    path = db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(path)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def initialize() -> None:
    with connect() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS incidents (
              id TEXT PRIMARY KEY,
              title TEXT NOT NULL,
              source_kind TEXT NOT NULL,
              status TEXT NOT NULL,
              severity TEXT NOT NULL,
              created_at TEXT NOT NULL,
              event_count INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS evidence (
              id TEXT PRIMARY KEY,
              incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
              timestamp TEXT,
              service TEXT NOT NULL,
              level TEXT NOT NULL,
              message TEXT NOT NULL,
              source_file TEXT NOT NULL,
              source_line INTEGER NOT NULL,
              UNIQUE(incident_id, source_file, source_line)
            );
            CREATE INDEX IF NOT EXISTS idx_evidence_incident ON evidence(incident_id);
            """
        )


def list_incidents() -> list[dict]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM incidents ORDER BY created_at DESC").fetchall()
        return [dict(row) for row in rows]


def get_incident(incident_id: str) -> dict | None:
    with connect() as conn:
        row = conn.execute("SELECT * FROM incidents WHERE id = ?", (incident_id,)).fetchone()
        return dict(row) if row else None


def list_evidence(incident_id: str, query: str | None = None, limit: int = 200) -> list[dict]:
    sql = "SELECT * FROM evidence WHERE incident_id = ?"
    params: list = [incident_id]
    if query:
        sql += " AND (message LIKE ? OR service LIKE ?)"
        escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        sql = sql.replace("LIKE ?", "LIKE ? ESCAPE '\\'")
        params.extend([f"%{escaped}%", f"%{escaped}%"])
    sql += " ORDER BY source_line, source_file LIMIT ?"
    params.append(min(limit, 500))
    with connect() as conn:
        rows = conn.execute(sql, params).fetchall()
        return [dict(row) for row in rows]
