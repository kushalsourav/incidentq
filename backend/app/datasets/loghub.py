"""Importer for Loghub 2k structured log samples (https://github.com/logpai/loghub).

Each system's `<System>_2k.log_structured.csv` becomes one incident with public-dataset provenance. Loghub provides
no incident-level root cause, so no evaluator manifest is written and evaluations stay `unverified`.

Per-system handling, from the upstream column layouts:
- Apache:  LineId,Time,Level,Content,...           Time "Sun Dec 04 04:47:44 2005" (no timezone: UTC assumed, flagged)
- BGL:     LineId,Label,Timestamp,Date,Node,Time,NodeRepeat,Type,Component,Level,Content,...
           Timestamp is unix seconds (UTC). `Label` (alert tags) is a LABEL and is dropped from evidence.
- HDFS:    LineId,Date,Time,Pid,Level,Component,Content,...   Date yymmdd, Time HHMMSS (no timezone: UTC assumed, flagged)
- Linux:   LineId,Month,Date,Time,Level,Component,PID,Content,...   no year in the source: untimed. The `Level`
           column holds the host name in this file, so the level is inferred from the message text and flagged.
- OpenSSH: LineId,Date,Day,Time,Component,Pid,Content,...   no year: untimed. Level inferred and flagged.
"""
from __future__ import annotations
import csv
import io
from datetime import datetime, timezone
from pathlib import Path
from ..benchmark_dir import EXTERNAL_DIR
from ..ingestion import InvalidEvidence, insert_incident, make_record
from ..store import get_incident

DATASET = "loghub"
UPSTREAM = "https://github.com/logpai/loghub"
COMMIT = "dd61d0952749ee7963bde24220d1be5ede023033"
TERMS = "Loghub datasets are freely available for research or academic work; see the upstream repository for usage and distribution."
LOGHUB_CITATION = ("Zhu, He, He, Liu, Lyu. Loghub: A Large Collection of System Log Datasets for AI-driven Log Analytics. ISSRE 2023.")
SYSTEMS = {
    "Apache": {"columns": ["LineId", "Time", "Level", "Content"], "service": "apache-httpd", "cite": "Public Security Log Sharing Site"},
    "BGL": {"columns": ["LineId", "Label", "Timestamp", "Component", "Level", "Content"], "service": None,
            "cite": "Oliner & Stearley. What Supercomputers Say: A Study of Five System Logs. DSN 2007."},
    "HDFS": {"columns": ["LineId", "Date", "Time", "Level", "Component", "Content"], "service": None,
             "cite": "Xu, Huang, Fox, Patterson, Jordan. Detecting Large-Scale System Problems by Mining Console Logs. SOSP 2009."},
    "Linux": {"columns": ["LineId", "Month", "Date", "Time", "Component", "Content"], "service": None, "cite": "Public Security Log Sharing Site"},
    "OpenSSH": {"columns": ["LineId", "Date", "Day", "Time", "Content"], "service": "sshd", "cite": "Loghub lab collection"},
}
LEVELS = {"ERROR": "ERROR", "ERR": "ERROR", "SEVERE": "ERROR", "FAILURE": "ERROR", "FATAL": "FATAL", "WARN": "WARN", "WARNING": "WARN",
          "NOTICE": "INFO", "INFO": "INFO", "DEBUG": "DEBUG"}


def _inferred_level(text: str) -> str:
    low = text.lower()
    return "ERROR" if "error" in low else "WARN" if "warn" in low else "INFO"


