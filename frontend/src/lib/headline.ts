/**
 * The plain headline of an answer, built from the structured answer and the numbers in the run's own tool results. It is not the model's text:
 * the component, the ratio and the time are read from the metric rows the answer cites. The model's own words stay available elsewhere.
 * It states what the agent concluded and what was recorded (a dependency is a recorded connection). It never says one thing caused another.
 */
import type { Answer } from './api'
import { prettyComponent } from './cases'
import { fmtClock } from './fmt'
import { isDecisive, storyAt } from './investigation'
import type { Replay } from './replay'
import { fmtRatio, sig2 } from './symptom'
export type CauseFacts = { component: string; metric: string; ratio: number; direction: 'up' | 'down'; onset: string | null }
const rowsOf = (r: Record<string, unknown>): Record<string, unknown>[] => (Array.isArray(r.rows) ? r.rows : []) as Record<string, unknown>[]
const idsOfRow = (row: Record<string, unknown>): string[] => [
  ...(Array.isArray(row.baseline_evidence_ids) ? (row.baseline_evidence_ids as string[]) : []), row.onset_evidence_id as string, row.peak_evidence_id as string,
  ...((Array.isArray(row.values) ? row.values : []) as Record<string, unknown>[]).map(v => v.evidence_id as string),
].filter((x): x is string => typeof x === 'string')
/** The metric row the answer's root cause cites: the one that changed most among the rows whose evidence the answer lists. Null when it cites no metric (a log case). */
export function causeFacts(answer: Answer | null | undefined, replay: Replay): CauseFacts | null {
  if (!answer || answer.status !== 'diagnosed') return null
  const cited = new Set(answer.root_cause_evidence_ids ?? [])
  let best: { row: Record<string, unknown>; factor: number } | null = null
  for (const step of replay.steps) {
    if (step.tool !== 'rank_metric_changes' && step.tool !== 'compare_windows') continue
    for (const row of rowsOf(step.result)) {
      const ratio = Number(row.ratio)
      if (!Number.isFinite(ratio) || ratio <= 0 || !isDecisive(String(row.metric ?? '')) || (step.tool === 'compare_windows' && row.changed !== true)) continue
      if (!idsOfRow(row).some(id => cited.has(id))) continue
      const factor = Math.max(ratio, 1 / ratio)
      if (!best || factor > best.factor) best = { row, factor }
    }
  }
  if (!best) return null
  const { row } = best
  return { component: String(row.component), metric: String(row.metric ?? ''), ratio: Number(row.ratio), direction: row.direction === 'down' ? 'down' : 'up', onset: typeof row.onset === 'string' ? row.onset : null }
}
const kindOf = (metric: string): 'latency' | 'errors' | 'availability' | 'other' => { const m = metric.toLowerCase(); return m.startsWith('latency') || m.startsWith('duration') ? 'latency' : m.startsWith('error') ? 'errors' : m.includes('availab') || m.includes('success') ? 'availability' : 'other' }
function happened(name: string, f: CauseFacts): string {
  const at = f.onset ? ` at ${fmtClock(f.onset)} UTC` : ''
  switch (kindOf(f.metric)) {
    case 'latency': return f.direction === 'up' ? `${name} slowed down ${fmtRatio(f.ratio)}${at}` : `${name} got faster${at}`
    case 'errors': return f.direction === 'up' ? `${name} had ${fmtRatio(f.ratio)} more errors${at}` : `${name} had fewer errors${at}`
    case 'availability': return f.direction === 'down' ? `${name} lost ${Math.round((1 - f.ratio) * 100)}% of its availability${at}` : `${name} availability recovered${at}`
    default: return `${name} ${f.metric.split('.')[0]} changed ${fmtRatio(Math.max(f.ratio, 1 / f.ratio))}${at}`
  }
}
const withIt = (metric: string | null | undefined) => { const k = kindOf(metric ?? ''); return k === 'errors' ? 'had errors with it' : k === 'availability' ? 'lost availability with it' : 'slowed down with it' }
/** One plain sentence for the answer. `symptomNode` and `symptomMetric` come from the case summary (the alert), when the case has one. */
export function answerHeadline(answer: Answer | null | undefined, replay: Replay, symptomNode: string | null, symptomMetric: string | null): string | null {
  if (!answer) return null
  if (answer.status !== 'diagnosed') return 'The agent could not name a cause: the evidence it found does not point to one.'
  const facts = causeFacts(answer, replay)
  if (!facts) {
    const clause = (answer.root_cause ?? '').split(/\s*[(\n]/)[0]?.trim().replace(/[.;:,]+$/, '') ?? ''
    return clause ? `The agent names ${clause.length > 150 ? clause.slice(0, 149) + '…' : clause} as the cause.` : 'The agent named a cause.'
  }
  const name = prettyComponent(facts.component)
  const main = happened(name, facts)
  if (!symptomNode || symptomNode === facts.component) return `${main}.`
  const story = storyAt(replay, replay.steps.length, symptomNode)
  const who = prettyComponent(symptomNode)
  return story.dependsOn.has(facts.component) ? `${main}, and ${who}, which depends on it, ${withIt(symptomMetric)}.` : `${main}, around the time the alert fired on ${who}.`
}
/** The model's text with raw component names and six-decimal numbers made readable ("payforadoption_AWS::ECS::Container" and "0.167442" become "payforadoption container" and "0.17"). */
export function plainText(text: string): string {
  return text
    .replace(/[A-Za-z0-9@._\-/:]+_(?:AWS::[A-Za-z]+(?:::[A-Za-z]+)?|client|remote)\b/g, m => prettyComponent(m))
    .replace(/\b\d+\.\d{4,}\b/g, m => String(sig2(Number(m))))
    .replace(/\b(\d{2}:\d{2}):\d{2}Z\b/g, '$1 UTC')
    .replace(/\b(latency|duration|errors?)\.(p\d+|Average|Sum|Maximum|Minimum)\b/gi, '$1 ($2)')
}
/** How many distinct pieces of evidence the answer rests on (root cause, claims and hypotheses). */
export const evidenceCount = (answer: Answer | null | undefined): number => {
  if (!answer) return 0
  const s = new Set<string>()
  ;[...(answer.root_cause_evidence_ids ?? []), ...(answer.claims ?? []).flatMap(c => c.evidence_ids ?? []), ...(answer.hypotheses ?? []).flatMap(h => h.evidence_ids ?? [])].forEach(i => s.add(i))
  return s.size
}
