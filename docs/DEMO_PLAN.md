# Demo plan (under 3 minutes)

The recording has **not** been made. Rules for the recording: show only real screens and data, and keep these kinds of data apart on screen and in the narration.

- **Real-model results that exist and may be shown** (model `nvidia/nemotron-3.5-super-vl:free`, investigator v1, saved runs, small sample, development suite only): four investigations of 2026-11-28 (`run_91facba9ace846cc`, `run_20c4dcca202346b1`, `run_075f00f749944826`, `run_b87a7666b55f48df`) with their independent evaluations, and the real-model benchmark of 2026-11-29, v1 `bench_064f7d8aeaf34d69` against v2 `bench_274fe7b9b92d4674` (1 improved, 2 regressed, 1 unchanged; the guard blocked v2 with `regressions:2`; the owner rejected promotion; v1 is active). Say that these are saved runs and that the demo instance calls no model. Say that today's v1 benchmark produced no answer on two cases that v1 answered on 2026-11-28 (model variability or output truncation, not measured), and that n = 4 with one run per version. Do not say v2 is better.
- **Stub runs and test doubles:** any run made with the E2E protocol stub must keep its visible `protocol-stub` label, and the narration must say it is a test double. v2 was written from the stub-derived proposal `prop_4af6fa5772bd4e1b` (deleted `/tmp/iq_m4demo` database); the real-model-derived proposal is `prop_0c7f89ebddb3423b` (from `eval_7cec4e00a85a4092`, pending, not applied). Do not mix them.
- **Not run, do not show or imply:** v3 (authorized, not started), held-out benchmarks, any PetShop benchmark, live CloudWatch or OpenSearch results, a public deployment.

| Time | Screen | What to show | Narration (short, factual) |
|---|---|---|---|
| 0:00–0:15 | Incident Explorer | The incident queue with CONTROLLED SAMPLE and PUBLIC DATASET · PETSHOP badges, and the provenance panel | "IncidentIQ investigates infrastructure failures from evidence, and says where every record came from." |
| 0:15–0:40 | Detection & Incident | `sample_checkout`: anomalies with evidence chips, the correlation group with the "does not establish causation" note, the time-series chart | "Deterministic rules find anomalies and correlate them across services. Correlation is labeled as correlation, not cause." |
| 0:40–1:10 | AI Investigation | A saved real-model run (for example `run_91facba9ace846cc`): tool trace, cited evidence chips opening the original rows, the invalid-citation box when present | "The investigator can only use read-only tools. Every citation must be a record it actually retrieved. This is a saved run of a free model; this page calls no model." If a stub run is shown instead, keep its `protocol-stub` label and say it is a test double. |
| 1:10–1:35 | Evaluation Lab | The scorecard: verified against the label (controlled cases; no real-model run on a PetShop case exists), failure codes, the cap, then an unlabeled upload showing Unverified | "An independent evaluator scores the saved run. Without ground truth it says unverified, never 'correct'." |
| 1:35–1:55 | Evidence Graph | Observed, correlated, AI-inferred and verified links; click a node to open the stored record | "The graph shows how a diagnosis was reached, and how much of it is observed versus claimed." |
| 1:55–2:25 | Improvement Loop | The real-model-derived proposal `prop_0c7f89ebddb3423b` and its Kiro task, then the real-model v1 vs v2 comparison (1 improved, 2 regressed, 1 unchanged) and the guard blocking v2 (`regressions:2`) | "Failures become reviewed Kiro tasks. A new version is promoted only if a real benchmark shows no regressions. Here it was blocked, and the owner rejected the promotion. v2 itself was written from a stub-derived proposal." |
| 2:25–2:45 | Kiro IDE | `.kiro/specs`, the hooks (the label-leak guard blocking an edit), custom agents, the MCP server | "Built with Kiro specs, hooks, scoped steering, custom agents and an MCP server." |
| 2:45–2:55 | Data Sources | PetShop and Loghub provenance, and a live source showing "never synced" instead of "healthy" | "Real datasets and read-only connectors, honest about freshness." |

## Before recording
- [x] Real-model runs exist: four v1 runs (2026-11-28) and the v1/v2 benchmark (2026-11-29), recorded in `docs/KIRO_BUILD_LOG.md` (policy and runbook: `docs/REAL_MODEL_VERIFICATION.md`). Use their saved records, with the wording above. Use the stub labels for any stub run.
- Note (not a checkbox): a v3 benchmark, held-out benchmarks and a PetShop benchmark have **not** run. Show none of them unless they have run before the recording.
- [ ] Free port 3000, or record on another port.
- [ ] Public demo mode, if recording from a hosted instance (`docs/DEPLOYMENT.md`).
