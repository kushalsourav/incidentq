# Tasks: M4 Kiro integration and improvement loop

- [x] 1. Migration 004; versions registry, active version, history; investigations use the active version (R1)
- [x] 2. Proposal generator, lifecycle, Kiro task export (R2)
- [x] 3. Benchmark runner, per-case records, comparison, regressions list (R3, R5)
  - [x] 3.1 Migration 005: one running benchmark at a time; stale running benchmarks fail on restart (found by E2E, see build log)
- [x] 4. Promotion guard, forced activation, rollback (R4)
- [x] 5. API and backend tests, including label-text absence (R2 to R5, R9)
- [x] 6. MCP server and stdio protocol tests (R6)
  - [ ] 6.1 Register it in `.kiro/settings/mcp.json`. **Blocked:** the workspace permission rule denies agent writes to `.kiro/settings/`. The ready config is `backend/mcp_server/kiro-mcp.json`; the user copies it (one command in the README).
- [x] 7. Hooks, hook scripts and their tests; scoped steering; custom agents (R7)
  - [ ] 7.1 Observe the hooks firing inside Kiro. Kiro activates new hooks at the next session start, so this session could only test the scripts they run.
- [x] 8. Next.js Improvement screen and Evaluation Lab action; Vitest and Playwright (R8)
- [x] 9. Kiro-authored investigator v2 from a real proposal; benchmark comparison with the stub (mechanics only) (R9)
  - [ ] 9.1 **Pending (needs a model key):** benchmark v1 and v2 with a real model, compare, and promote or reject v2 through the guard.
- [x] 10. Docs, roadmap alignment, build log
