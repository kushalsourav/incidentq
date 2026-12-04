# Change spec

## Problem
Across the three failing development cases, the investigator used tools that do not match the data available for the incident. On metrics-only incidents it called search_evidence (a log tool) with level/error queries that return nothing, and it never called compare_windows to confirm metric changes. On an incident with no component graph it called component_neighbors, which errored. This wasted steps and led to low scores, insufficient_evidence, and tool_use_correctness failures.

## Change
I edited system.md step 6 (metric-only method) to add a data-type matching rule: on metrics-only incidents do not use search_evidence to hunt for the symptom (the alert row names it); use rank_metric_changes early and then compare_windows to confirm the numbers; only call component_neighbors when the incident has a component graph, and if it reports no graph, do not repeat it.

## Expected effect
Fewer wasted calls on inapplicable tools, more confirmatory compare_windows use on metric-only incidents, and no repeated component_neighbors calls on graph-less incidents, which should improve root-cause accuracy and tool-use correctness.

## Risks
The investigator might under-investigate incidents that do have both logs and metrics if it becomes too cautious about search_evidence; the rule is scoped to metrics-only data so this should be limited.

## Parent version
v4

## Orchestrator run id
orch_e009bfdd03d54d
