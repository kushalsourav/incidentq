/** Benchmark board helpers: outcome per benchmark case, version ordering, sections, headline sentence. Computed from stored benchmark views only. */
import type { Benchmark, BenchmarkCase, Comparison } from './api'
import { CRITICAL_CODES, PROVEN_MIN, type OutcomeKind } from './cases'

export type TileOutcome = { kind: OutcomeKind | 'noanswer'; label: string; score: number | null }
export function tileOutcome(c: BenchmarkCase | undefined): TileOutcome {
  if (!c) return { kind: 'pending', label: 'Not run', score: null }
  if (c.status !== 'done' || !c.evaluation_id) return { kind: 'noanswer', label: c.status === 'failed' ? 'Run failed' : 'No answer', score: null }
  const score = c.score ?? null
  if (score == null) return { kind: 'noanswer', label: 'No answer', score: null }
  if ((c.failures ?? []).some(f => CRITICAL_CODES.includes(f))) return { kind: 'guessing', label: 'Caught guessing', score }
  if (c.verification === 'unverified') return { kind: 'unscored', label: 'Not scored', score }
  // A known root cause exists, the run gave none, and no critical failure was raised: it said there was not enough evidence.
  if (c.root_cause_accuracy === 'fail') return { kind: 'insufficient', label: 'Not enough evidence', score }
  return score >= PROVEN_MIN ? { kind: 'proven', label: 'Proven', score } : { kind: 'partly', label: 'Partly proven', score }
}
/** "v10" sorts after "v2". Non-matching names sort last, alphabetically. */
export function versionOrder(a: string, b: string): number {
  const na = /^v(\d+)$/i.exec(a), nb = /^v(\d+)$/i.exec(b)
  if (na && nb) return Number(na[1]) - Number(nb[1])
  if (na) return -1
  if (nb) return 1
  return a.localeCompare(b)
}
export type Section = { id: 'dev' | 'heldout' | 'petshop'; title: string; note: string; suite: string; split: string }
export const SECTIONS: Section[] = [
  { id: 'dev', title: 'Development cases', note: 'The version was tuned on these.', suite: 'controlled', split: 'dev' },
  { id: 'heldout', title: 'Held-out cases', note: 'Never seen while tuning. Only these show real improvement.', suite: 'controlled', split: 'heldout' },
  { id: 'petshop', title: 'Real AWS data, held out', note: 'Public PetShop cases that no version was tuned on.', suite: 'petshop', split: 'heldout' },
]
/** Latest completed benchmark per version for a suite and split. */
export function latestByVersion(all: Benchmark[], suite: string, split: string): Map<string, Benchmark> {
  const m = new Map<string, Benchmark>()
  for (const b of all) {
    if (b.status !== 'completed' || (b.suite ?? 'controlled') !== suite || (b.split ?? '') !== split) continue
    const cur = m.get(b.agent_version)
    if (!cur || b.created_at > cur.created_at) m.set(b.agent_version, b)
  }
  return m
}
export const meanScore = (b: Benchmark | undefined): { mean: number | null; scored: number; total: number } => {
  const s = (b?.cases ?? []).map(c => c.score).filter((x): x is number => x != null)
  return { mean: s.length ? s.reduce((a, x) => a + x, 0) / s.length : null, scored: s.length, total: b?.cases.length ?? 0 }
}
const rightCause = (b: Benchmark | undefined) => (b?.cases ?? []).filter(c => c.root_cause_accuracy === 'pass').length
const hasAccuracy = (b: Benchmark | undefined) => (b?.cases ?? []).some(c => c.root_cause_accuracy === 'pass' || c.root_cause_accuracy === 'fail')
/** "v3 vs v1 on 4 training cases: 2 fixed, 0 broken, 2 unchanged." Adds what the counts hide: how many fixes are only "v1 gave no answer", and how many right root causes each version named. */
export function headline(base: string, cand: string, cmp: Comparison | null, noun: string, baseB?: Benchmark, candB?: Benchmark): string {
  if (!cmp) return ''
  const n = cmp.cases.length
  const { improved, regressed, unchanged, incomparable } = cmp.summary
  const parts = [`${improved} fixed`, `${regressed} broken`, `${unchanged} unchanged`]
  if (incomparable) parts.push(`${incomparable} could not be compared`)
  let s = `${cand} vs ${base} on ${n} ${noun}: ${parts.join(', ')}.`
  const noAnswer = cmp.cases.filter(c => c.outcome === 'improved' && c.reasons.some(r => r.startsWith('now scored'))).length
  if (noAnswer > 0 && noAnswer === improved) s += ` In ${noAnswer === 1 ? 'that case' : `all ${noAnswer}`}, ${base} gave no answer.`
  if (hasAccuracy(baseB) || hasAccuracy(candB)) s += ` Right root cause named: ${base} ${rightCause(baseB)} of ${n}, ${cand} ${rightCause(candB)} of ${n}.`
  return s
}
export type Guard = { kind: 'blocked' | 'allowed' | 'needs-reason' | 'unknown'; text: string }
/** Plain-words preview of the promotion guard from a comparison. The server applies the real guard when you promote. */
export function guardPreview(cmp: Comparison | null, candidate: string): Guard {
  if (!cmp) return { kind: 'unknown', text: 'There is no completed comparison to judge yet.' }
  const { regressed, improved, incomparable } = cmp.summary
  if (regressed > 0) return { kind: 'blocked', text: `Blocked: ${candidate} broke ${regressed} ${regressed === 1 ? 'case' : 'cases'}.` }
  if (incomparable > 0) return { kind: 'blocked', text: `Blocked: ${incomparable} ${incomparable === 1 ? 'case' : 'cases'} could not be compared.` }
  if (cmp.warnings.length) return { kind: 'blocked', text: 'Blocked: the two benchmarks are not comparable.' }
  if (improved === 0) return { kind: 'needs-reason', text: 'No case got better. Promoting needs a written reason.' }
  return { kind: 'allowed', text: 'Allowed: no case got worse.' }
}

const REASON_TEXT: Record<string, string> = {
  baseline_missing: 'there is no completed benchmark of the active version to compare against', candidate_missing: 'there is no completed benchmark of this version',
  not_completed: 'both benchmarks must have finished', baseline_version_mismatch: 'the baseline is not a benchmark of the active version',
  candidate_version_mismatch: 'the candidate benchmark belongs to a different version', no_improvement_needs_reason: 'no case improved, so a written reason is needed',
  already_active: 'this version is already active', stub_benchmark: 'a benchmark used the protocol stub, which ignores prompts and proves nothing about a version',
  model_mismatch: 'the two benchmarks used different models', case_set_mismatch: 'the two benchmarks ran different cases',
  router_model: 'a benchmark used a router model id, which picks a different model per request', served_model_mismatch: 'the provider served more than one model across the two benchmarks',
  model_snapshot_mismatch: 'the model snapshot changed between the two benchmarks', scoring_mismatch: 'the two benchmarks were judged with different scoring rules',
  comparison_missing: 'there is no comparison of two completed benchmarks',
}
/** Plain wording for a promotion-guard reason code. */
export const guardReason = (r: string) => (r.startsWith('regressions:') ? `${r.split(':')[1]} case(s) got worse` : r.startsWith('incomparable:') ? `${r.split(':')[1]} case(s) could not be compared` : REASON_TEXT[r] ?? r)
