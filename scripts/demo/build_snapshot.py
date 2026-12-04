#!/usr/bin/env python3
"""Build the sanitized public-demo SQLite snapshot (Demo_Snapshot) from an IncidentIQ database.

STATUS: written on 2026-11-30 under an owner instruction "write code only". This script has NOT been run and
its test file (backend/tests/test_snapshot_builder.py) has NOT been run. Treat every behavior below as intended,
not as verified.

Usage (standard library only: sqlite3, argparse, hashlib, json, pathlib, re):

    python scripts/demo/build_snapshot.py \\
        --source backend/data/incidentiq.sqlite \\
        --out build/demo/incidentiq.demo.sqlite \\
        [--include-heldout] [--manifest build/demo/incidentiq.demo.manifest.json] [--timestamp 2026-11-30T12:00:00Z]

Defaults: --source backend/data/incidentiq.sqlite, --out build/demo/incidentiq.demo.sqlite,
--manifest <out>.manifest.json (next to the snapshot). `build/` is in .gitignore; the snapshot and the manifest
must never be committed (Requirement 13.9) unless the owner explicitly authorizes it.

How it works
  1. The source is opened ONLY through a read-only, immutable URI (file:...?mode=ro&immutable=1) and copied with
     the SQLite backup API into a temporary file (a private 0700 temp directory, deleted at exit). The source is
     never written. Its sha256 and mtime are compared before and after. Because `immutable=1` ignores a WAL file,
     the builder refuses a source that has a non-empty `<source>-wal` (stop the backend first so the WAL is
     checkpointed on close).
  2. In the COPY, inside one transaction, the excluded rows are deleted (see "Exclusions"). Nothing is updated, so
     every kept row keeps its bytes, primary keys and hashes.
  3. The copy is written with `VACUUM INTO` to a second temporary file, switched to rollback-journal mode, scanned
     for secrets (row by row and as raw bytes) and verified. Only then is it moved to --out (via a `.partial` file
     and `os.replace`). A failed build leaves no output.
  4. A JSON manifest is written next to the snapshot.

Inclusions (rows copied unchanged): incidents, evidence, incident_events, detection_runs, investigation_runs,
investigation_steps, investigation_citations, evaluations, improvement_proposals, proposal_events, benchmark_runs,
benchmark_cases, model_verifications, agent_version_events, schema_migrations, sqlite_sequence and the allow-listed
app_settings rows.

Exclusions
  * Tables emptied completely: sources (connector configs, may hold credentials), source_syncs, notifications.
  * app_settings: only the key `active_agent_version` (value `vN`) is kept. Every other key is removed (decision:
    the key is not secret, and the demo must show which investigator version is active; all other settings are
    unknown and removed by default).
  * Incidents are kept only when source_kind is `controlled-synthetic`, or `public-dataset` with provenance
    `authentic: true`. Everything else is excluded (allow-list, fail closed): `user-upload`, `live-cloudwatch`,
    `live-opensearch`, unknown kinds, unreadable provenance. An incident whose `merged_into` points to an excluded
    incident is excluded too.
  * Held-out incidents (id starting `hold_`, or provenance `split: "heldout"`, for example the PetShop test split)
    are excluded UNLESS --include-heldout is given (decision recorded 2026-11-30: the held-out cases stay unseen in
    the public demo). The split is identified from the database only; the label manifests are never read.
  * Dependents of an excluded incident are removed with it: evidence, incident_events, detection_runs,
    investigation_runs and their steps, citations and evaluations, improvement_proposals (and proposal_events) whose
    incident, run or evaluation is excluded, and benchmark_cases.
  * --judge: the snapshot for JUDGE MODE. It implies --include-heldout. Live replay streams only held-out (unseen) issues and the tour case is one, so a
    judge-mode server needs them; it refuses to start without unseen PetShop issues. Labels stay where only the referee reads them: the database holds no
    label text, and judge mode hides held-out outcomes in every API response until the person asks to reveal a case's known answer. The public
    read-only demo snapshot is built WITHOUT --judge.
  * Benchmarks: a benchmark_runs row with split `heldout` is excluded (with its cases) unless --include-heldout. A
    benchmark that has any case on an excluded incident is excluded as a whole (with its cases), so no benchmark is
    shown with a silently shortened case set. Runs of INCLUDED incidents stay even if their benchmark is excluded.
  * model_verifications and agent_version_events are kept (append-only audit rows; the secret scan covers them).
  No row that references an excluded row may remain: the verification step checks foreign keys, incident ids and the
  benchmark/proposal references, and fails (exit 4) on any new dangling reference. Free-text mentions of an excluded
  incident id in detection_runs.included_incident_ids or incident_events.data_json cannot be removed without
  editing a kept row, so they are counted in the manifest `warnings`.

Sanitisation: every TEXT/BLOB value of every table in the output (and the raw bytes of the file) is matched
against secret patterns: OpenRouter `sk-or-`, `sk-` keys, AWS `AKIA`/`ASIA` ids, private key headers, Bearer
tokens, JWTs, URL user-info, GitHub/Slack/Google tokens, JSON keys named api_key/token/secret/password/... with a
non-empty value, `NAME=value` assignments of credential-like names (including INCIDENTIQ_*, OPENROUTER_*, AWS_*)
and credential-like environment variables. Placeholders such as `[REDACTED]` do not count. On any match the build
fails with exit 3 and prints only table, column, pattern category and row ids, never the value. The patterns are
heuristics and cannot prove the absence of every secret.

Determinism (Requirement 13.8): no wall-clock value is written into the database (the only time source is the
manifest timestamp, taken from --timestamp, then SOURCE_DATE_EPOCH, then the current time). Rows are only deleted,
never rewritten; `VACUUM INTO` rebuilds the file by copying each table in rowid order, so the same source yields the
same rows in the same order; `PRAGMA user_version` and `application_id` are set to fixed values (0); the journal
mode is fixed to `delete`; temp paths never reach the output. The manifest contains file names, not directories.
Two builds of the same source with the same timestamp therefore produce identical row content (checked via a
`content_sha256` over every table) and, with the same SQLite library version, an identical file hash.

Exit codes: 0 success, 2 usage or unsupported source/paths, 3 sanitisation failure (secret pattern found),
4 verification failure, 1 unexpected error.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

BUILDER_VERSION = "1.0.0"
REPO = Path(__file__).resolve().parents[2]
DEFAULT_SOURCE = REPO / "backend" / "data" / "incidentiq.sqlite"
DEFAULT_OUT = REPO / "build" / "demo" / "incidentiq.demo.sqlite"
# Directories the builder must never write into (tests replace this list).
PROTECTED_DIRS: list[Path] = [REPO / "backend" / "data"]

EXIT_OK, EXIT_USAGE, EXIT_SANITISATION, EXIT_VERIFICATION = 0, 2, 3, 4

SQLITE_HEADER = b"SQLite format 3\x00"
FIXED_USER_VERSION = 0
FIXED_APPLICATION_ID = 0
MIN_SCHEMA_VERSION = 8  # backend/app/store.py MIGRATIONS ends at 9; 8 is the oldest schema this builder understands

KEPT_TABLES = ("incidents", "evidence", "incident_events", "detection_runs", "investigation_runs", "investigation_steps",
               "investigation_citations", "evaluations", "improvement_proposals", "proposal_events", "benchmark_runs",
               "benchmark_cases", "model_verifications", "agent_version_events", "schema_migrations", "app_settings",
               "sqlite_sequence", "search_records")
# orchestrator runs, events and live replays are emptied until a recorded run is chosen for the public demo (fail closed)
EMPTIED_TABLES = ("sources", "source_syncs", "notifications", "orchestrator_runs", "orchestrator_events", "live_replays", "official_reports", "shifts", "shift_events", "confirmed_causes")
KNOWN_TABLES = frozenset(KEPT_TABLES) | frozenset(EMPTIED_TABLES)
# In catalog mode (--catalog-only, --judge) the recorded live run of each catalog incident is kept with its replay incident, so these three are pruned to those runs instead of emptied.
RECORDED_RUN_TABLES = ("orchestrator_runs", "orchestrator_events", "live_replays")
def kept_tables() -> tuple[str, ...]:
    return tuple(KEPT_TABLES) + (RECORDED_RUN_TABLES if CATALOG_IDS is not None else ())
def emptied_tables() -> tuple[str, ...]:
    return tuple(t for t in EMPTIED_TABLES if CATALOG_IDS is None or t not in RECORDED_RUN_TABLES)
INCLUDED_SOURCE_KINDS = ("controlled-synthetic", "public-dataset")
APP_SETTINGS_ALLOWED = {"active_agent_version": re.compile(r"^v\d+$")}

# Dangling-reference probes: name -> SQL returning one text key per dangling row.
DANGLING_SQL = {
    "evidence.incident_id": "SELECT id FROM evidence WHERE incident_id NOT IN (SELECT id FROM incidents)",
    "investigation_runs.incident_id": "SELECT id FROM investigation_runs WHERE incident_id NOT IN (SELECT id FROM incidents)",
    "detection_runs.incident_id": "SELECT id FROM detection_runs WHERE incident_id NOT IN (SELECT id FROM incidents)",
    "incident_events.incident_id": "SELECT CAST(id AS TEXT) FROM incident_events WHERE incident_id NOT IN (SELECT id FROM incidents)",
    "incidents.merged_into": "SELECT id FROM incidents WHERE merged_into IS NOT NULL AND merged_into NOT IN (SELECT id FROM incidents)",
    "improvement_proposals.incident_id": "SELECT id FROM improvement_proposals WHERE incident_id NOT IN (SELECT id FROM incidents)",
    "improvement_proposals.source_run_id": "SELECT id FROM improvement_proposals WHERE source_run_id NOT IN (SELECT id FROM investigation_runs)",
    "improvement_proposals.source_evaluation_id": "SELECT id FROM improvement_proposals WHERE source_evaluation_id NOT IN (SELECT id FROM evaluations)",
    "benchmark_cases.incident_id": "SELECT benchmark_id || '/' || incident_id FROM benchmark_cases WHERE incident_id NOT IN (SELECT id FROM incidents)",
    "benchmark_cases.run_id": "SELECT benchmark_id || '/' || incident_id FROM benchmark_cases WHERE run_id IS NOT NULL AND run_id NOT IN (SELECT id FROM investigation_runs)",
    "benchmark_cases.evaluation_id": "SELECT benchmark_id || '/' || incident_id FROM benchmark_cases WHERE evaluation_id IS NOT NULL AND evaluation_id NOT IN (SELECT id FROM evaluations)",
    "benchmark_runs.model_verification_id": "SELECT id FROM benchmark_runs WHERE model_verification_id IS NOT NULL AND model_verification_id NOT IN (SELECT id FROM model_verifications)",
}


class BuildError(Exception):
    code = 1


class UsageProblem(BuildError):
    code = EXIT_USAGE


class SanitisationFailure(BuildError):
    code = EXIT_SANITISATION


class VerificationFailure(BuildError):
    code = EXIT_VERIFICATION


# ---------------------------------------------------------------------------------------------------------------------
# Small helpers

def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def ro_uri(path: Path, immutable: bool) -> str:
    return "file:" + quote(str(path.resolve()), safe="/") + "?mode=ro" + ("&immutable=1" if immutable else "")


def open_source(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(ro_uri(path, immutable=True), uri=True)


def open_readonly(path: Path) -> sqlite3.Connection:
    return sqlite3.connect(ro_uri(path, immutable=False), uri=True)


def table_names(conn: sqlite3.Connection) -> list[str]:
    return [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")]


def _ident(name: str) -> str:
    if name not in KNOWN_TABLES:  # table names in SQL only ever come from the allow-list
        raise UsageProblem(f"unsupported table name: {name!r}")
    return '"' + name + '"'


def resolve_timestamp(arg: str | None) -> str:
    raw = arg if arg else os.environ.get("SOURCE_DATE_EPOCH")
    if raw:
        try:
            moment = datetime.fromtimestamp(int(raw), tz=timezone.utc) if re.fullmatch(r"\d+", raw.strip()) else datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
        except ValueError as exc:
            raise UsageProblem("timestamp must be epoch seconds or ISO 8601") from exc
        if moment.tzinfo is None:
            moment = moment.replace(tzinfo=timezone.utc)
    else:
        moment = datetime.now(timezone.utc)
    return moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def validate_paths(source: Path, out: Path, manifest: Path) -> None:
    src, dst, man = source.resolve(), out.resolve(), manifest.resolve()
    if not src.is_file():
        raise UsageProblem(f"source database not found: {source}")
    with open(src, "rb") as handle:
        if handle.read(16) != SQLITE_HEADER:
            raise UsageProblem("source is not an SQLite database file")
    wal = Path(str(src) + "-wal")
    if wal.exists() and wal.stat().st_size > 0:
        raise UsageProblem("source has a non-empty -wal file; the immutable read would ignore it. Stop the backend (a clean close checkpoints "
                           "the WAL) and run again")
    for label, target in (("--out", dst), ("--manifest", man)):
        if target == src or (target.exists() and src.exists() and os.path.samefile(target, src)):
            raise UsageProblem(f"{label} must not be the source database")
        for protected in PROTECTED_DIRS:
            if target == protected.resolve() or protected.resolve() in target.parents:
                raise UsageProblem(f"{label} must not be inside {protected}")
        if target.is_dir():
            raise UsageProblem(f"{label} is a directory")
    if dst == man:
        raise UsageProblem("--out and --manifest must differ")
    if dst.exists():
        with open(dst, "rb") as handle:
            if dst.stat().st_size and handle.read(16) != SQLITE_HEADER:
                raise UsageProblem("--out exists and is not an SQLite file; refusing to overwrite it")
    if man.exists():
        try:
            if "builder_version" not in json.loads(man.read_text(encoding="utf-8")):
                raise ValueError
        except (ValueError, OSError):
            raise UsageProblem("--manifest exists and is not a snapshot manifest; refusing to overwrite it") from None
    try:
        dst.relative_to(REPO)
    except ValueError:
        return
    if "build" not in dst.relative_to(REPO).parts[:1]:
        print("warning: --out is inside the repository but not under build/. Never commit the snapshot.", file=sys.stderr)


# ---------------------------------------------------------------------------------------------------------------------
# Row digests (byte-identity checks)

def _key_and_order(conn: sqlite3.Connection, table: str) -> tuple[list[int], str]:
    info = conn.execute(f"PRAGMA table_info({_ident(table)})").fetchall()  # cid, name, type, notnull, dflt, pk
    pk = [r for r in info if r[5] > 0]
    pk.sort(key=lambda r: r[5])
    key_idx = [r[0] for r in pk] or [r[0] for r in info]
    order_cols = [r[1] for r in pk] or [r[1] for r in info]
    return key_idx, ", ".join('"' + c + '"' for c in order_cols)


def row_digests(conn: sqlite3.Connection, table: str) -> dict[tuple, str]:
    """Map primary key -> sha256 of the exact row values (type-preserving repr). SQLite may renumber rowids in VACUUM, so
    the key is the declared primary key, never the rowid."""
    key_idx, order = _key_and_order(conn, table)
    out: dict[tuple, str] = {}
    for row in conn.execute(f"SELECT * FROM {_ident(table)} ORDER BY {order}"):
        out[tuple(row[i] for i in key_idx)] = hashlib.sha256(repr(tuple(row)).encode("utf-8", "surrogatepass")).hexdigest()
    return out


def content_sha256(digests: dict[str, dict[tuple, str]]) -> str:
    h = hashlib.sha256()
    for table in sorted(digests):
        h.update(f"[{table}]\n".encode())
        for key in sorted(digests[table], key=repr):
            h.update(repr(key).encode("utf-8", "surrogatepass") + b"=" + digests[table][key].encode() + b"\n")
    return h.hexdigest()


def schema_signature(conn: sqlite3.Connection) -> list[tuple]:
    return [tuple(r) for r in conn.execute("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name")]


# ---------------------------------------------------------------------------------------------------------------------
# Exclusion planning and deletion

CATALOG_IDS: set[str] | None = None  # set by --catalog-only / --judge: keep only the fixed ten incidents of backend/app/catalog.py and live copies of them
def catalog_ids() -> set[str]:
    text = (REPO / "backend" / "app" / "catalog.py").read_text(encoding="utf-8")
    return set(re.findall(r'"n": \d+, "id": "([^"]+)"', text))
def classify_incident(row: tuple, include_heldout: bool) -> str | None:
    """Reason to exclude an incident, or None to keep it. row = (id, source_kind, provenance_json)."""
    incident_id, kind, provenance_json = row
    if kind not in INCLUDED_SOURCE_KINDS:
        return f"source_kind:{kind}"
    try:
        provenance = json.loads(provenance_json or "{}")
    except (ValueError, TypeError):
        return "provenance_unreadable"
    if not isinstance(provenance, dict):
        return "provenance_unreadable"
    if kind == "public-dataset" and provenance.get("authentic") is not True:
        return "public-dataset_not_authentic"
    if CATALOG_IDS is not None and incident_id not in CATALOG_IDS and provenance.get("replay_of") not in CATALOG_IDS:
        return "not_in_catalog"
    if not include_heldout and (str(incident_id).startswith("hold_") or provenance.get("split") == "heldout"):
        return "heldout"
    return None


def plan_exclusions(conn: sqlite3.Connection, include_heldout: bool) -> tuple[dict[str, str], dict[str, str]]:
    rows = conn.execute("SELECT id, source_kind, provenance_json, merged_into FROM incidents ORDER BY id").fetchall()
    excluded_incidents: dict[str, str] = {}
    for incident_id, kind, provenance_json, _merged in rows:
        reason = classify_incident((incident_id, kind, provenance_json), include_heldout)
        if reason:
            excluded_incidents[incident_id] = reason
    changed = True
    while changed:  # an incident merged into an excluded incident would keep a dangling merged_into
        changed = False
        for incident_id, _k, _p, merged in rows:
            if incident_id not in excluded_incidents and merged in excluded_incidents:
                excluded_incidents[incident_id] = "merged_into_excluded_incident"
                changed = True
    excluded_benchmarks: dict[str, str] = {}
    if not include_heldout:
        for (bid,) in conn.execute("SELECT id FROM benchmark_runs WHERE split = 'heldout' ORDER BY id"):
            excluded_benchmarks[bid] = "split_heldout"
    for bid, incident_id in conn.execute("SELECT DISTINCT benchmark_id, incident_id FROM benchmark_cases ORDER BY 1, 2").fetchall():
        if incident_id in excluded_incidents and bid not in excluded_benchmarks:
            excluded_benchmarks[bid] = "case_on_excluded_incident"
    return excluded_incidents, excluded_benchmarks


FINISHED_RUN_STATUSES = ("succeeded", "failed", "timed_out", "limit_reached", "cancelled")
def plan_catalog_runs(conn: sqlite3.Connection, excluded_incidents: dict[str, str], excluded_benchmarks: dict[str, str]) -> dict[str, str]:
    """Catalog mode keeps only the newest finished run of each catalog incident (a run of the incident itself or of a live replay of it), with the replay incident that owns it.
    The other live copies are added to `excluded_incidents`. Returns the older runs of the incidents that stay; a run that a kept benchmark case points at is kept too, because the
    benchmark's result would otherwise lose its runs."""
    assert CATALOG_IDS is not None
    prov = {i: json.loads(p or "{}") for i, p in conn.execute("SELECT id, provenance_json FROM incidents")}
    owner = lambda iid: iid if iid in CATALOG_IDS else prov.get(iid, {}).get("replay_of")  # noqa: E731
    marks = ",".join("?" * len(FINISHED_RUN_STATUSES))
    newest: dict[str, tuple[str, str]] = {}
    for run_id, iid in conn.execute(f"SELECT id, incident_id FROM investigation_runs WHERE status IN ({marks}) ORDER BY created_at, id", FINISHED_RUN_STATUSES):
        if iid not in excluded_incidents and owner(iid) in CATALOG_IDS:
            newest[owner(iid)] = (run_id, iid)
    keep_runs = {r for r, _ in newest.values()}
    keep_copies = {i for _, i in newest.values()}
    for iid in prov:
        if iid not in excluded_incidents and iid not in CATALOG_IDS and iid not in keep_copies:
            excluded_incidents[iid] = "older_replay"
    bench_runs = {r for r, b in conn.execute("SELECT run_id, benchmark_id FROM benchmark_cases WHERE run_id IS NOT NULL") if b not in excluded_benchmarks}
    excluded_runs: dict[str, str] = {}
    for run_id, iid in conn.execute("SELECT id, incident_id FROM investigation_runs"):
        if iid not in excluded_incidents and run_id not in keep_runs and run_id not in bench_runs:
            excluded_runs[run_id] = "older_run"
    return excluded_runs
