---
inclusion: fileMatch
fileMatchPattern: "backend/{app/evaluation,app/improvement,scoring_config}/**"
---
# Evaluator and improvement-loop rules

- Metrics are pure and deterministic. Same run, evidence, label and scoring config must give identical metric JSON (`test_deterministic_for_identical_inputs`).
- Never turn missing data into a pass. No answer means no score (`null`); unlabeled means `unverified`, never a correctness verdict.
- Changing a weight, cap or threshold means a new `scoring.vN.json`, not an edit; the hash is stored on each evaluation.
- Critical failures cap the overall score. Do not remove the cap to make a version look better.
- Evaluations, proposal events and version events are append-only. Never update or delete them.
- Proposals and MCP output must not contain label text or expected outcomes (`proposals.contains_label_text`, tests in `test_improvement.py` and `test_mcp_server.py`).
- Comparisons are computed from stored evaluations on request. An improvement exists only when a comparison of two completed benchmarks shows it; a protocol-stub benchmark proves mechanics only.
