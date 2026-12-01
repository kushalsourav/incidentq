#!/usr/bin/env python3
"""Download the Amazon PetShop RCA dataset at a pinned upstream commit.

Source: https://github.com/amazon-science/petshop-root-cause-analysis (data: CC-BY-4.0, code: Apache-2.0)
Citation: Hardt, Orchard, Bloebaum, Kirschbaum, Kasiviswanathan. The PetShop Dataset - Finding Causes of Performance
Issues across Microservices. CLeaR 2024, PMLR 236:957-978.

Files are written unmodified under <dest>/raw/ together with fetch_record.json (commit, URL, size and SHA-256 per
file). Only issue directories (metrics.csv, target.json) and graph.csv are fetched by default; add --include-normal
for the large normal-operation metrics. Network access is required; nothing is fetched at application runtime.
"""
from __future__ import annotations
import argparse
import hashlib
import json
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

REPO = "amazon-science/petshop-root-cause-analysis"
COMMIT = "2e96f937c4c044b8b4aad03217592cd52e66db5d"
TREE_URL = f"https://api.github.com/repos/{REPO}/git/trees/{COMMIT}?recursive=1"
RAW_URL = f"https://raw.githubusercontent.com/{REPO}/{COMMIT}/"
DEFAULT_DEST = Path(__file__).resolve().parents[2] / "datasets" / "external" / "petshop"


def _get(url: str, timeout: int = 30, attempts: int = 4) -> bytes:
    """GET with a short timeout and retries: the host sometimes stalls single connections for a minute."""
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "incidentiq-fetch"}), timeout=timeout) as r:  # noqa: S310 - fixed https URLs
                return r.read()
        except OSError:
            if attempt == attempts - 1:
                raise
            time.sleep(1 + attempt)
    raise RuntimeError("unreachable")


def select(tree: list[dict], include_normal: bool, only: list[str] | None) -> list[dict]:
    out = []
    for e in tree:
        p = e["path"]
        if e["type"] != "blob" or not p.startswith("dataset/"):
            continue
        is_issue = "/issue_" in p and p.endswith(("metrics.csv", "target.json"))
        if only and not any(p.startswith(o.rstrip("/") + "/") for o in only):
            continue
        if is_issue or p.endswith("graph.csv") or (include_normal and "/noissue/" in p):
            out.append(e)
    return sorted(out, key=lambda e: e["path"])


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dest", type=Path, default=DEFAULT_DEST)
    ap.add_argument("--include-normal", action="store_true")
    ap.add_argument("--only", nargs="*", help="limit to paths such as dataset/high_traffic/test/issue_0")
    ap.add_argument("--workers", type=int, default=8, help="parallel downloads (default 8)")
    args = ap.parse_args()
    tree = json.loads(_get(TREE_URL))["tree"]
    files = select(tree, args.include_normal, args.only)
    raw = args.dest / "raw"
    record = {"repository": f"https://github.com/{REPO}", "commit": COMMIT, "fetched_at": datetime.now(timezone.utc).isoformat(),
              "license": "CC-BY-4.0 (data)", "files": []}
    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        payloads = list(pool.map(lambda e: _get(RAW_URL + e["path"]), files))  # results keep the sorted order of `files`
    for e, data in zip(files, payloads):
        if len(data) != e["size"]:
            print(f"size mismatch for {e['path']}: {len(data)} != {e['size']}", file=sys.stderr)
            return 1
        target = raw / e["path"]
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        record["files"].append({"path": e["path"], "size": len(data), "sha256": hashlib.sha256(data).hexdigest(), "git_blob_sha": e["sha"]})
        print(f"{e['path']} {len(data)}")
    (args.dest / "fetch_record.json").write_text(json.dumps(record, indent=2))
    print(f"{len(files)} file(s) written to {raw}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
