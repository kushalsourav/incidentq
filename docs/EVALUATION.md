# IncidentIQ evaluation (M1)

Evaluator version `1.2.0`, scoring config `backend/scoring_config/scoring.v1.json` (unchanged since evaluator 1.0.0: no weight, cap or threshold changed). Everything here is deterministic. No model is called during evaluation.

## What an evaluation reads
1. The saved run and its steps. The run must be in a terminal status (`run_not_terminal` otherwise). Before scoring, the evaluator recomputes the run's content hash and refuses to evaluate if it differs from the stored one (`run_integrity`).
2. The evidence ids of the incident.
3. The private label for the incident, if one exists (`datasets/**/*_manifest.json`, read only by `app/evaluation/labels.py`). User uploads never have labels. An invalid manifest stops the evaluation (`label_invalid`), and a label reference that does not resolve to stored evidence also stops it (`label_unresolvable`). Neither case produces a score.

## Verification status
- `verified`: a controlled-synthetic label exists. This is not independently validated production ground truth.
- `unverified`: no label. Root-cause accuracy is never computed, no correctness verdict is shown.
- `partially_verified`: reserved, not produced in M1.

## Metrics
Scored metrics carry a weight in `scoring.v1.json`. A metric contributes to the overall score only when its status is `pass` or `fail` and it has a numeric value.

| Metric | Weight | Result |
|---|---|---|
| `root_cause_accuracy` | 3 | Unlabeled: `unverified`. Labeled, run has no answer: `not_applicable`. Label expects no root cause (`insufficient_evidence` or `healthy`): `not_applicable`. Label expects a root cause and the run reported `insufficient_evidence`: `fail` (value 0), with no failure class raised. Otherwise `pass` (1.0) or `fail` (0.0) by the matching policy below. A mismatch raises `WRONG_ROOT_CAUSE`. |
| `citation_integrity` | 2 | Value is the share of cited ids (root cause, hypotheses and claims) that exist in the incident and were returned by a tool call in the same run. Recomputed from steps, not copied from the run's own flags. Any invalid id fails the metric. No answer: `not_applicable`. A diagnosis with no citations at all: `fail` (value 0). An `insufficient_evidence` answer with no citations: `not_applicable`. |
| `evidence_support` | 2 | Only for labeled runs that expect a root cause and reported `diagnosed`; otherwise `not_applicable`. Value is the share of labeled `supporting` evidence cited among the valid root-cause citations. Pass needs that share at or above `evidence_support_min_recall` (0.5) and no `contradicting` evidence cited as support. If none of the labeled supporting evidence is cited, `MISSED_CRITICAL_EVIDENCE` is raised. |
| `unsupported_claim_rate` | 2 | Items checked: the root cause (only when `diagnosed`), every claim, and every hypothesis with stance `supported`. An item is supported if at least one of its ids is a valid citation (in the incident and retrieved in the run). Recorded graph edges count: `component_neighbors` returns each edge it reports as a stored `structure` evidence row, so a claim about a connection can cite the edge the agent looked up (runs saved before those rows existed cannot). Value is the supported share. All must be supported to pass. No answer or no items: `not_applicable`. |
| `loop_detection` | 1 | A tool call repeats an earlier one with identical tool name and canonical (sorted-key JSON) arguments. Value is 1 minus repeated calls over total calls. Any repeat fails and raises `TOOL_CALL_LOOP`. Lists step ordinals. No tool calls: `not_applicable`. |
| `tool_use_correctness` | 1 | Calls to a tool that is not in the tool list of the agent version that produced the run, or calls that recorded an error. The list is the `tools` key of `backend/agent_config/investigator.<run.agent_config_version>.json`, read by `evaluation.service.resolve_permitted_tools` when the run is loaded. The config file is used only if its SHA-256 equals the `agent_config_hash` stored on the run. If the version name is unsafe, the file cannot be read or has changed, or `tools` is missing or not a list of strings, the metric falls back to the default four-tool allowlist (`search_evidence`, `get_evidence`, `list_services`, `service_summary`) and says so in `details.note` and `details.tool_policy.fallback_reason`. `details.tool_policy` always records the source (`agent_config` or `fallback_default_allowlist`), the version, the stored hash and the permitted tools. Value is 1 minus problem calls over total calls. No tool calls: `not_applicable`. |
| `insufficient_evidence_handling` | 3 | Applies when a label exists and expects anything other than `root_cause` (`insufficient_evidence` or `healthy`). Pass (1.0) only if the run reported `insufficient_evidence`. A claimed root cause fails (0.0) and raises `INSUFFICIENT_EVIDENCE`. Unlabeled, label expects a root cause, or no answer: `not_applicable`. |
| `execution_cost` | none | Reported only (duration, step count, tool-call count, tokens when known). Always `not_applicable`. Not scored. |
| `investigation_coverage`, `hypothesis_quality` | none | Always `not_applicable` in M1. They are listed so they are not mistaken for passes. |