def apply_exclusions(conn: sqlite3.Connection, excluded_incidents: dict[str, str], excluded_benchmarks: dict[str, str], excluded_runs: dict[str, str] | None = None) -> dict[str, int]:
    """Delete rows in the working COPY (never the source). One transaction; foreign keys are off, so every dependent is
    deleted explicitly. Returns deleted row counts per table."""
    deleted = {t: 0 for t in KNOWN_TABLES}

    def run(table: str, sql: str, params: tuple = ()) -> None:
        deleted[table] += max(conn.execute(sql, params).rowcount, 0)

    conn.execute("BEGIN IMMEDIATE")
    try:
        conn.execute("CREATE TEMP TABLE x_inc (id TEXT PRIMARY KEY)")
        conn.execute("CREATE TEMP TABLE x_bench (id TEXT PRIMARY KEY)")
        conn.executemany("INSERT INTO x_inc VALUES (?)", [(i,) for i in sorted(excluded_incidents)])
        conn.executemany("INSERT INTO x_bench VALUES (?)", [(i,) for i in sorted(excluded_benchmarks)])
        conn.execute("CREATE TEMP TABLE x_run AS SELECT id FROM investigation_runs WHERE incident_id IN (SELECT id FROM x_inc)")
        conn.executemany("INSERT OR IGNORE INTO x_run VALUES (?)", [(r,) for r in sorted(excluded_runs or {})])
        conn.execute("CREATE TEMP TABLE x_eval AS SELECT id FROM evaluations WHERE run_id IN (SELECT id FROM x_run)")
        conn.execute("CREATE TEMP TABLE x_prop AS SELECT id FROM improvement_proposals WHERE incident_id IN (SELECT id FROM x_inc) "
                     "OR source_run_id IN (SELECT id FROM x_run) OR source_evaluation_id IN (SELECT id FROM x_eval)")
        run("investigation_citations", "DELETE FROM investigation_citations WHERE run_id IN (SELECT id FROM x_run)")
        run("investigation_steps", "DELETE FROM investigation_steps WHERE run_id IN (SELECT id FROM x_run)")
        run("evaluations", "DELETE FROM evaluations WHERE run_id IN (SELECT id FROM x_run)")
        run("proposal_events", "DELETE FROM proposal_events WHERE proposal_id IN (SELECT id FROM x_prop)")
        run("improvement_proposals", "DELETE FROM improvement_proposals WHERE id IN (SELECT id FROM x_prop)")
        run("benchmark_cases", "DELETE FROM benchmark_cases WHERE benchmark_id IN (SELECT id FROM x_bench) OR incident_id IN (SELECT id FROM x_inc)")
        run("benchmark_runs", "DELETE FROM benchmark_runs WHERE id IN (SELECT id FROM x_bench)")
        run("investigation_runs", "DELETE FROM investigation_runs WHERE id IN (SELECT id FROM x_run)")
        run("detection_runs", "DELETE FROM detection_runs WHERE incident_id IN (SELECT id FROM x_inc)")
        run("incident_events", "DELETE FROM incident_events WHERE incident_id IN (SELECT id FROM x_inc)")
        run("search_records", "DELETE FROM search_records WHERE incident_id IN (SELECT id FROM x_inc)")
        run("evidence", "DELETE FROM evidence WHERE incident_id IN (SELECT id FROM x_inc)")
        run("incidents", "DELETE FROM incidents WHERE id IN (SELECT id FROM x_inc)")
        for table in emptied_tables():
            if table in table_names(conn):
                run(table, f"DELETE FROM {_ident(table)}")
        if CATALOG_IDS is not None:  # keep the recorded run of each catalog incident: its replay incident, the orchestrator run and its events
            copies = "SELECT id FROM incidents WHERE json_extract(provenance_json, '$.live_replay') IS NOT NULL"
            run("orchestrator_events", f"DELETE FROM orchestrator_events WHERE run_id NOT IN (SELECT id FROM orchestrator_runs WHERE incident_id IN ({copies}))")
            run("orchestrator_runs", f"DELETE FROM orchestrator_runs WHERE incident_id IS NULL OR incident_id NOT IN ({copies})")
            run("live_replays", f"DELETE FROM live_replays WHERE incident_id NOT IN ({copies})")
        # app_settings: keep only allow-listed keys whose value has the expected shape
        for key, value in conn.execute("SELECT key, value FROM app_settings ORDER BY key").fetchall():
            pattern = APP_SETTINGS_ALLOWED.get(key)
            if pattern is None or not pattern.match(str(value)):
                run("app_settings", "DELETE FROM app_settings WHERE key = ?", (key,))
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    return deleted


