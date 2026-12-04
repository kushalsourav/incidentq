# Tasks: M5 real observability data and integrations

- [x] 1. Migration 006, provenance on incidents, evidence external ids, append_evidence; multi-directory manifests; suite and split fields (R1, R5, R7)
- [x] 2. PetShop importer, component_only matching, evidence_support not_applicable without supporting refs (evaluator 1.1.0), pinned fetch script, committed CC-BY fixtures with NOTICE (R1)
- [x] 3. Loghub importer and pinned fetch script; Label column dropped; untimed formats; data not committed (R2)
- [x] 4. CSV and OTLP/JSON trace and metric import in uploads (R3)
- [x] 5. CloudWatch Logs (boto3 FilterLogEvents) and OpenSearch (_search, search_after, host allowlist) connectors with fixture tests (R4)
- [x] 6. Sources, syncs, freshness, scheduler, notifications, bounded auto-investigation (R5, R6)
- [x] 7. Benchmark suites and splits (R7)
- [x] 8. API and backend tests (R9)
- [x] 9. Next.js Data Sources screen, notifications bell and page, provenance badges, scorecard label source, benchmark suite and split; Vitest and Playwright (R8, R9). Replaced: `/sources` and `/notifications` redirect to Your agent. The provenance chips remain. The backend routes remain.
- [ ] 10. **Pending (needs user credentials):** live verification against a real CloudWatch Logs log group and a real OpenSearch cluster (still unverified). The 68-issue PetShop import was dropped: the final catalog uses 3 PetShop issues, 2 RCAEval cases and 1 LogHub sample.
- [x] 11. Docs and build log
- [x] 12. RCAEval importer (`backend/app/datasets/rcaeval.py`, `scripts/datasets/fetch_rcaeval.py`) and the fixed 10-incident catalog (`backend/app/catalog.py`, `GET /api/catalog`). Added after this plan was written.
