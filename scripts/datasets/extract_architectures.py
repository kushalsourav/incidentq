#!/usr/bin/env python3
"""Rebuild scripts/datasets/architectures.json: who calls whom in the three systems RCAEval injects faults into, read from the systems' own source repositories at pinned commits.
  Online Boutique  GoogleCloudPlatform/microservices-demo  every service's *_ADDR settings in release/kubernetes-manifests.yaml
  Sock Shop        microservices-demo/*                    the host names each service's own source and manifest use (each one is checked to occur in the file it is cited from)
  Train Ticket     FudanSELab/train-ticket                 the ts-*-service names each service's Java code calls, and the gateway's routes
An edge A -> B means A calls (or, for the message queue, sends to) B. It is structure, not cause. Run it only to refresh the file; the importer reads the committed JSON.
"""
from __future__ import annotations
import io
import json
import re
import sys
import tarfile
import urllib.request
from pathlib import Path

OUT = Path(__file__).resolve().parent / "architectures.json"
RAW = "https://raw.githubusercontent.com/{repo}/{sha}/{path}"
OB = {"repo": "GoogleCloudPlatform/microservices-demo", "sha": "c7cb6d5bfd6ea3aed768634ebbcb98cb7a523712", "path": "release/kubernetes-manifests.yaml"}
SS_MANIFEST = {"repo": "microservices-demo/microservices-demo", "sha": "9dff06fae4981921caec6a62393a6ebfce4b3e3f", "path": "deploy/kubernetes/complete-demo.yaml"}
SS_REPOS = {"front-end": "52dee656f4423be041619bbb090205f912e00113", "orders": "546a10c92d1ff9998c21f3849f5b95a0f14430a0", "catalogue": "925e08ee17c28b94b87160e1ae5e03da7f61cf84",
            "carts": "f4e80051668c6a83359c41b03a27baefa590adc8", "shipping": "9c0fbfa31895dd029d44d3434de93f64cd71f87b", "queue-master": "7dc33721c765e5af415c9d244d84637ff2d510cd",
            "user": "e1a79e77860734cacc3f64cabff1487e22a442a4"}
# (from, to, repo, file, text that must occur in the file)
SS_FACTS = [
    ("front-end", "catalogue", "front-end", "api/endpoints.js", "http://catalogue"), ("front-end", "carts", "front-end", "api/endpoints.js", "http://carts"),
    ("front-end", "orders", "front-end", "api/endpoints.js", "http://orders"), ("front-end", "user", "front-end", "api/endpoints.js", "http://user"),
    ("front-end", "session-db", "front-end", "config.js", 'host: "session-db"'),
    ("orders", "payment", "orders", "src/main/java/works/weave/socks/orders/config/OrdersConfigurationProperties.java", 'Hostname("payment")'),
    ("orders", "shipping", "orders", "src/main/java/works/weave/socks/orders/config/OrdersConfigurationProperties.java", 'Hostname("shipping")'),
    ("orders", "user", "orders", "src/main/java/works/weave/socks/orders/controllers/OrdersController.java", "item.customer"),
    ("orders", "carts", "orders", "src/main/java/works/weave/socks/orders/controllers/OrdersController.java", "item.items"),
    ("orders", "orders-db", "orders", "src/main/resources/application.properties", "orders-db"),
    ("carts", "carts-db", "carts", "src/main/resources/application.properties", "carts-db"),
    ("catalogue", "catalogue-db", "catalogue", "cmd/cataloguesvc/main.go", "catalogue-db"),
    ("shipping", "rabbitmq", "shipping", "src/main/resources/application.properties", "rabbitmq"),
    ("rabbitmq", "queue-master", "queue-master", "src/main/resources/application.properties", "rabbitmq"),
]
SS_MANIFEST_FACTS = [("user", "user-db", "user-db:27017")]
TT = {"repo": "FudanSELab/train-ticket", "sha": "313886e99befb94be6cd45f085c98e0019f59829"}


def get(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "incidentiq-architectures"}), timeout=120) as r:  # noqa: S310
        return r.read()


