# Third-party notices

IncidentIQ's own code is MIT licensed (see `LICENSE`). The following third-party material is used.

## Datasets
- **Amazon PetShop RCA dataset**: https://github.com/amazon-science/petshop-root-cause-analysis (commit `2e96f937c4c044b8b4aad03217592cd52e66db5d`). Data license: **CC-BY-4.0**; code license: Apache-2.0. An unmodified 3-issue subset is committed under `backend/tests/fixtures/petshop/` (see the `NOTICE.md` there), and the four unmodified component graphs under `datasets/public/petshop_graphs/` (see the `NOTICE.md` there). The full dataset is fetched on demand by `scripts/datasets/fetch_petshop.py` and is not committed. Cite: Hardt, Orchard, Blöbaum, Kirschbaum, Kasiviswanathan. *The PetShop Dataset — Finding Causes of Performance Issues across Microservices.* CLeaR 2024, PMLR 236:957-978.
- **Loghub**: https://github.com/logpai/loghub (commit `dd61d0952749ee7963bde24220d1be5ede023033`). "Freely available for research or academic work." **Not committed**; fetched on demand by `scripts/datasets/fetch_loghub.py`. Cite: Zhu, He, He, Liu, Lyu. *Loghub.* ISSRE 2023, plus the per-system papers listed in each upstream README (for example Oliner & Stearley, DSN 2007 for BGL; Xu et al., SOSP 2009 for HDFS).

## Software
Runtime dependencies are listed in `backend/requirements.txt` and `frontend/package.json` under their own licenses (FastAPI, Uvicorn, Pydantic, httpx, boto3/botocore, the MCP Python SDK, Next.js, React, Tailwind CSS, lucide-react, and others).

## RCAEval
- **RCAEval benchmark** (Online Boutique and Sock Shop cases): https://zenodo.org/records/14504481, licensed **CC BY 4.0**. Cite: Pham et al., *RCAEval: A Benchmark for Root Cause Analysis of Microservice Systems with Telemetry Data*, WWW 2025 Companion.