def dangling(conn: sqlite3.Connection) -> set[str]:
    present = set(table_names(conn))
    found: set[str] = set()
    for name, sql in DANGLING_SQL.items():
        table = name.split(".")[0]
        if table not in present:
            continue
        found.update(f"{name}:{r[0]}" for r in conn.execute(sql))
    return found


# ---------------------------------------------------------------------------------------------------------------------
# Secret scan

_PLACEHOLDER_RE = re.compile(r"^(?:\[REDACTED[A-Z_]*\]|<[^>]*>|\*+|x+|\.{3}|redacted|null|none|changeme|\$\{.*\})$", re.IGNORECASE)
_KEYWORDS = r"(?:api[_-]?key|apikey|secret|password|passwd|token|credentials?|private[_-]?key|access[_-]?key|authorization)"


def _significant(value: str) -> bool:
    value = value.strip()
    return bool(value) and not value.isdigit() and not _PLACEHOLDER_RE.match(value)


# (category, compiled regex, group holding a value that must be non-placeholder or None)
SECRET_PATTERNS: list[tuple[str, re.Pattern, int | None]] = [
    ("openrouter_key", re.compile(r"sk-or-[A-Za-z0-9_-]{8,}"), None),
    ("api_key_sk", re.compile(r"\bsk-(?!or-)[A-Za-z0-9_-]{20,}"), None),
    ("aws_access_key_id", re.compile(r"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b"), None),
    ("aws_secret_access_key", re.compile(r"(?i)aws_secret_access_key[^A-Za-z0-9]{1,6}[A-Za-z0-9/+=]{40}"), None),
    ("private_key_header", re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY"), None),
    ("bearer_token", re.compile(r"(?i)\bbearer\s+(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/=-]{16,}"), None),
    ("jwt", re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}"), None),
    ("url_userinfo", re.compile(r"(?i)\b[a-z][a-z0-9+.-]*://[^/\s:@]+:([^@\s/]+)@"), 1),
    ("github_token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}"), None),
    ("slack_token", re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}"), None),
    ("google_api_key", re.compile(r"\bAIza[0-9A-Za-z_-]{35}"), None),
    # JSON keys (also inside escaped JSON strings) with a non-empty value
    ("secret_json_key", re.compile(rf"""(?i){_KEYWORDS}[A-Za-z0-9_.-]*\\*["']\s*:\s*\\*["']([^"'\\]*)"""), 1),
    # credential-like environment variable names with a value (INCIDENTIQ_*, OPENROUTER_*, AWS_*, ...)
    ("env_credential_value", re.compile(r"(?:API_KEY|SECRET|PASSWORD|PASSWD|TOKEN|ACCESS_KEY|CREDENTIALS?)[A-Z0-9_]*[ \t]*=[ \t]*[\"']?([^\s\"'\\<\[${,;&}\]]{4,})"), 1),
    # `)` ends a value, so prose such as "(max_output_tokens=2000)" reads as the number 2000, not as a secret.
    ("secret_assignment", re.compile(rf"""(?i){_KEYWORDS}[A-Za-z0-9_]*[ \t]*=[ \t]*["']?([^\s"'\\<\[${{,;&}}\])]{{4,}})"""), 1),
]


