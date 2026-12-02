# Change spec

## Problem
The investigator fails in two ways across development cases. (1) On healthy or insufficient-evidence incidents it answers "diagnosed" even though the evidence does not establish a cause, triggering INSUFFICIENT_EVIDENCE. (2) On complex incidents it burns through all 8 steps with repeated searches and never answers, hitting max_steps. The root cause is weak stopping criteria and unclear handling of the insufficient-evidence outcome.

## Change
Clarify system.md rules 5 and 6: explicitly state that "diagnosed" should only be used when evidence supports a specific cause, that insufficient evidence must be answered as "insufficient_evidence" with null root cause, and that the investigator must stop and answer once it can support a conclusion or determine that the evidence is insufficient, rather than continuing to search.

## Expected effect
The investigator should answer "insufficient_evidence" appropriately on healthy/insufficient cases instead of over-claiming "diagnosed", and should stop early with an answer on complex cases instead of exhausting the step limit.

## Risks
The investigator might stop too early on complex cases with genuinely insufficient evidence, or might under-claim on cases where a diagnosis is possible but requires more searching. The change is behavioral only and does not alter tool limits.

## Parent version
v1

## Orchestrator run id
orch_5fcf5089f5e842
