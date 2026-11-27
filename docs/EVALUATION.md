# IncidentIQ evaluation (M1)

Evaluator version `1.0.0`, scoring config `backend/scoring_config/scoring.v1.json`. Everything here is deterministic. No model is called during evaluation.

## What an evaluation reads
1. The saved run and its steps. Before scoring, the evaluator recomputes the run's content hash and refuses to evaluate if it differs from the stored one (`run_integrity`).
2. The evidence ids of the incident.
3. The private label for the incident, if one exists (`datasets/**/*_manifest.json`, read only by `app/evaluation/labels.py`). User uploads never have labels.

## Verification status
- `verified`: a controlled-synthetic label exists. This is not independently validated production ground truth.
- `unverified`: no label. Root-cause accuracy is never computed, no correctness verdict is shown.
- `partially_verified`: reserved, not produced in M1.

## Metrics
| Metric | Result |
|---|---|
| `root_cause_accuracy` | Labeled with expected outcome `root_cause`: pass/fail by the matching policy. Unlabeled: `unverified`. Run without answer, or label expecting no root cause: `not_applicable`. |
| `citation_integrity` | Share of cited ids that exist in the incident and were returned by a tool call in the same run. Recomputed from steps, not copied from the run's own flags. |
| `evidence_support` | Labeled, diagnosed runs: share of labeled `supporting` evidence cited for the root cause (pass at 50% or more, config `evidence_support_min_recall`) and no `contradicting` evidence cited as support. |
| `unsupported_claim_rate` | Share of claims (root cause, claims, supported hypotheses) with at least one valid citation. All must be supported to pass. |
| `loop_detection` | Repeated tool calls with identical tool name and canonical arguments. Lists step ordinals. |
| `tool_use_correctness` | Calls to tools outside the allowlist, or calls that errored. |
| `insufficient_evidence_handling` | Label expects `insufficient_evidence` or `healthy`: pass only if the run reported `insufficient_evidence`. |
| `execution_cost` | Reported only (duration, step count, tool-call count, tokens when known). Not scored. |
| `investigation_coverage`, `hypothesis_quality` | Always `not_applicable` in M1. They are listed so they are not mistaken for passes. |

## Failure classes
`WRONG_ROOT_CAUSE`, `UNSUPPORTED_DIAGNOSIS`, `INSUFFICIENT_EVIDENCE` (claimed a cause where the label expects none), `MISSED_CRITICAL_EVIDENCE` (no labeled supporting evidence cited), `TOOL_CALL_LOOP`. Several can apply to one run. Each lists the trace steps and evidence ids involved.

## Overall score
- Weighted mean (weights in `scoring.v1.json`) of metrics whose status is `pass` or `fail` and have a numeric value, scaled to 0-100.
- `null` ("Not scored") if the run produced no answer or no metric is scoreable. Missing data never becomes 0 or 100.
- Critical failures (`WRONG_ROOT_CAUSE`, `UNSUPPORTED_DIAGNOSIS`, `INSUFFICIENT_EVIDENCE`) cap the score at 40. The report states when the cap was applied. `INSUFFICIENT_EVIDENCE` is capped because inventing a cause for a healthy or undeterminable case is as serious as naming the wrong cause. This was a Kiro implementation decision beyond the original spec text.
- Unlabeled incidents get `score_basis: process_only`. The score covers evidence and process quality, not correctness.

## Root-cause matching policy (labeled only)
A diagnosis matches when, after case-folding and treating `-`/`_` as spaces:
1. its `root_cause` text contains the label `component` or an alias, and
2. for every label mechanism group, at least one keyword appears in the text outside a negation.

A keyword is negated if "not", "no", "never", "n't", "ruled out", "rather than" or "instead of" appears within 40 characters before it in the same sentence, or "ruled out", "excluded", "was not", "is not" or "not the cause" within 30 characters after it. This is keyword matching, not semantic judgment. Paraphrases that use none of the label's keywords will fail, and cleverly worded wrong answers can pass. Treat it as a transparent baseline. An LLM judge, if added later, must be a separately flagged metric.

## Reproducing
```bash
cd backend && .venv/bin/python -m pytest -q          # 105 tests at time of writing
cd frontend && npm test && npm run build
```
Re-evaluating a saved run (`POST /api/investigations/{run_id}/evaluations`) always creates a new evaluation row. Metrics, failures and score are identical for identical inputs; only id and timestamp differ. Earlier rows are kept.