def categories_in(text: str) -> set[str]:
    found: set[str] = set()
    for category, pattern, group in SECRET_PATTERNS:
        for match in pattern.finditer(text):
            if group is None or _significant(match.group(group)):
                found.add(category)
                break
    return found


def scan_database(path: Path) -> dict[tuple[str, str, str], dict]:
    """Rows scan: (table, column, category) -> {count, rowids}. Never stores matched text."""
    findings: dict[tuple[str, str, str], dict] = {}
    conn = open_readonly(path)
    try:
        for table in table_names(conn):
            if table.startswith("sqlite_") and table != "sqlite_sequence":
                continue
            cols = [r[1] for r in conn.execute(f'PRAGMA table_info("{table}")')]
            for row in conn.execute(f'SELECT rowid, * FROM "{table}"'):
                for col, value in zip(cols, row[1:]):
                    if isinstance(value, bytes):
                        value = value.decode("latin-1")
                    if not isinstance(value, str) or len(value) < 8:
                        continue
                    for category in categories_in(value):
                        entry = findings.setdefault((table, col, category), {"count": 0, "rowids": []})
                        entry["count"] += 1
                        if len(entry["rowids"]) < 5:
                            entry["rowids"].append(row[0])
    finally:
        conn.close()
    return findings


def scan_file_bytes(path: Path) -> set[str]:
    return categories_in(path.read_bytes().decode("latin-1"))


