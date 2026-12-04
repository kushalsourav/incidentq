# Change spec

## Problem
Both failing development runs stopped at the step limit (one truncated answer, one max_steps) after starting with broad discovery calls such as list_services. The investigator ran out of steps before it could finish its investigation and emit an answer, so it produced no diagnosis on incidents it might otherwise have resolved.

## Change
Increased max_steps from 8 to 12 in investigator.json, keeping max_tool_calls at 12. This gives the investigator more steps to gather evidence, consider competing hypotheses, and still answer within the same tool-call budget. No prompt or tool changes were made.

## Expected effect
The investigator should complete more investigations instead of stopping at the step cap, reducing answer_truncated and max_steps failures on cases that need more than 8 steps. This is an expectation, not a measured result.

## Risks
More steps could lead to longer runs and higher token use, and the investigator might keep searching past the point where it should answer with insufficient_evidence. The total timeout and tool-call cap still bound the run.

## Parent version
v1

## Orchestrator run id
orch_785b8fb5494846
