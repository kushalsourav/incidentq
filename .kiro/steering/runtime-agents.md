---
inclusion: fileMatch
fileMatchPattern: "backend/app/orchestrator/**,backend/app/agents/**,backend/app/live/**,backend/agent_config/**,backend/app/investigator/tool_specs*"
---
# Runtime agents and the orchestrator

- Runtime architecture: LangGraph is the orchestrator. Reasoning steps are tool-using agents, never single LLM calls. The detector, referee, validator, benchmark, gate and activation are deterministic code nodes.
- Kiro is a development tool only. No runtime component, label, log line or UI text calls a runtime part "Kiro". The UI may say "built with Kiro" as provenance.
- The improver agent may write ONLY inside `backend/agent_config/generated/<version>/` (`investigator.json`, `system.md`, `tools/*.json`, `CHANGE_SPEC.md`) through its write tool, which enforces that path. It never edits existing versions, the evaluator, the scoring config, detection rules, labels, or any Python.
- The improver agent never sees label text, known root causes, held-out case ids or per-case held-out results. It sees failure codes, metric results, trace steps and evidence of DEV cases, plus aggregate held-out pass counts.
- Generated tools are declarative JSON specs over registered read-only primitives. Nothing generated is executed as code.
- Promotion requires no dev regression, no held-out regression and explicit human approval. Agents can never activate a version.
- Check `/api/model/capacity` before benchmarks and agent runs. Stop with a clear status when the budget is too low.
- Build features end to end and visible in the UI. Tests come in the verification phase.
