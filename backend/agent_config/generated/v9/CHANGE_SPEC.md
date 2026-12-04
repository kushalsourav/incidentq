# Change spec

## Problem
Across the two failing development runs, the investigator kept calling search_evidence with new queries (latency, error, warn, broad terms) after the obvious checks returned nothing, burning all its steps and never answering. Both runs stopped at the step limit with no final answer.

## Change
Add one rule to system.md: once the investigator has checked the service summary and searched for errors and warnings in the relevant time window, it should not keep broadening the search with new queries. It should stop and answer with what it has, using insufficient_evidence when no cause is established.

## Expected effect
The investigator will stop searching after the obvious checks instead of exhausting its step limit, so it produces a final answer (diagnosed or insufficient_evidence) rather than being truncated. This is an expectation, not a measured result.

## Risks
The investigator might stop before finding a cause that a further search would have revealed, converting some diagnosable cases into insufficient_evidence.

## Parent version
v1

## Orchestrator run id
orch_785b8fb5494846