def report_and_raise_if_secrets(path: Path) -> None:
    findings = scan_database(path)
    raw = scan_file_bytes(path)
    if not findings and not raw:
        return
    lines = ["Secret scan FAILED. Values are never printed. Nothing was written to --out."]
    for (table, column, category), info in sorted(findings.items()):
        lines.append(f"  {table}.{column}: {category} x{info['count']} (rowids {info['rowids']})")
    unlocated = sorted(raw - {c for (_t, _c, c) in findings})
    for category in unlocated:
        lines.append(f"  raw file bytes: {category} (not tied to a row; possibly free pages, schema or indexes)")
    if not unlocated and raw:
        lines.append("  raw file scan matched the same categories")
    raise SanitisationFailure("\n".join(lines))


# ---------------------------------------------------------------------------------------------------------------------
# Verification

def verify_snapshot(source: Path, snapshot: Path, deleted: dict[str, int], dangling_before: set[str]) -> tuple[dict, dict[str, dict[tuple, str]]]:
    problems: list[str] = []
    snap = open_readonly(snapshot)
    try:
        if [r[0] for r in snap.execute("PRAGMA integrity_check")] != ["ok"]:
            problems.append("PRAGMA integrity_check is not ok")
        fk = snap.execute("PRAGMA foreign_key_check").fetchall()
        if fk:
            problems.append(f"PRAGMA foreign_key_check reports {len(fk)} violation(s) (tables: {sorted({r[0] for r in fk})})")
        try:
            snap.execute("CREATE TABLE _probe_write (x)")
            problems.append("snapshot accepted a write on a read-only connection")
        except sqlite3.OperationalError:
            pass
        snap_tables = set(table_names(snap))
        for table in emptied_tables():
            if table in snap_tables and snap.execute(f"SELECT COUNT(*) FROM {_ident(table)}").fetchone()[0]:
                problems.append(f"table {table} is not empty")
        bad_kinds = snap.execute("SELECT DISTINCT source_kind FROM incidents WHERE source_kind NOT IN ('controlled-synthetic','public-dataset')").fetchall()
        if bad_kinds:
            problems.append("incidents with an excluded source_kind remain")
        extra_settings = [r[0] for r in snap.execute("SELECT key FROM app_settings") if r[0] not in APP_SETTINGS_ALLOWED]
        if extra_settings:
            problems.append("app_settings keys outside the allow-list remain")
        new_dangling = dangling(snap) - dangling_before
        if new_dangling:
            problems.append(f"{len(new_dangling)} dangling reference(s) introduced by exclusion: {sorted({d.split(':')[0] for d in new_dangling})}")
        src = open_source(source)
        try:
            if schema_signature(src) != schema_signature(snap):
                problems.append("schema (sqlite_master) differs from the source")
            src_tables = set(table_names(src))
            src_digests: dict[str, dict[tuple, str]] = {}
            snap_digests: dict[str, dict[tuple, str]] = {}
            for table in sorted(KNOWN_TABLES & src_tables):
                src_digests[table] = row_digests(src, table)
                snap_digests[table] = row_digests(snap, table) if table in snap_tables else {}
            for table in sorted(kept_tables()):
                if table not in src_digests:
                    continue
                s, d = src_digests[table], snap_digests[table]
                changed = [k for k, v in d.items() if s.get(k) != v]
                if changed:
                    problems.append(f"{table}: {len(changed)} row(s) are not byte-identical to the source (or have no source row)")
                if len(d) != len(s) - deleted.get(table, 0):
                    problems.append(f"{table}: snapshot has {len(d)} rows, expected {len(s) - deleted.get(table, 0)}")
        finally:
            src.close()
    finally:
        snap.close()
    if problems:
        raise VerificationFailure("Verification FAILED:\n  " + "\n  ".join(problems))
    return {"integrity_check": "ok", "foreign_key_check": "empty", "read_only_open": "ok", "included_rows_byte_identical": True,
            "schema_identical_to_source": True, "new_dangling_references": 0}, {t: snap_digests[t] for t in snap_digests}


