# Copy into Kiro — the first implementation session

Use **Spec → Requirements-First** and open the existing `incident-investigation-vertical-slice` files, or start a new spec using these files as constraints.

> Read `docs/product-vision.md`, `docs/ROADMAP.md`, the current backend/frontend code, `.kiro/steering/`, and `.kiro/specs/incident-investigation-vertical-slice/`.
>
> We are building Kiro IncidentIQ for the Kiroween 2026 Frankenstein category. This scaffold was authored outside Kiro; you are responsible for *substantial, real implementation* starting with the investigator/evaluator vertical slice. First REVIEW and improve the requirements, design, and tasks. Fix gaps, cross-check data contracts, and ask only essential questions. Preserve the 12-module long-term product scope, but work on this slice only.
>
> Then implement tasks in small verified increments. Build an actual evidence-searching AI investigator using configurable model integration, persisted tool-call trace, cited conclusions and explicit insufficient-evidence behavior. Never expose known ground truth to the investigator. Build a separate reproducible evaluator: compare predicted root cause against ground truth for labeled cases, verify evidence IDs, detect repeated calls, and return "unverified" for unlabeled cases. A real, saved evaluation must be visible in the React UI. Use model keys only from backend environment variables; never hardcode credentials or scores.
>
> Update the backend tests, add integration tests and implement the corresponding React screens. Keep source provenance; uploaded logs are untrusted inputs; investigation tools are read-only. Document what you personally implemented through Kiro in `docs/KIRO_BUILD_LOG.md`, with evidence and test results. Do not state that anything passed unless actually run. Do not implement disconnected decorative buttons.
>
> Stop after the first end-to-end slice runs locally and tests pass, show the exact commands and a concrete example of a real new investigation run, and summarize what remains for M2 onward.
