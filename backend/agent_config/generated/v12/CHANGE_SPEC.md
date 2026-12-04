# Change spec

## Problem
Across the three failing development cases, the investigator made tool calls that do not match the data available in the incident. In metrics-only incidents it searched for ERROR/WARN log records that cannot exist, wasting steps and missing the metric root cause. In an incident with no component graph it called component_neighbors, which errored and counted as incorrect tool use. The version does not gate tool choice by the incident's data type or graph presence.

## Change
Add an early instruction to system.md: before choosing tools, determine the incident's data type (metrics only, logs only, or both) and whether it has a component graph, using list_services and service_summary. Only call log-level searches when log evidence exists; only call component_neighbors when a graph exists. If a tool reports that logs or a graph are absent, do not repeat that kind of call.

## Expected effect
The investigator will spend its limited steps on evidence that can exist for the incident, reducing wasted calls and incorrect tool use, and improving root-cause accuracy on metrics-only and no-graph incidents. This is an expectation, not a measured result.

## Risks
If the data-type check is inconclusive, the investigator might under-call and miss relevant evidence. Adding an instruction does not change tool availability, so it cannot break valid calls, but it could make the agent overly cautious on mixed-data incidents.

## Parent version
v4

## Orchestrator run id
orch_f12dd699647b42