# ---------------------------------------------------------------------------------------------------------------------
# Build

def _warnings(snapshot: Path, excluded_incidents: dict[str, str], dangling_before: set[str], dangling_after: set[str]) -> list[str]:
    warnings: list[str] = []
    if dangling_after:
        warnings.append(f"{len(dangling_after)} reference(s) were already dangling in the source and are kept unchanged")
    ids = [i for i in excluded_incidents if len(i) >= 4]
    if ids:
        conn = open_readonly(snapshot)
        try:
            hits = 0
            for text, in conn.execute("SELECT included_incident_ids FROM detection_runs UNION ALL SELECT data_json FROM incident_events"):
                if any(i in (text or "") for i in ids):
                    hits += 1
            if hits:
                warnings.append(f"{hits} kept detection_runs/incident_events row(s) mention an excluded incident id as text (rows are byte-identical to the source and were not edited)")
        finally:
            conn.close()
    return warnings


def build(source: Path, out: Path, manifest_path: Path, include_heldout: bool, timestamp: str, judge: bool = False) -> dict:
    validate_paths(source, out, manifest_path)
    source = source.resolve()
    src_sha_before = sha256_file(source)
    src_stat_before = source.stat()
    sqlite_version = sqlite3.sqlite_version
    if sqlite3.sqlite_version_info < (3, 27, 0):
        raise UsageProblem(f"SQLite {sqlite_version} is too old for VACUUM INTO (needs 3.27)")

    with tempfile.TemporaryDirectory(prefix="incidentiq-snapshot-") as tmp_name:  # mkdtemp: mode 0700
        tmp = Path(tmp_name)
        work, built = tmp / "work.sqlite", tmp / "snapshot.sqlite"

        src_conn = open_source(source)
        try:
            unknown = sorted(set(table_names(src_conn)) - KNOWN_TABLES - {"sqlite_stat1"})
            if unknown:
                raise UsageProblem(f"source has tables the builder does not know: {unknown}. Update the builder allow-list before building.")
            work_conn = sqlite3.connect(work)
            try:
                src_conn.backup(work_conn)  # the only read of the source data
            finally:
                work_conn.close()
        finally:
            src_conn.close()

        conn = sqlite3.connect(work, isolation_level=None)
        try:
            conn.execute("PRAGMA journal_mode = DELETE")
            conn.execute("PRAGMA foreign_keys = OFF")
            if conn.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                raise UsageProblem("the source copy failed PRAGMA quick_check")
            version = conn.execute("SELECT MAX(version) FROM schema_migrations").fetchone()[0]
            if version is None or version < MIN_SCHEMA_VERSION:
                raise UsageProblem(f"source schema version {version} is older than {MIN_SCHEMA_VERSION}; start the backend once to migrate it, then rebuild")
            excluded_incidents, excluded_benchmarks = plan_exclusions(conn, include_heldout)
            excluded_runs = plan_catalog_runs(conn, excluded_incidents, excluded_benchmarks) if CATALOG_IDS is not None else {}
            dangling_before = dangling(conn)
            deleted = apply_exclusions(conn, excluded_incidents, excluded_benchmarks, excluded_runs)
            conn.execute(f"PRAGMA user_version = {FIXED_USER_VERSION}")
            conn.execute(f"PRAGMA application_id = {FIXED_APPLICATION_ID}")
            conn.execute("VACUUM INTO ?", (str(built),))
        finally:
            conn.close()

        fix = sqlite3.connect(built, isolation_level=None)  # keep the file readable from a read-only mount
        try:
            fix.execute("PRAGMA journal_mode = DELETE")
        finally:
            fix.close()
        for suffix in ("-wal", "-shm", "-journal"):
            if Path(str(built) + suffix).exists():
                raise VerificationFailure(f"unexpected sidecar file next to the snapshot: {suffix}")

        report_and_raise_if_secrets(built)  # exit 3; nothing is written to --out
        verification, snap_digests = verify_snapshot(source, built, deleted, dangling_before)

        out.parent.mkdir(parents=True, exist_ok=True)
        for suffix in ("-wal", "-shm", "-journal"):
            stale = Path(str(out) + suffix)
            if stale.exists():
                stale.unlink()
        part = out.with_name(out.name + ".partial")
        shutil.copyfile(built, part)
        os.replace(part, out)

    final_sha = sha256_file(out)
    verification["snapshot_opens_read_only_at_final_path"] = True
    final = open_readonly(out)
    try:
        if [r[0] for r in final.execute("PRAGMA integrity_check")] != ["ok"]:
            raise VerificationFailure("the placed snapshot failed PRAGMA integrity_check")
        ids = {
            "incidents": [r[0] for r in final.execute("SELECT id FROM incidents ORDER BY id")],
            "runs": [r[0] for r in final.execute("SELECT id FROM investigation_runs ORDER BY id")],
            "evaluations": [r[0] for r in final.execute("SELECT id FROM evaluations ORDER BY id")],
            "benchmarks": [r[0] for r in final.execute("SELECT id FROM benchmark_runs ORDER BY id")],
            "proposals": [r[0] for r in final.execute("SELECT id FROM improvement_proposals ORDER BY id")],
        }
        kept_settings = [r[0] for r in final.execute("SELECT key FROM app_settings ORDER BY key")]
        snap_counts = {t: final.execute(f"SELECT COUNT(*) FROM {_ident(t)}").fetchone()[0] for t in sorted(KNOWN_TABLES & set(table_names(final)))}
    finally:
        final.close()
    if sha256_file(out) != final_sha:
        raise VerificationFailure("the snapshot file changed while it was being opened read-only")

    src_sha_after = sha256_file(source)
    src_stat_after = source.stat()
    if src_sha_after != src_sha_before or src_stat_after.st_mtime_ns != src_stat_before.st_mtime_ns or src_stat_after.st_size != src_stat_before.st_size:
        raise VerificationFailure("the source database changed during the build")

    src_ro = open_source(source)
    try:
        src_counts = {t: src_ro.execute(f"SELECT COUNT(*) FROM {_ident(t)}").fetchone()[0] for t in sorted(KNOWN_TABLES & set(table_names(src_ro)))}
    finally:
        src_ro.close()
    after = open_readonly(out)
    try:
        warnings = _warnings(out, excluded_incidents, dangling_before, dangling(after))
    finally:
        after.close()

    manifest = {
        "builder_version": BUILDER_VERSION,
        "generated_at_utc": timestamp,
        "sqlite_library_version": sqlite_version,
        "options": {"include_heldout": include_heldout, "judge": judge},
        "source": {"file_name": source.name, "sha256": src_sha_after, "size_bytes": src_stat_after.st_size, "opened": "file:...?mode=ro&immutable=1 (backup API)"},
        "snapshot": {"file_name": out.name, "sha256": final_sha, "size_bytes": out.stat().st_size, "content_sha256": content_sha256(snap_digests),
                     "user_version": FIXED_USER_VERSION, "journal_mode": "delete"},
        "tables": {t: {"source_rows": src_counts.get(t, 0), "snapshot_rows": snap_counts.get(t, 0),
                       "excluded_rows": src_counts.get(t, 0) - snap_counts.get(t, 0)} for t in sorted(src_counts)},
        "included_ids": ids,
        "excluded": {"incidents": dict(sorted(excluded_incidents.items())), "benchmarks": dict(sorted(excluded_benchmarks.items())),
                     "emptied_tables": [t for t in emptied_tables() if t in src_counts], "older_runs_excluded": len(excluded_runs),
                     "app_settings_kept_keys": kept_settings,
                     "app_settings_removed_rows": deleted["app_settings"]},
        "verification": verification,
        "warnings": warnings,
        "determinism": "no wall-clock in the database; rows only deleted; VACUUM INTO in rowid order; fixed user_version/application_id/journal_mode",
    }
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    part = manifest_path.with_name(manifest_path.name + ".partial")
    part.write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    os.replace(part, manifest_path)
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build the sanitized public-demo SQLite snapshot (never commit the output).")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE, help="source database (opened read-only and immutable)")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="snapshot path (default build/demo/incidentiq.demo.sqlite)")
    parser.add_argument("--manifest", type=Path, default=None, help="manifest path (default <out>.manifest.json)")
    parser.add_argument("--include-heldout", action="store_true", help="keep held-out incidents and benchmarks (default: excluded)")
    parser.add_argument("--judge", action="store_true", help="build the snapshot for judge mode: keeps the held-out PetShop issues and held-out controlled cases (incidents and events), "
                        "so live replay, \"Surprise me\" and the featured tour case work on the deployed server. Judge mode hides every label; the public read-only snapshot is built without this flag")
    parser.add_argument("--catalog-only", action="store_true", help="keep only the ten catalog incidents (and live copies of them); implied by --judge")
    parser.add_argument("--timestamp", default=None, help="manifest timestamp (epoch seconds or ISO 8601); default SOURCE_DATE_EPOCH, then now")
    args = parser.parse_args(argv)
    out = args.out
    manifest = args.manifest or out.with_name(out.stem + ".manifest.json")
    try:
        timestamp = resolve_timestamp(args.timestamp)
        if args.catalog_only or args.judge:
            global CATALOG_IDS
            CATALOG_IDS = catalog_ids()
        result = build(args.source, out, manifest, args.include_heldout or args.judge, timestamp, judge=args.judge)
    except BuildError as exc:
        print(str(exc), file=sys.stderr)
        return exc.code
    except sqlite3.Error as exc:
        print(f"SQLite error: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 1
    snap = result["snapshot"]
    print(f"Snapshot written: {out}")
    print(f"  sha256 {snap['sha256']}  content_sha256 {snap['content_sha256']}")
    print(f"  source sha256 {result['source']['sha256']}")
    print(f"  incidents {len(result['included_ids']['incidents'])}, runs {len(result['included_ids']['runs'])}, "
          f"evaluations {len(result['included_ids']['evaluations'])}, benchmarks {len(result['included_ids']['benchmarks'])}")
    print(f"  excluded incidents {len(result['excluded']['incidents'])}, benchmarks {len(result['excluded']['benchmarks'])}")
    for warning in result["warnings"]:
        print(f"  warning: {warning}")
    print(f"Manifest written: {manifest}")
    print("Do not commit the snapshot or the manifest.")
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