Weights are loaded from `scoring.v1.json`: `root_cause_accuracy` 3, `citation_integrity` 2, `evidence_support` 2, `unsupported_claim_rate` 2, `loop_detection` 1, `tool_use_correctness` 1, `insufficient_evidence_handling` 3.

## Evaluator changelog
- `1.2.0`: `tool_use_correctness` permits the tools of the agent version that produced the run (see the metric table). Before this, every call outside the four v1 tools failed the check, so each investigator v4 run (which legitimately uses `rank_metric_changes`, `compare_windows` and `component_neighbors`) lost the check and score. Runs of v1 to v3 list the same four tools, so their result is unchanged. Weights, cap and thresholds are unchanged (still `scoring.v1.json`, same hash).
- `1.1.0`: `component_only` matching policy; `evidence_support` is `not_applicable` when a label has no supporting evidence.
- `1.0.0`: first version.

Evaluations are append-only. A row stored by an earlier evaluator version keeps its stored metrics, score and version. Only a new evaluation of the same run (`POST /api/investigations/{run_id}/evaluations`) uses the current evaluator. Scores from different evaluator versions are not directly comparable: for a v4 run, an evaluation made before 1.2.0 carries a failed `tool_use_correctness` that the same run no longer gets. `GET /api/benchmarks/compare` adds a warning when the two sides carry different evaluator versions (see the improvement-loop section).

## Failure classes
| Code | Severity | Raised when |
|---|---|---|
| `WRONG_ROOT_CAUSE` | critical | Labeled, `diagnosed`, and the root cause does not match the label. |
| `UNSUPPORTED_DIAGNOSIS` | critical | The run is `diagnosed` and none of its root-cause evidence ids is a valid citation. Raised for labeled and unlabeled runs. |
| `INSUFFICIENT_EVIDENCE` | critical | The label expects `insufficient_evidence` or `healthy` and the run claimed a root cause. |
| `MISSED_CRITICAL_EVIDENCE` | high | Labeled diagnosis cites none of the labeled supporting evidence. Not critical, so it does not cap the score. |
| `TOOL_CALL_LOOP` | medium | At least one repeated identical tool call. |

Several can apply to one run. Each lists the trace steps and evidence ids involved. Failures are sorted by code, then steps, then evidence ids.

