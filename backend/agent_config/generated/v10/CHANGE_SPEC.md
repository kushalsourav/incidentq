# Change spec

## Problem
The investigator keeps searching for evidence with repeated, similar queries instead of forming a hypothesis and stopping once it has enough evidence to support or reject it. Across the two failing development cases, this caused the investigator to exhaust max_steps without producing any answer, and in the other case to produce an empty or truncated final answer. The shared pattern is a failure to converge: the investigator does not stop searching when it has sufficient evidence, and does not answer with insufficient_evidence when searches stop yielding new information.

## Change
Rewrote rule 6 in system.md to explicitly instruct the investigator to stop investigating as soon as it has enough evidence to support or reject its leading hypothesis, to answer immediately without further tool calls, and to answer with insufficient_evidence when repeated searches no longer add new relevant evidence rather than continuing to search.

## Expected effect
The investigator will produce a final answer within the step and output limits instead of exhausting steps or failing to answer, because it will stop searching once it has enough evidence (or determine that more searching will not help).

## Risks
The investigator might stop too early before gathering enough evidence to reach a correct diagnosis, or it might conclude insufficient_evidence prematurely when a different search strategy could have found the cause.

## Parent version
v1

## Orchestrator run id
orch_3ee07ce04c404f
