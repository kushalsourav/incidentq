#!/usr/bin/env python3
"""Download RCAEval (Zenodo record 14504481, CC BY 4.0) and extract only the cases listed in rcaeval_cases.json into datasets/external/rcaeval/raw/cases/ (git-ignored).
The two zip files are large (RE1 390 MB, RE3 534 MB). Each is checked against the size and MD5 that the Zenodo record lists, and a download that does not match is refused.
Files that would reveal the answer to the investigator are never extracted (root_cause.txt, the metric plots, the traces).
When the cases are extracted, the two zip files are deleted (about 900 MB); only the files of the listed cases stay. Pass --keep-zips to keep them.
A run where every case is already extracted downloads nothing.
Source: Pham et al., RCAEval, WWW 2025 Companion. https://github.com/phamquiluan/RCAEval
"""
from __future__ import annotations
import argparse
import hashlib
import json
import sys
import urllib.request
import zipfile
from pathlib import Path
HERE = Path(__file__).resolve().parent
DEST = HERE.parents[1] / "datasets" / "external" / "rcaeval"
URL = "https://zenodo.org/api/records/14504481/files/{name}/content"
KEEP = {"data.csv", "inject_time.txt", "simple_metrics.csv", "logs.csv"}
def md5(path: Path) -> str:
    h = hashlib.md5()  # noqa: S324 - the record publishes MD5; this is an integrity check, not security
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()
def download(name: str, want: dict, raw: Path) -> Path:
    target = raw / name
    if target.exists() and target.stat().st_size == want["size"] and md5(target) == want["md5"]:
        return target
    req = urllib.request.Request(URL.format(name=name), headers={"User-Agent": "incidentiq-fetch"})
    with urllib.request.urlopen(req, timeout=120) as r, target.open("wb") as out:  # noqa: S310
        while chunk := r.read(1 << 20):
            out.write(chunk)
    if target.stat().st_size != want["size"] or md5(target) != want["md5"]:
        target.unlink(missing_ok=True)
        raise SystemExit(f"{name}: size or MD5 differs from the Zenodo record; the download was removed")
    return target
def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dest", type=Path, default=DEST)
    ap.add_argument("--keep-zips", action="store_true", help="keep RE1.zip and RE3.zip after extracting the cases")
    args = ap.parse_args()
    spec = json.loads((HERE / "rcaeval_cases.json").read_text())
    raw = args.dest / "raw"
    raw.mkdir(parents=True, exist_ok=True)
    zips: dict[str, zipfile.ZipFile] = {}
    for case in spec["cases"]:
        name = case["zip"]
        out = raw / "cases" / case["id"]
        if (out / "inject_time.txt").exists() and any((out / f).exists() for f in KEEP - {"inject_time.txt"}):
            print(f"{case['id']}: already extracted")
            continue
        if name not in zips:
            zips[name] = zipfile.ZipFile(download(name, spec["files"][name], raw))
        z = zips[name]
        out.mkdir(parents=True, exist_ok=True)
        got = 0
        for member in z.namelist():
            if member.startswith(case["path"] + "/") and member.rsplit("/", 1)[-1] in KEEP:
                (out / member.rsplit("/", 1)[-1]).write_bytes(z.read(member))
                got += 1
        print(f"{case['id']}: {got} files")
    for z in zips.values():
        z.close()
    if not args.keep_zips:
        for name in spec["files"]:
            if (raw / name).exists():
                (raw / name).unlink()
                print(f"{name}: deleted (the cases are extracted)")
    (args.dest / "fetch_record.json").write_text(json.dumps({"record": spec["record"], "doi": spec["doi"], "files": spec["files"], "cases": [c["id"] for c in spec["cases"]]}, indent=2))
    return 0
if __name__ == "__main__":
    sys.exit(main())