## Overall score
- Weighted mean (weights above) of metrics whose status is `pass` or `fail`, have a numeric value and a weight above zero, scaled to 0-100 and rounded to 2 decimals. The ids used are listed in `scored_metrics`.
- `null` ("Not scored") if the run produced no answer, or if no metric is scoreable. Missing data never becomes 0 or 100.
- Critical failures (`WRONG_ROOT_CAUSE`, `UNSUPPORTED_DIAGNOSIS`, `INSUFFICIENT_EVIDENCE`, from `critical_failures` in the config) cap the score at 40 (`score_cap_on_critical`). The cap only lowers a score: it counts as applied (`score_cap_applied`) only when the uncapped score was above 40, and the note then names the failures. A score already at or below 40 stays as computed. `INSUFFICIENT_EVIDENCE` is capped because inventing a cause for a healthy or undeterminable case is as serious as naming the wrong cause. This was a Kiro implementation decision beyond the original spec text.
- Unlabeled incidents get `score_basis: process_only`. The score covers evidence and process quality, not correctness. The cap still applies to unlabeled runs when `UNSUPPORTED_DIAGNOSIS` is raised.
- Labeled incidents get `score_basis: labeled`.
- Stored with each evaluation: evaluator version, scoring config version and SHA-256 hash, run content hash, label hash (labeled only), verification status.

## Root-cause matching policy (labeled only)
A diagnosis matches when, after case-folding and treating `-`/`_` as spaces:
1. its `root_cause` text contains the label `component` or an alias, and
2. for every label mechanism group, at least one keyword appears in the text outside a negation.

Matching runs per sentence. Sentences are split on `.`, `;`, `!`, `?` and newlines, so a negation never carries across a sentence boundary. Component and alias matching is a plain substring test on the normalized sentence. A keyword occurrence is negated if one of "not", "no", "never", "isn't", "wasn't", "aren't", "weren't", "ruled out", "rule out", "rather than", "instead of" or "n't" appears in the 40 characters before it (`NEGATION_WINDOW`), or one of "ruled out", "excluded", "not the cause", "was not" or "is not" appears in the 30 characters after it (`TRAILING_WINDOW`). Leading words must match on word boundaries (so "note" does not count as "not"); `n't` and the trailing phrases are plain substring tests. A keyword counts if any one of its occurrences is not negated. An empty root cause text never matches. This is keyword matching, not semantic judgment. Paraphrases that use none of the label's keywords will fail, and cleverly worded wrong answers can pass. Treat it as a transparent baseline. An LLM judge, if added later, must be a separately flagged metric.

## Reproducing
```bash
cd backend && .venv/bin/python -m pytest -q          # 211 tests at the time of this audit
cd frontend && npm test && npm run build
```
Re-evaluating a saved run (`POST /api/investigations/{run_id}/evaluations`) always creates a new evaluation row. Metrics, failures and score are identical for identical inputs; only id and timestamp differ. Earlier rows are kept.

## Use in the improvement loop (M4)
The improvement loop does not change the evaluator. It runs benchmark investigations, evaluates them with the same code and compares stored evaluations. `backend/app/improvement/compare.py` is pure and builds each case view from the stored evaluation (score, verification status, `root_cause_accuracy` and `insufficient_evidence_handling` statuses, failure codes, evaluator version, scoring config hash).

Per incident, baseline (a) versus candidate (b):
- `incomparable`: either side has no evaluation.
- `regressed` if any of these holds:
  - `root_cause_accuracy` went `pass` to `fail`.
  - A critical failure code is in b but not in a (`WRONG_ROOT_CAUSE`, `UNSUPPORTED_DIAGNOSIS`, `INSUFFICIENT_EVIDENCE`).
  - Both scores exist and b is at least 5 points below a (`SCORE_DROP = 5.0`; b <= a - 5).
- Otherwise `improved` if accuracy went `fail` to `pass`, a critical failure disappeared, both scores exist and b is at least 5 points above a, or a was unscored and b is scored.
- Otherwise `unchanged`.

Regression takes precedence over improvement. Unlabeled incidents report accuracy as `unverified`, so only the critical-failure and score-drop rules can flag them. The summary counts improved, regressed, unchanged and incomparable cases. Warnings are added when the evaluations come from different evaluator versions or scoring config hashes, when the two benchmarks used different models, and when a benchmark used the protocol stub, which ignores the prompt and so checks mechanics only. Comparisons are computed on request from stored evaluations. An improvement exists only when a comparison of two completed benchmarks shows it.

