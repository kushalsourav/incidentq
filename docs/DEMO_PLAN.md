# Demo plan (under 3 minutes)

The recording has **not** been made. Rules for the recording: show only real screens and data. Do not show a real-model result unless one was run with a configured model. Any run made with the E2E protocol stub must keep its visible `protocol-stub` label, and the narration must say it is a test double.

| Time | Screen | What to show | Narration (short, factual) |
|---|---|---|---|
| 0:00–0:15 | Incident Explorer | The incident queue with CONTROLLED SAMPLE and PUBLIC DATASET · PETSHOP badges, and the provenance panel | "IncidentIQ investigates infrastructure failures from evidence, and says where every record came from." |
| 0:15–0:40 | Detection & Incident | `sample_checkout`: anomalies with evidence chips, the correlation group with the "does not establish causation" note, the time-series chart | "Deterministic rules find anomalies and correlate them across services. Correlation is labeled as correlation, not cause." |
| 0:40–1:10 | AI Investigation | A run: tool trace, cited evidence chips opening the original rows, the invalid-citation box when present | "The investigator can only use read-only tools. Every citation must be a record it actually retrieved." **If no real model is configured, show an existing stub run and say so.** |
| 1:10–1:35 | Evaluation Lab | The scorecard: verified against the label (controlled or PetShop), failure codes, the cap, then an unlabeled upload showing Unverified | "An independent evaluator scores the saved run. Without ground truth it says unverified, never 'correct'." |
| 1:35–1:55 | Evidence Graph | Observed, correlated, AI-inferred and verified links; click a node to open the stored record | "The graph shows how a diagnosis was reached, and how much of it is observed versus claimed." |
| 1:55–2:25 | Improvement Loop | A proposal from a failing evaluation, its Kiro task, the v1 vs v2 comparison, and the guard blocking a stub benchmark | "Failures become reviewed Kiro tasks. A new version is promoted only if a real benchmark shows no regressions." |
| 2:25–2:45 | Kiro IDE | `.kiro/specs`, the hooks (the label-leak guard blocking an edit), custom agents, the MCP server | "Built with Kiro specs, hooks, scoped steering, custom agents and an MCP server." |
| 2:45–2:55 | Data Sources | PetShop and Loghub provenance, and a live source showing "never synced" instead of "healthy" | "Real datasets and read-only connectors, honest about freshness." |

## Before recording
- [ ] Real-model runs exist (`docs/REAL_MODEL_VERIFICATION.md`). Otherwise use the stub labels and wording above.
- [ ] Free port 3000, or record on another port.
- [ ] Public demo mode, if recording from a hosted instance (`docs/DEPLOYMENT.md`).
