# Third-party data: PetShop RCA dataset (test fixture subset)

The files under `raw/dataset/` are an **unmodified** subset (3 of 68 issues) of the PetShop dataset, fetched with
`scripts/datasets/fetch_petshop.py` at commit `2e96f937c4c044b8b4aad03217592cd52e66db5d` of
https://github.com/amazon-science/petshop-root-cause-analysis. SHA-256 checksums are in `fetch_record.json`.

- License: Creative Commons Attribution 4.0 International (CC-BY-4.0), https://creativecommons.org/licenses/by/4.0/ .
  No changes were made to the files.
- Citation: Hardt, M., Orchard, W.R., Blöbaum, P., Kirschbaum, E. & Kasiviswanathan, S. (2024). The PetShop Dataset —
  Finding Causes of Performance Issues across Microservices. Proceedings of the Third Conference on Causal Learning and
  Reasoning, PMLR 236:957-978. https://proceedings.mlr.press/v236/hardt24a.html

IncidentIQ uses these files only to test its importer and evaluator. The full dataset is fetched on demand into the
git-ignored `datasets/external/petshop/`.