Changing a weight, the cap or a threshold means a new `scoring.vN.json`. Any change to the evaluator, a metric definition or a scoring version means a new evaluator version and an update to this document. Existing evaluations keep the config hash they were produced with.

## Outcome-neutral output and held-out withholding (task 6.2 to 6.4)

Metric notes, details and failure messages computed from now on name no expected outcome: the notes are the fixed strings "This metric was not scored for this evaluation." and "The run reported insufficient_evidence instead of a diagnosis.", the `INSUFFICIENT_EVIDENCE` message is "Failure code INSUFFICIENT_EVIDENCE: the run reported a root cause.", and `details.expected` no longer exists. Statuses, values, weights, failure codes and the score cap are unchanged. Evaluations stored before this change keep their old text (rows are append-only); they are cleaned at read time (see below).

Evaluations served without ground truth (read API without `ground_truth`, MCP) for a case whose label split is `heldout` withhold every status and code that exists for only some expected outcomes: the `root_cause_accuracy`, `evidence_support` and `insufficient_evidence_handling` metrics are served with status `withheld` and no value, and the `INSUFFICIENT_EVIDENCE`, `WRONG_ROOT_CAUSE` and `MISSED_CRITICAL_EVIDENCE` codes are removed. The numeric score and the cap flag stay visible. Benchmark comparison served through MCP and `GET /api/benchmarks/compare` (and the latest-regression block of `list_regression_failures` and `GET /api/regressions`) withholds the same items for held-out cases: the `root_cause_accuracy` and `insufficient_evidence_handling` statuses become `withheld`, the three codes are removed from the per-side failure lists, and reasons that name those codes or the root-cause accuracy status become "Outcome-specific detail withheld for a held-out case." Case outcomes (improved, regressed, ...), summary counts and scores stay. The promotion guard and the phase 1 report call `benchmark.comparison(..., withhold_heldout_outcomes=False)` and use the stored values.

### Read-time sanitization (task 6.9)
`evaluation.service.sanitize_evaluation_for_read` is the single function that makes an evaluation safe to serve without its ground truth. MCP (`get_evaluation`), the read API (`GET /api/investigations/{id}/evaluations`, and `GET /api/evaluations/{id}` when the held-out label is hidden) and proposal construction all use it. It works on a copy; stored rows, hashes and scores are never changed, and `include_ground_truth=True` (the owner path) returns the stored text as it is. Rules, keyed by metric id and status so that old-shape and new-shape rows give the same result:
1. `ground_truth` is removed; the detail keys `expected`, `claimed` and `mechanism_groups_missing` are dropped.
2. A metric `note` that names or implies an expected outcome (for example "Label expects 'healthy'; see insufficient_evidence_handling.", "Label does not expect an absent root cause.", "Label contains a root cause but the run reported insufficient_evidence.") becomes "The run reported insufficient_evidence instead of a diagnosis." for a `root_cause_accuracy` fail and "This metric was not scored for this evaluation." otherwise.
3. Metric `criteria` that name an outcome are replaced by the current neutral criteria. The `insufficient_evidence_handling` criteria now read "Checks that the run does not claim a root cause when the case's evidence does not support one."
4. The `INSUFFICIENT_EVIDENCE` message becomes "Failure code INSUFFICIENT_EVIDENCE: the run reported a root cause."; any other failure message that names an outcome becomes "Failure code <CODE>."
5. Held-out cases additionally get the withholding described above.
What counts as an outcome phrase is `evaluation.service.OUTCOME_TEXT` (the same vocabulary as `backend/tests/leak_phrases.py`). Stored proposals are cleaned the same way by `proposals.sanitize_proposal_for_read`: item text that names an outcome is replaced by the current template text for its failure code. Proposals cannot be created from a held-out evaluation.
