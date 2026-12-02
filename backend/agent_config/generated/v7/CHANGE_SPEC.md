# Change spec

## Problem
Across development cases, the investigator fails in two ways. (1) On log-evidence cases with no mechanism-stating record, it answers "diagnosed" instead of "insufficient_evidence" — it searches services, finds no record stating the cause, yet still concludes diagnosed. (2) On metric-only cases, it names the wrong root cause component — it calls rank_metric_changes and compare_windows but does not verify that the chosen component's change starts earliest, is largest, and is connected to the symptom component before concluding.

## Change
I am tightening system.md with two concrete decision rules. First, before answering "diagnosed", the investigator must confirm it holds at least one evidence id whose content states the failure mechanism (log evidence) or shows the earliest, largest metric change on a component connected to the symptom (metric-only evidence); if it cannot confirm this, it must answer "insufficient_evidence". Second, for metric root cause, it must explicitly name each candidate component checked, its onset time, and whether it is connected to the symptom, and reject weaker candidates with their evidence ids, before naming a root cause. No tool changes or limit changes are made.

## Expected effect
The investigator will stop diagnosing without a supporting mechanism record, reducing INSUFFICIENT_EVIDENCE failures. It will also compare root-cause candidates more rigorously (onset order, size of change, graph connectivity), reducing WRONG_ROOT_CAUSE failures. This is an expectation, not a measured result.

## Risks
The stricter preconditions could cause the investigator to answer "insufficient_evidence" on cases where a correct diagnosis is possible, lowering scores on cases it currently gets partially right. The candidate-comparison step uses more tool calls, which could hit step limits on complex incidents.

## Parent version
v4

## Orchestrator run id
orch_bf9ae60b2a084c
