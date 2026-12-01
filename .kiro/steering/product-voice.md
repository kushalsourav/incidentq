---
inclusion: always
---
# Product voice and UI rules for IncidentIQ

The product is a case file, not a dashboard. Every screen tells part of one story:
Alert → Investigation → Verdict → Cross-examination → Getting better.

Build priority
- Build each feature end to end (data → API → UI) and make it visible and animated in the UI. Do not write or update tests in this phase; do not stop to fix unrelated test failures.
- Every new screen must feel alive: entrance animations, animated charts, state transitions. Nothing just "appears" as a static block.

Language
- Write like an investigator's report, in plain sentences. Never use dashboard words: no "KPI", "metrics overview", "stat", "widget", "panel", "loadable", "N/A", "queue".
- Lead with what happened to users ("Customers can't check out"), then the technical cause.
- Say each caveat once, where it matters, as a short footnote. Never repeat disclaimers on a screen.
- No env var names, file paths, hashes or raw ids in visible text. Raw ids live only in an "Inspect" drawer or a tooltip with a copy button.
- Show numbers only when they mean something in the story ("6 steps", "proven 91/100", "v3 fixed 2 of 4 cases"), never as standalone counters.

Honesty (non-negotiable)
- Model confidence is always labelled as the model's own estimate.
- Synthetic cases are labelled "Training case"; PetShop cases are labelled "Real AWS data (public PetShop dataset)".
- Replays of saved runs are labelled "Replay of a saved run" and never presented as live.
- Correlation and time order are never presented as causation.

Visual system
- Use only the new design tokens, fonts and motion primitives from Prompt 1. The old navy theme, old fonts (DM Sans, Space Grotesk) and legacy CSS must not appear anywhere.
- Animations use the shared motion primitives and respect prefers-reduced-motion.
