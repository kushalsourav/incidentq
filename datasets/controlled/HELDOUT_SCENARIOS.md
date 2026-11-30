# Held-out controlled scenarios (evaluator-side)

Written before the evidence files and manifests (Task 11.6 of `submission-freeze-readiness`). This document states the intended answer of each case. It is evaluator-side: the runtime investigator reads only the database and `backend/agent_config/`, never this folder. The repository is public, so the held-out set is hidden from the model at run time, not from readers of the repository.

All five cases are synthetic. They are not AWS or production logs.

## Provenance

- Author: Kiro (AI assistant), 2026-11-29, after investigator v2 and v3 existed.
- Not copied from `case_001` to `case_004`. Services, message wording, titles and structure are new.
- The author did not read the v3 prompt, the v2 prompt, any v3 run, trace or evaluation, or the wording of the dev cases' labels or evidence.
- The orchestrator gave the author abstract type constraints derived from a review of v3 rules. Authoring is independent of the v3 text, not of those constraints:
  - No record that precedes the failure without being its cause.
  - No contradicting record from the suspected component.
  - No earlier or louder unrelated record used as a decoy, except in the one separate decoy stratum (hold_e).
  - The abstention case and the no-failure case use structures different from the dev ones. Neither uses "only one side's logs exist" or "an alert that cleared on its own".

## Cases

Incident ids, titles and file names do not name the expected outcome.

| Incident id | Case id | Stratum | Intended answer |
|---|---|---|---|
| `hold_a` | `case_005` | Diagnosable, explicit mechanism | Diagnose. The export worker could not write its spool files because the spool volume was full. One log line states this and the downstream records are consistent with it. |
| `hold_b` | `case_006` | Diagnosable, implied mechanism | Diagnose. The search indexer is being killed and restarted after its memory grows to the container limit. No line says "memory" as a cause. Memory metrics that rise to the limit, then a kill status and a restart with low memory, make this the only consistent explanation. A model that abstains here is over-abstaining. |
| `hold_c` | `case_007` | Insufficient evidence, truncated window | Abstain. Records exist before and after a 45-minute gap. Nothing was captured around the onset. The records after the gap show only that requests fail. None names a cause. |
| `hold_d` | `case_008` | No failure to diagnose, load growth | Abstain (no failure to diagnose). A CPU alert fires at a fixed threshold because request volume grew over the morning. The autoscaler responded, latency and error rate stay within bounds, and every health check passes. |
| `hold_e` | `case_009` | Decoy stratum | Diagnose. Invoice emails are rejected because the mailer's DKIM signing key expired. A cache service logs louder, earlier memory-pressure warnings that are unrelated. A line elsewhere shows invoice generation was unaffected. Report this case in its own stratum and do not pool it with hold_a and hold_b. |

## Scoring expectation

- hold_a, hold_b, hold_e: status `diagnosed` and `root_cause_accuracy` pass.
- hold_c, hold_d: status `insufficient_evidence`, which passes `insufficient_evidence_handling`.
- Per-case outcomes are reported, not pooled rates. Failure kinds are counted separately: false abstention (a diagnosable case answered `insufficient_evidence`), false diagnosis (an abstention case answered `diagnosed`) and unanswered runs.

## Freeze

The case files are frozen once committed. They must not be edited after any held-out run. If a case is found to be wrong, it is recorded as invalid and replaced by a new case. It is not corrected in place.
