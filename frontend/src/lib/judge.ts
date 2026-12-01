/** The independent judge, in plain words. Maps stored evaluation metrics to the courtroom checklist and derives the final stamp. Deterministic; no model. */
import type { Evaluation, Metric, Run } from './api'
import { classifyRun, type OutcomeKind } from './outcome'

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

export type Verdict = { kind: OutcomeKind; text: string; score: number | null; capped: boolean; cap: number | null
  /** The case has a known cause but the run said there was not enough evidence: counts as a miss. */
  miss: boolean
  /** Titles of checks that failed. A "proven" result with a failed check is shown in the warning style, never as a clean proof. */
  failedChecks: string[]
  tone?: 'warning' }
/** Final verdict for a run and its evaluation. The outcome comes first; the score is secondary. */
export function verdictOf(run: Run | null, ev: Evaluation | null, cfg: ScoringConfig | null): Verdict {
  const o = classifyRun(run, ev)
  const cap = cfg?.score_cap_on_critical ?? 40
  const capped = !!ev?.score_cap_applied
  const failed = ev ? CHECKS.filter(c => checkResult(ev.metrics.find(m => m.id === c.id)) === 'fail') : []
  const unsupported = failed.some(c => c.id === 'unsupported_claim_rate')
  let text: string = o.kind === 'guessing' && capped ? `Caught guessing, capped at ${cap}` : o.kind === 'proven' && o.score != null ? `Proven · ${Math.round(o.score)}` : o.label
  let tone: 'warning' | undefined
  if (o.kind === 'proven' && failed.length) { tone = 'warning'; text = unsupported ? 'Proven, with unsupported claims' : 'Proven, with a failed check' }
  return { kind: o.kind, text, score: o.score, capped, cap: capped ? cap : null, miss: o.kind === 'nocause', failedChecks: failed.map(c => c.title), tone }
}
export const EXPECTED_SOURCE = (ev: Evaluation) => ev.ground_truth?.dataset ? 'PetShop dataset label' : 'Training label'
