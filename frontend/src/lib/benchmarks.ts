/** Benchmark board helpers: outcome per benchmark case, version ordering, sections, headline sentence. Computed from stored benchmark views only. */
import type { Benchmark, Comparison } from './api'
import { classifyBenchmarkCase, isGood, moveOf, type Outcome } from './outcome'

export const tileOutcome = classifyBenchmarkCase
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
const outcomes = (b: Benchmark | undefined) => new Map((b?.cases ?? []).map(c => [c.incident_id, classifyBenchmarkCase(c)] as [string, Outcome]))
/** Cases that ended in a good outcome (proven, or correctly declined). */
/** Cases a version got right. The server's own counts win (they stay correct when a public instance withholds each held-out case's outcome); the per-case outcomes are the fallback. */
export const rightCount = (b: Benchmark | undefined) => b?.counts ? b.counts.right : [...outcomes(b).values()].filter(o => isGood(o.kind)).length
export const totalCount = (b: Benchmark | undefined) => b?.counts?.total ?? b?.cases.length ?? 0
export const pctRight = (b: Benchmark | undefined) => (b && totalCount(b) ? (100 * rightCount(b)) / totalCount(b) : null)
const ranOut = (b: Benchmark | undefined) => [...outcomes(b).values()].filter(o => o.kind === 'ranout').length
/** True when any case in the benchmark can be right by declining, so "right answer" is the honest phrase rather than "right cause". */
const hasDeclines = (b: Benchmark | undefined) => (b?.cases ?? []).some(c => c.insufficient_evidence_handling === 'pass' || c.insufficient_evidence_handling === 'fail')
export type Moves = { fixed: number; broken: number; changed: number; same: number; total: number }
/** Per case, base against candidate: fixed (now good), broken (no longer good), changed but still unsolved, same. */
export function moves(base: Benchmark | undefined, cand: Benchmark | undefined): Moves {
  const a = outcomes(base), b = outcomes(cand)
  const m: Moves = { fixed: 0, broken: 0, changed: 0, same: 0, total: 0 }
  for (const [id, to] of b) { const from = a.get(id); if (!from) continue; m.total++; m[moveOf(from.kind, to.kind)]++ }
  return m
}
/** "Real AWS data, held out: v3 found the right cause in 0 of 16 (v1: 0 of 16). v3 now answers instead of running out of steps." */
export function headline(title: string, base: string, cand: string, baseB?: Benchmark, candB?: Benchmark): string {
  if (!baseB || !candB) return ''
  const n = candB.cases.length
  const what = hasDeclines(baseB) || hasDeclines(candB) ? 'the right answer' : 'the right cause'
  let s = `${title}: ${cand} found ${what} in ${rightCount(candB)} of ${n} (${base}: ${rightCount(baseB)} of ${n}).`
  const d = ranOut(baseB) - ranOut(candB)
  if (d > 0) s += ` ${cand} now answers instead of running out of steps in ${d} ${d === 1 ? 'case' : 'cases'}.`
  else if (d < 0) s += ` ${cand} ran out of steps in ${-d} more ${d === -1 ? 'case' : 'cases'}.`
  return s
}
/** The fixed / broken / changed counts as one plain sentence. */
export function movesSentence(m: Moves, cand: string, base: string): string {
  const parts = [`${m.fixed} fixed`, `${m.broken} broken`, `${m.changed} changed but still unsolved`, `${m.same} unchanged`]
  return `${cand} against ${base}: ${parts.join(', ')}.`
}
export type Guard = { kind: 'blocked' | 'allowed' | 'not-yet' | 'needs-reason' | 'unknown'; text: string }
/** Plain-words preview of the promotion guard. The server applies the real guard when you promote. */
export function guardPreview(cand: string, dev: Comparison | null, held: { title: string; cmp: Comparison | null; broken: number }[]): Guard {
  if (!dev) return { kind: 'unknown', text: 'There is no completed comparison on the development cases yet.' }
  if (dev.summary.regressed > 0) return { kind: 'blocked', text: `Blocked: ${dev.summary.regressed} development ${dev.summary.regressed === 1 ? 'case' : 'cases'} got worse with ${cand}.` }
  const usable = held.filter(h => h.cmp)
  if (!usable.length) return { kind: 'not-yet', text: `${cand} has no held-out results next to the version in use, so nothing shows it works on cases it was not tuned on.` }
  const bad = usable.map(h => ({ title: h.title, n: Math.max(h.cmp!.summary.regressed, h.broken) })).filter(h => h.n > 0)
  if (bad.length) {
    const n = bad.reduce((a, h) => a + h.n, 0)
    return { kind: 'blocked', text: `Blocked: ${n} held-out ${n === 1 ? 'case' : 'cases'} got worse with ${cand}. The guard counts a new wrong diagnosis as worse, even where the version before gave no answer.` }
  }
  const warn = [dev, ...usable.map(h => h.cmp!)].some(c => c.warnings.length || c.summary.incomparable > 0)
  if (warn) return { kind: 'blocked', text: 'Blocked: the benchmarks are not comparable (different models, cases or scoring).' }
  const improved = [dev, ...usable.map(h => h.cmp!)].reduce((a, c) => a + c.summary.improved, 0)
  if (improved === 0) return { kind: 'needs-reason', text: 'No case got better. Promoting needs a written reason.' }
  return { kind: 'allowed', text: 'Allowed: no case got worse on the development cases or the held-out cases.' }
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
