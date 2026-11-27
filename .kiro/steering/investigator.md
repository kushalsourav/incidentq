---
inclusion: fileMatch
fileMatchPattern: "backend/{app/investigator,agent_config}/**"
---
# Runtime investigator rules

- Runtime behavior changes only by adding a new version: `backend/agent_config/investigator.vN.json` plus its `.system.md`. Never edit a version that has runs; saved runs record its hash.
- The investigator must never read benchmark manifests, `ground_truth`, `app/evaluation/**`, `app/cases.py` or `datasets/`. The `guard-label-leak` hook blocks such edits; `tests/test_boundaries.py` checks imports and a label canary.
- Prompts must not contain case ids, incident titles, expected answers or wording copied from labels. Improve general behavior (search for contradictions, cite retrieved ids, say insufficient_evidence), not case-specific hints.
- Tools stay read-only and scoped to the run's incident; the model never supplies an incident id or path.
- Every citation must be an id returned by a tool in the same run. Do not relax citation validation to make a run pass.
- After a prompt change: run a benchmark for the active version and the new version, compare, and promote only through the guard. Record the real comparison in `docs/KIRO_BUILD_LOG.md`.
