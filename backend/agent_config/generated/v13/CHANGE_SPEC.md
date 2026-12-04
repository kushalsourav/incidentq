# Change spec

## Problem
Across three failing development cases, the investigator mishandles metric evidence: it diagnoses from a single component without confirming others (wrong root cause), concludes insufficient_evidence without calling compare_windows to confirm metric changes, and gets derailed when component_neighbors returns an error (no component graph), leading to a truncated answer. The root issue is that the metric-evidence method does not direct the agent to check multiple candidate components, does not treat component_neighbors as optional, and does not emphasize keeping the final answer within limits.

## Change
In system.md, step 6: direct the agent to call compare_windows on the top 2-3 leading components from rank_metric_changes (not just one) before concluding. Step 7: add that if component_neighbors returns an error (no component graph), continue with metric evidence only — the graph is optional supporting evidence. Step 12: add a reminder to keep the final answer concise so it is not truncated.

## Expected effect
The investigator will confirm metric changes across multiple components before diagnosing (reducing wrong root causes and premature insufficient_evidence conclusions), will not crash or truncate when component_neighbors is unavailable, and will produce complete final answers. This is an expectation, not a measured result.

## Risks
Calling compare_windows on more components uses more tool steps, which could hit step limits on complex cases. Treating component_neighbors as optional means some graph-based evidence may be missed when the graph exists but a call transiently fails. The change is general and does not reference any specific incident, component, or metric.

## Parent version
v4

## Orchestrator run id
orch_f12dd699647b42