def _iso(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%S")  # naive: make_record assumes UTC and flags it


def parse_structured(system: str, content: bytes, source_file: str | None = None) -> tuple[list[dict], dict]:
    if system not in SYSTEMS:
        raise InvalidEvidence(f"Unsupported Loghub system {system!r}")
    spec = SYSTEMS[system]
    try:
        reader = csv.DictReader(io.StringIO(content.decode("utf-8")))
    except UnicodeDecodeError as exc:
        raise InvalidEvidence("Loghub file is not UTF-8") from exc
    missing = [c for c in spec["columns"] if c not in (reader.fieldnames or [])]
    if missing:
        raise InvalidEvidence(f"{system}: missing columns {missing}")
    source_file = source_file or f"{system}_2k.log_structured.csv"
    records, stats = [], {"untimed": 0, "labels_dropped": 0}
    for n, row in enumerate(reader, start=2):
        content_text = row["Content"]
        attrs = {k: row[k] for k in ("EventId", "EventTemplate") if row.get(k)}
        ts, level, service = None, None, spec["service"]
        if system == "Apache":
            try:
                ts = _iso(datetime.strptime(row["Time"], "%a %b %d %H:%M:%S %Y"))
            except ValueError as exc:
                raise InvalidEvidence(f"Line {n}: unparseable Apache time {row['Time']!r}") from exc
            level = LEVELS.get(row["Level"].upper(), "INFO")
        elif system == "BGL":
            if row["Label"] != "-":
                stats["labels_dropped"] += 1  # the alert tag itself is never stored
            try:
                ts = datetime.fromtimestamp(int(row["Timestamp"]), tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
            except ValueError as exc:
                raise InvalidEvidence(f"Line {n}: invalid BGL unix timestamp") from exc
            level = LEVELS.get(row["Level"].upper(), "INFO")
            service = row["Component"] or "bgl"
            attrs.update({"node": row.get("Node", ""), "type": row.get("Type", ""), "source_level": row["Level"]})
        elif system == "HDFS":
            try:
                ts = _iso(datetime.strptime(row["Date"] + row["Time"].zfill(6), "%y%m%d%H%M%S"))
            except ValueError as exc:
                raise InvalidEvidence(f"Line {n}: unparseable HDFS date/time") from exc
            level = LEVELS.get(row["Level"].upper(), "INFO")
            service = row["Component"] or "hdfs"
        elif system == "Linux":
            attrs.update({"original_time": f"{row['Month']} {row['Date']} {row['Time']}", "time_note": "source has no year; not placed on a time axis",
                          "host": row.get("Level", ""), "level_inferred": True})
            level = _inferred_level(content_text)
            service = row["Component"] or "linux"
        elif system == "OpenSSH":
            attrs.update({"original_time": f"{row['Date']} {row['Day']} {row['Time']}", "time_note": "source has no year; not placed on a time axis",
                          "host": row.get("Component", ""), "level_inferred": True})
            level = _inferred_level(content_text)
        if ts is None:
            stats["untimed"] += 1
        records.append(make_record(message=content_text, service=service or system.lower(), level=level, timestamp=ts, kind="log", attributes=attrs,
                                   source_file=source_file, source_line=int(row["LineId"]) if row["LineId"].isdigit() else n))
    if not records:
        raise InvalidEvidence(f"{system}: no log lines")
    return records, stats


def import_loghub(root: Path | None = None, systems: list[str] | None = None) -> dict:
    root = root or EXTERNAL_DIR / DATASET
    raw = root / "raw"
    if not raw.exists():
        raise FileNotFoundError(f"Loghub data not found at {raw}. Run scripts/datasets/fetch_loghub.py first.")
    created, skipped, errors = [], [], []
    for system in systems or sorted(SYSTEMS):
        path = raw / system / f"{system}_2k.log_structured.csv"
        iid = f"loghub_{system.lower()}_2k"
        if not path.exists():
            errors.append({"system": system, "error": f"{path.name} not fetched"})
            continue
        if get_incident(iid):
            skipped.append(iid)
            continue
        try:
            records, stats = parse_structured(system, path.read_bytes())
        except InvalidEvidence as exc:
            errors.append({"system": system, "error": str(exc)})
            continue
        provenance = {"dataset": DATASET, "authentic": True, "upstream": UPSTREAM, "commit": COMMIT, "path": f"{system}/{path.name}", "terms": TERMS,
                      "citation": [LOGHUB_CITATION, SYSTEMS[system]["cite"]],
                      "labels": "No incident-level root cause exists for this sample: evaluations are unverified.",
                      "untimed_records": stats["untimed"]}
        if system == "BGL":
            provenance["labels_excluded"] = f"The upstream Label column (alert tags, {stats['labels_dropped']} alert lines) was removed from evidence."
        insert_incident(f"Loghub {system} 2k sample", "public-dataset", records, iid, provenance)
        created.append(iid)
    return {"created": created, "skipped": skipped, "errors": errors}
