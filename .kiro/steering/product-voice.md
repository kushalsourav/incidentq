---
inclusion: always
---
# Product voice and UI rules for IncidentIQ

The product is a case file, not a dashboard. Every screen tells part of one story:
Alert → Investigation → Verdict (with its cross-examination) → Getting better.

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
- Synthetic cases are labelled "Training case"; PetShop cases are labelled "Real AWS data (public PetShop dataset)". RCAEval and LogHub cases carry their own provenance chip with the citation and licence.
- Replays of saved runs are labelled "Replay of a saved run" and never presented as live.
- Correlation and time order are never presented as causation.

Visual system: Material Design 3
- All colour comes from Material 3 colour roles (primary, on-primary, primary-container, on-primary-container, secondary..., tertiary..., error..., surface, surface-dim, surface-bright, surface-container-lowest/low/(default)/high/highest, on-surface, on-surface-variant, outline, outline-variant, inverse-surface, inverse-on-surface) generated from one seed colour (#006A6A) with @material/material-color-utilities, for a light and a dark scheme. Status colours (success, warning, info) are custom colours harmonised to the seed, each with color / on-color / container / on-container roles. No raw hex in components.
- Typography uses only the Material 3 type scale (display, headline, title, body, label; L/M/S) in Roboto Flex; Roboto Mono only for log lines, timestamps and ids.
- Shape uses only the Material 3 shape scale: none 0, extra-small 4, small 8, medium 12, large 16, extra-large 28, full. Cards medium (12), chips small (8), text fields extra-small (4, top corners for filled), dialogs and sheets extra-large (28), buttons and FABs full.
- Elevation uses Material levels 0 to 5. In the dark theme, express elevation with surface-container tones, not shadows.
- Interaction uses state layers (hover 8%, focus 10%, pressed 10%, dragged 16% of the content colour) and visible focus rings.
- Layout uses an 8dp grid (4dp for fine adjustments) and Material window size classes: compact < 600, medium 600 to 839, expanded 840 to 1199, large 1200 to 1599, extra-large >= 1600. Page margins 16 (compact) / 24 (medium and up); spacing between panes 24; max content width 1440.
- Motion uses Material easing and duration tokens: emphasized cubic-bezier(0.2, 0, 0, 1), emphasized decelerate cubic-bezier(0.05, 0.7, 0.1, 1), emphasized accelerate cubic-bezier(0.3, 0, 0.8, 0.15), standard cubic-bezier(0.2, 0, 0, 1); short 50 to 200 ms, medium 250 to 400 ms, long 450 to 600 ms. Respect prefers-reduced-motion.
- Icons: Material Symbols Rounded only.
