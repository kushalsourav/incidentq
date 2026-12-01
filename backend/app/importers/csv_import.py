"""CSV evidence import. A header row is required.

Log rows: `timestamp`, `service`, `level`, `message` (aliases: time/@timestamp, source/host, severity, msg/content).
Metric rows: `metric`, `value`, optional `unit` (plus timestamp and service). Other columns become attributes.
"""
from __future__ import annotations
import csv
import io
import math

ALIASES = {
    "timestamp": ("timestamp", "time", "@timestamp", "ts", "datetime"),
    "service": ("service", "source", "component", "host", "app"),
    "level": ("level", "severity", "loglevel"),
    "message": ("message", "msg", "content", "log"),
    "metric": ("metric", "metric_name", "name"),
    "value": ("value", "metric_value"),
    "unit": ("unit",),
}
MAX_ROWS = 10_000


class CSVError(ValueError):
    pass


def detect_columns(header: list[str]) -> dict[str, str]:
    """Which header column each field was found in by name (first alias that is present)."""
    lower = [h.strip().lower() for h in header]
    found: dict[str, str] = {}
    for field, names in ALIASES.items():
        for name in names:
            if name in lower:
                found[field] = header[lower.index(name)].strip()
                break
    return found
def parse_csv(text: str, source_file: str, mapping: dict[str, str] | None = None) -> list[dict]:
    """`mapping` (field -> header name) overrides name detection for the fields it lists."""
    from ..ingestion import make_record
    reader = csv.reader(io.StringIO(text))
    try:
        header = next(reader)
    except StopIteration as exc:
        raise CSVError("CSV file is empty") from exc
    lower = [h.strip().lower() for h in header]
    cols: dict[str, int] = {}
    for field, names in ALIASES.items():
        for name in names:
            if name in lower:
                cols[field] = lower.index(name)
                break
    for field, column in (mapping or {}).items():
        if field not in ALIASES or not column:
            continue
        if column.strip().lower() not in lower:
            raise CSVError(f"The column “{column}” chosen for {field} is not in the file")
        cols[field] = lower.index(column.strip().lower())
    is_metric = "metric" in cols and "value" in cols
    if not is_metric and "message" not in cols:
        raise CSVError("CSV header needs a message column (message/msg/content) or metric and value columns")
    used = set(cols.values())
    records = []
    for n, row in enumerate(reader, start=2):
        if not any(c.strip() for c in row):
            continue
        if len(row) != len(header):
            raise CSVError(f"Line {n}: expected {len(header)} columns, found {len(row)}")
        get = lambda f: row[cols[f]].strip() if f in cols else ""  # noqa: E731
        extra = {header[i].strip()[:60]: row[i] for i in range(len(row)) if i not in used and row[i] != ""}
        stamp = get("timestamp") or None
        if is_metric:
            name = get("metric")
            try:
                value = float(get("value"))
            except ValueError as exc:
                raise CSVError(f"Line {n}: metric value must be numeric") from exc
            if not name or not math.isfinite(value):
                raise CSVError(f"Line {n}: metric needs a name and a finite value")
            unit = get("unit")[:20]
            records.append(make_record(message=f"{name}={value:g}{unit}", service=get("service") or "unknown", timestamp=stamp, kind="metric",
                                       attributes={**extra, "metric": name[:100], "value": value, "unit": unit}, source_file=source_file, source_line=n))
        else:
            message = get("message")
            if not message:
                raise CSVError(f"Line {n}: empty message")
            level = get("level") or ("ERROR" if "error" in message.lower() else "WARN" if "warn" in message.lower() else "INFO")
            records.append(make_record(message=message, service=get("service") or "unknown", level=level, timestamp=stamp, attributes=extra,
                                       source_file=source_file, source_line=n))
        if records[-1]["ts_utc"] is None and stamp:
            raise CSVError(f"Line {n}: invalid timestamp {stamp!r}")
        if len(records) > MAX_ROWS:
            raise CSVError(f"Too many rows (maximum {MAX_ROWS})")
    if not records:
        raise CSVError("CSV file contains no rows")
    return records
