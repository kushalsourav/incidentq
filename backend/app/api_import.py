"""Guided import of the person's own logs or metrics: a preview of the parsed rows, a column mapper, then the case. Local development only."""
from __future__ import annotations

import json

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from .cases import auto_detect
from .importers.csv_import import ALIASES, CSVError, detect_columns, parse_csv
from .ingestion import MAX_BYTES, InvalidEvidence, insert_incident, parse_evidence, redact
from .store import get_incident

router = APIRouter()
FIELDS = tuple(ALIASES)
PREVIEW_ROWS = 50


def _mapping(raw: str | None) -> dict[str, str]:
    if not raw:
        return {}
    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(422, "The column choices could not be read.") from exc
    if not isinstance(data, dict) or not all(isinstance(k, str) and isinstance(v, str) for k, v in data.items()):
        raise HTTPException(422, "The column choices could not be read.")
    return {k: v.strip()[:100] for k, v in data.items() if k in FIELDS and v.strip()}


def _json_objects(decoded: str, name: str) -> list[dict] | None:
    """Objects of a .json or .jsonl file, or None when the file is not plain JSON objects (OTLP, bad JSON): then the normal parser reports it."""
    try:
        if name.lower().endswith(".jsonl"):
            items = [json.loads(line) for line in decoded.splitlines() if line.strip()]
        else:
            root = json.loads(decoded)
            items = root if isinstance(root, list) else [root]
    except (json.JSONDecodeError, RecursionError):
        return None
    return items if items and all(isinstance(i, dict) for i in items) else None


CANON = {"timestamp": ("timestamp",), "service": ("service", "source"), "level": ("level", "severity"), "message": ("message",), "metric": ("metric",), "value": ("value",), "unit": ("unit",)}


def _decode(content: bytes) -> str:
    if len(content) > MAX_BYTES:
        raise InvalidEvidence("The file is larger than 2 MiB.")
    try:
        return content.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise InvalidEvidence("Only UTF-8 text files can be read.") from exc


def _shape(content: bytes, filename: str) -> dict:
    """What the file looks like: its format, its columns or keys, and the field each one was recognised as. Never raises."""
    low = (filename or "").lower()
    try:
        decoded = _decode(content)
    except InvalidEvidence:
        return {"format": "text", "columns": [], "detected": {}}
    if low.endswith(".csv"):
        import csv
        import io
        try:
            header = next(csv.reader(io.StringIO(decoded)))
        except (StopIteration, csv.Error):
            return {"format": "csv", "columns": [], "detected": {}}
        return {"format": "csv", "columns": [h.strip() for h in header if h.strip()], "detected": detect_columns(header)}
    if low.endswith((".json", ".jsonl")):
        objs = _json_objects(decoded, low)
        if objs is not None:
            keys: list[str] = []
            for o in objs[:200]:
                keys += [k for k in o if k not in keys]
            return {"format": "json", "columns": keys[:60], "detected": {f: next(k for k in names if k in keys) for f, names in CANON.items() if any(k in keys for k in names)}}
        return {"format": "other", "columns": [], "detected": {}}
    return {"format": "text", "columns": [], "detected": {}}


def _read(content: bytes, filename: str, mapping: dict[str, str]) -> list[dict]:
    """Evidence records. Raises InvalidEvidence with a plain message."""
    name = (filename or "").rsplit("/", 1)[-1].rsplit("\\", 1)[-1]
    low = name.lower()
    decoded = _decode(content)
    if low.endswith(".csv"):
        try:
            return parse_csv(decoded, name, mapping)
        except CSVError as exc:
            raise InvalidEvidence(str(exc)) from exc
    if mapping and low.endswith((".json", ".jsonl")):
        objs = _json_objects(decoded, low)
        if objs is not None:
            keys = {k for o in objs for k in o}
            missing = [c for c in mapping.values() if c not in keys]
            if missing:
                raise InvalidEvidence(f"The field “{missing[0]}” is not in the file.")
            objs = [{**o, **{f: o[c] for f, c in mapping.items() if c in o}} for o in objs]
            payload = "\n".join(json.dumps(o, ensure_ascii=False) for o in objs).encode("utf-8")
            records = parse_evidence(payload, name if low.endswith(".jsonl") else name + "l")
            for r in records:
                r["source_file"] = name
            return records
    return parse_evidence(content, name)


@router.post("/api/import/preview")
async def preview(file: UploadFile = File(...), mapping: str | None = Form(None)):
    """Parses the file (nothing is stored) and returns the first rows, or the first problem in plain words, plus the columns for the mapper."""
    try:
        content = await file.read(MAX_BYTES + 1)
        shape = _shape(content, file.filename or "")
        try:
            records, error = _read(content, file.filename or "", _mapping(mapping)), None
        except InvalidEvidence as exc:
            records, error = [], str(exc)
        rows = [{"line": r["source_line"], "at": r["ts_utc"], "service": r["service"], "level": r["level"], "kind": r["kind"], "text": r["message"][:200]} for r in records[:PREVIEW_ROWS]]
        timed = sorted(r["ts_utc"] for r in records if r["ts_utc"])
        detected = shape["detected"]
        return {"ok": error is None, "error": error, **shape, "fields": list(FIELDS), "total": len(records), "rows": rows, "services": sorted({r["service"] for r in records})[:40],
                "untimed": sum(1 for r in records if not r["ts_utc"]), "from": timed[0] if timed else None, "to": timed[-1] if timed else None,
                "needs_mapping": shape["format"] in ("csv", "json") and not ("message" in detected or ("metric" in detected and "value" in detected))}
    finally:
        await file.close()


@router.post("/api/import/commit", status_code=201)
async def commit(file: UploadFile = File(...), title: str = Form("Imported incident"), mapping: str | None = Form(None)):
    if not title.strip() or len(title) > 200:
        raise HTTPException(422, "Give the case a name of 1 to 200 characters.")
    try:
        content = await file.read(MAX_BYTES + 1)
        try:
            records = _read(content, file.filename or "", _mapping(mapping))
        except InvalidEvidence as exc:
            raise HTTPException(422, str(exc)) from exc
        created = insert_incident(redact(title.strip()), "user-upload", records)
        auto_detect(created["id"])
        return get_incident(created["id"])
    finally:
        await file.close()