def online_boutique() -> dict:
    text = get(RAW.format(**OB)).decode()
    edges = set()
    for doc in text.split("\n---"):
        if "kind: Deployment" not in doc:
            continue
        name = re.search(r"metadata:\n\s+name: (\S+)", doc).group(1)
        for m in re.finditer(r"- name: \w+_ADDR\n\s+value: \"([\w-]+):\d+\"", doc):
            edges.add((name, m.group(1)))
    # the Service named frontend-external is the load balancer in front of the frontend deployment
    if re.search(r"name: frontend-external", text):
        edges.add(("frontend-external", "frontend"))
    return {"system": "Online Boutique", "source": f"https://github.com/{OB['repo']}", "commit": OB["sha"], "files": [OB["path"]], "edges": sorted(edges),
            "aliases": {"redis-cart": "redis"}, "note": "RCAEval names the cart cache 'redis'."}


def sock_shop() -> dict:
    edges, files = set(), {SS_MANIFEST["path"]}
    for src, dst, repo, path, needle in SS_FACTS:
        text = get(RAW.format(repo=f"microservices-demo/{repo}", sha=SS_REPOS[repo], path=path)).decode(errors="replace")
        if needle not in text:
            raise SystemExit(f"{repo}/{path} no longer contains {needle!r}; check the pinned commit")
        edges.add((src, dst))
        files.add(f"{repo}:{path}")
    manifest = get(RAW.format(**{**SS_MANIFEST, "path": SS_MANIFEST["path"]})).decode()
    for src, dst, needle in SS_MANIFEST_FACTS:
        if needle not in manifest:
            raise SystemExit(f"the manifest no longer contains {needle!r}")
        edges.add((src, dst))
    return {"system": "Sock Shop", "source": "https://github.com/microservices-demo", "commit": SS_MANIFEST["sha"], "files": sorted(files), "edges": sorted(edges), "aliases": {},
            "note": "The message queue edges follow the message: shipping sends to rabbitmq, which delivers to queue-master."}


def train_ticket() -> dict:
    tar = tarfile.open(fileobj=io.BytesIO(get(f"https://codeload.github.com/{TT['repo']}/tar.gz/{TT['sha']}")), mode="r:gz")
    services, sources = set(), {}
    for m in tar.getmembers():
        parts = m.name.split("/")
        if len(parts) > 2 and parts[1].startswith("ts-") and parts[1] not in ("ts-common",):
            services.add(parts[1])
            if m.isfile() and "/src/main/" in m.name and m.name.endswith((".java", ".yml")):
                sources.setdefault(parts[1], []).append(tar.extractfile(m).read().decode(errors="ignore"))
    pattern = re.compile(r"[\"'/](ts-[a-z0-9]+(?:-[a-z0-9]+)*-service)\b|lb://\$\{\w+:(ts-[a-z0-9]+(?:-[a-z0-9]+)*-service)\}")
    edges = set()
    for svc, texts in sources.items():
        for t in texts:
            for a, b in pattern.findall(t):
                target = a or b
                if target != svc and target in services:
                    edges.add((svc, target))
    if "ts-ui-dashboard" in services and "ts-gateway-service" in services:
        edges.add(("ts-ui-dashboard", "ts-gateway-service"))  # nginx.conf proxies to the gateway
    return {"system": "Train Ticket", "source": f"https://github.com/{TT['repo']}", "commit": TT["sha"], "files": ["ts-*-service/src/main/java/**", "ts-gateway-service/src/main/resources/application.yml"],
            "edges": sorted(edges), "aliases": {}, "note": "Edges are the ts-*-service names each service's Java code and the gateway routes refer to."}


def main() -> int:
    data = {a["system"]: a for a in (online_boutique(), sock_shop(), train_ticket())}
    OUT.write_text(json.dumps(data, indent=1, sort_keys=True) + "\n")
    for name, a in data.items():
        print(f"{name}: {len(a['edges'])} edges")
    return 0


if __name__ == "__main__":
    sys.exit(main())
