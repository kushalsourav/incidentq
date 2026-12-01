/** The independent judge, in plain words. Maps stored evaluation metrics to the courtroom checklist and derives the final stamp. Deterministic; no model. */
import type { Evaluation, Metric, Run } from './api'
import { CRITICAL_CODES, PROVEN_MIN } from './cases'
import type { StampKind } from '@/components/ui'

export type CheckDef = { id: string; title: string }
/** Order of the courtroom checklist. */
export const CHECKS: CheckDef[] = [
  { id: 'citation_integrity', title: 'Every cited log line exists and was actually read' },
  { id: 'unsupported_claim_rate', title: 'No claim without evidence' },
  { id: 'evidence_support', title: 'The key evidence was cited' },
  { id: 'loop_detection', title: 'No looping' },
  { id: 'tool_use_correctness', title: 'Right tools used' },
  { id: 'insufficient_evidence_handling', title: 'Said “not enough evidence” when it should have' },
  { id: 'root_cause_accuracy', title: 'Root cause matches the case’s known answer' },
]
export type CheckResult = 'pass' | 'fail' | 'na' | 'unverified' | 'withheld'
export function checkResult(m: Metric | undefined): CheckResult {
  if (!m) return 'na'
  if (m.status === 'pass' || m.status === 'fail') return m.status
  if (m.status === 'unverified') return 'unverified'
  if (m.status === 'withheld') return 'withheld'
  return 'na'
}
export const RESULT_WORDS: Record<CheckResult, string> = { pass: 'Passed', fail: 'Failed', na: 'Does not apply', unverified: 'Cannot be checked for this case', withheld: 'Hidden for a held-out case' }

export type ScoringConfig = { version: string; weights: Record<string, number>; critical_failures: string[]; score_cap_on_critical: number }
/** Score before the critical-failure cap, recomputed from the stored metrics with the same weighted mean the evaluator uses. */
export function uncappedScore(ev: Evaluation, cfg: ScoringConfig | null): number | null {
  if (!cfg || ev.metrics.some(m => m.status === 'withheld')) return null // withheld metrics would make the recomputed number wrong
  const scored = ev.metrics.filter(m => (m.status === 'pass' || m.status === 'fail') && m.value != null && (cfg.weights[m.id] ?? 0) > 0)
  if (!scored.length) return null
  const tw = scored.reduce((a, m) => a + cfg.weights[m.id], 0)
  return Math.round((100 * scored.reduce((a, m) => a + cfg.weights[m.id] * (m.value as number), 0) / tw) * 100) / 100
}

export type Verdict = { kind: StampKind; text: string; score: number | null; capped: boolean; cap: number | null }
/** Final stamp for a run and its evaluation. `unlabeled` evaluations are never stamped as proven or guessing about accuracy. */
export function verdictOf(run: Run | null, ev: Evaluation | null, cfg: ScoringConfig | null): Verdict {
  const none = { score: null, capped: false, cap: null }
  if (!run || !run.answer) return { kind: 'unscored', text: 'Not scored', ...none }
  if (!ev) return { kind: 'pending', text: 'Not judged yet', ...none }
  const score = ev.overall_score
  const critical = ev.score_cap_applied || ev.failures.some(f => CRITICAL_CODES.includes(f.code))
  const cap = cfg?.score_cap_on_critical ?? 40
  if (critical) return { kind: 'guessing', text: ev.score_cap_applied ? `Caught guessing, capped at ${cap}` : 'Caught guessing', score, capped: ev.score_cap_applied, cap }
  if (ev.verification_status === 'unverified' || score == null) return { kind: 'unscored', text: 'Not scored', score, capped: false, cap: null }
  if (run.answer.status === 'insufficient_evidence') return { kind: 'insufficient', text: 'Not enough evidence', score, capped: false, cap: null }
  return score >= PROVEN_MIN ? { kind: 'proven', text: `Proven ${Math.round(score)}/100`, score, capped: false, cap: null } : { kind: 'partly', text: 'Partly proven', score, capped: false, cap: null }
}
export const EXPECTED_SOURCE = (ev: Evaluation) => ev.ground_truth?.dataset ? 'PetShop dataset label' : 'Training label'
