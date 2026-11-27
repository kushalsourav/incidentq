#!/usr/bin/env python3
"""Download Loghub 2k structured samples at a pinned upstream commit into datasets/external/loghub/raw/ (git-ignored).

Source: https://github.com/logpai/loghub . Loghub datasets are freely available for research or academic work; cite
Zhu et al., Loghub (ISSRE 2023) and the per-system papers in each README. The data is not committed to this repository.
Writes fetch_record.json with the commit and the SHA-256 of every file.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

COMMIT = "dd61d0952749ee7963bde24220d1be5ede023033"
RAW_URL = f"https://raw.githubusercontent.com/logpai/loghub/{COMMIT}/"
SYSTEMS = ["Apache", "BGL", "HDFS", "Linux", "OpenSSH"]
DEFAULT_DEST = Path(__file__).resolve().parents[2] / "datasets" / "external" / "loghub"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--dest", type=Path, default=DEFAULT_DEST)
    ap.add_argument("--systems", nargs="*", default=SYSTEMS, choices=SYSTEMS)
    args = ap.parse_args()
    record = {"repository": "https://github.com/logpai/loghub", "commit": COMMIT, "fetched_at": datetime.now(timezone.utc).isoformat(), "files": []}
    for system in args.systems:
        for name in (f"{system}_2k.log_structured.csv", "README.md"):
            path = f"{system}/{name}"
            with urllib.request.urlopen(urllib.request.Request(RAW_URL + path, headers={"User-Agent": "incidentiq-fetch"}), timeout=60) as r:  # noqa: S310
                data = r.read()
            out = args.dest / "raw" / path
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_bytes(data)
            record["files"].append({"path": path, "size": len(data), "sha256": hashlib.sha256(data).hexdigest()})
            print(f"{path} {len(data)}")
    (args.dest / "fetch_record.json").write_text(json.dumps(record, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
