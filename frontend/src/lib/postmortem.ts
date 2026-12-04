/**
 * Postmortem draft, generated from saved data only (no model call). Every footnote maps to an evidence row that was
 * actually loaded for this case. Label text (the case's known answer) is never included.
 */
import type { Anomaly, DetectionResult, Evaluation, Evidence, Incident, Run } from './api'
import { datasetInfo, kindLabel, type CaseKind } from './cases'
import { fmtClock, fmtDate, listJoin } from './fmt'
import { CHECKS, checkResult, type Verdict } from './judge'
import type { Replay } from './replay'

export type Block = { type: 'p' | 'li' | 'todo' | 'quote' | 'note'; text: string }
export type PmSection = { id: string; title: string; blocks: Block[] }
export type PostmortemInput = {
  incident: Incident; kind: CaseKind; symptom: string; services: string[]; run: Run; replay: Replay
  /** Evidence rows by id (cited rows loaded from the API). */
  evidence: Record<string, Evidence>
  detection: DetectionResult | null; evaluation: Evaluation | null; verdict: Verdict
}
const t = (iso: string | null | undefined) => `${fmtClock(iso, true)} UTC`
const ms = (iso: string | null) => (iso ? Date.parse(iso) : NaN)

export function buildPostmortem(i: PostmortemInput): { sections: PmSection[]; markdown: string; unresolved: number } {
  const a = i.run.answer
  const resolved = (id: string) => !!i.evidence[id] && i.replay.footnoteOf.has(id)
  const marks = (ids: string[]) => [...new Set(ids)].filter(resolved).map(id => i.replay.footnoteOf.get(id) as number).sort((x, y) => x - y).map(n => `[${n}]`).join('')
  const citedAll = i.replay.cited
  const unresolved = citedAll.filter(id => !resolved(id)).length
  const signal = (i.detection?.anomalies ?? []).filter((x: Anomaly) => x.category !== 'change' && x.window_start)
  const diagnosed = a?.status === 'diagnosed' && !!a.root_cause

  const summary: Block[] = [
    { type: 'p', text: `Symptom: ${i.symptom}.` },
    { type: 'p', text: diagnosed ? `Root cause found by the investigator: ${a!.root_cause} ${marks(a!.root_cause_evidence_ids)}`.trim() : 'The investigator did not establish a root cause. It judged the evidence insufficient.' },
  ]

  const first = signal.length ? Math.min(...signal.map(x => ms(x.window_start))) : NaN
  const last = signal.length ? Math.max(...signal.map(x => ms(x.window_end ?? x.window_start))) : NaN
  const impact: Block[] = [
    { type: 'li', text: `Affected services: ${i.services.length ? listJoin(i.services) : 'none recorded'}.` },
    { type: 'li', text: Number.isFinite(first) ? `Time window: ${fmtDate(new Date(first).toISOString())}, from ${t(new Date(first).toISOString())} (first anomaly) to ${t(new Date(last).toISOString())} (last anomaly).` : 'Time window: no anomaly window was detected.' },
  ]

  type Row = { at: number; text: string }
  const rows: Row[] = []
  for (const x of signal.slice(0, 40)) rows.push({ at: ms(x.window_start), text: `${t(x.window_start)} · ${x.service ?? 'several services'}: ${x.summary}` })
  for (const id of citedAll) { const e = i.evidence[id]; if (e && resolved(id)) { const at = Date.parse(e.ts_utc ?? e.timestamp ?? ''); if (Number.isFinite(at)) rows.push({ at, text: `${t(e.ts_utc ?? e.timestamp)} · ${e.service}: “${e.message}” ${marks([id])}` }) } }
  rows.sort((x, y) => x.at - y.at)
  const timeline: Block[] = rows.length ? rows.slice(0, 16).map(r => ({ type: 'li' as const, text: r.text })) : [{ type: 'p', text: 'No timed anomalies or cited evidence to place on a timeline.' }]
  timeline.push({ type: 'note', text: 'Time order shows when things appeared. It does not show what caused what.' })

  const rootCause: Block[] = diagnosed ? [{ type: 'p', text: `${a!.root_cause} ${marks(a!.root_cause_evidence_ids)}`.trim() }] : [{ type: 'p', text: 'No root cause was established.' }]
  for (const c of a?.claims ?? []) rootCause.push({ type: 'li', text: `${c.text} ${marks(c.evidence_ids)}`.trim() })
  const sourceLines: Block[] = citedAll.filter(resolved).map(id => { const e = i.evidence[id]; return { type: 'quote' as const, text: `[${i.replay.footnoteOf.get(id)}] ${e.service}, ${t(e.ts_utc ?? e.timestamp)}: ${e.message}` } })

  const ruled: Block[] = (a?.hypotheses ?? []).filter(h => h.stance === 'rejected').map(h => ({ type: 'li' as const, text: `${h.statement} ${marks(h.evidence_ids)}`.trim() }))
  if (!ruled.length) ruled.push({ type: 'p', text: 'No alternative explanation was ruled out explicitly.' })

  const ev = i.evaluation
  const verification: Block[] = [{ type: 'li', text: `Independent referee: ${i.verdict.text}${i.verdict.score != null && i.verdict.kind !== 'proven' ? ` (score ${Math.round(i.verdict.score)}/100)` : ''}. The referee is deterministic code, not another AI.` }]
  if (ev) {
    const pass: string[] = [], fail: string[] = []
    for (const c of CHECKS) { const r = checkResult(ev.metrics.find(m => m.id === c.id)); if (r === 'pass') pass.push(c.title); if (r === 'fail') fail.push(c.title) }
    if (pass.length) verification.push({ type: 'li', text: `Checks passed: ${pass.join('; ')}.` })
    if (fail.length) verification.push({ type: 'li', text: `Checks failed: ${fail.join('; ')}.` })
    if (ev.verification_status === 'unverified') verification.push({ type: 'li', text: 'The root cause was not checked against a known answer for this case, so its accuracy is unverified.' })
  } else verification.push({ type: 'li', text: 'This run has not been checked by the referee yet.' })
  if (a) verification.push({ type: 'li', text: `Confidence of ${Math.round((a.confidence ?? 0) * 100)}% is the model’s own estimate and has not been verified.` })
  verification.push({ type: 'li', text: i.kind === 'real' ? `Data: real metrics. ${datasetInfo(i.incident).chip}.` : i.kind === 'training' ? 'Data: a synthetic training case, not production telemetry.' : 'Data: imported by the user.' })
  verification.push({ type: 'li', text: 'Time order and correlation are not causation.' })
  if (unresolved) verification.push({ type: 'li', text: `${unresolved} cited reference${unresolved === 1 ? '' : 's'} could not be matched to an evidence row and ${unresolved === 1 ? 'is' : 'are'} left out of this draft.` })

  const next: Block[] = (a?.next_checks ?? []).length ? a!.next_checks.map(text => ({ type: 'todo' as const, text })) : [{ type: 'p', text: 'The investigator suggested no further checks.' }]

  const provenance: Block[] = [
    { type: 'li', text: `Case source: ${kindLabel(i.kind, i.incident)}.` },
    { type: 'li', text: `Investigation run: ${i.run.id}, saved ${fmtDate(i.run.created_at)}.` },
    { type: 'li', text: `Model: ${i.run.model_id}. Investigator version: ${i.run.agent_config_version}.` },
    { type: 'li', text: ev ? `Referee version: ${ev.evaluator_version}, scoring rules ${ev.scoring_config_version}.` : 'Referee version: not judged.' },
  ]
  const sections: PmSection[] = [
    { id: 'summary', title: 'Summary', blocks: summary }, { id: 'impact', title: 'Impact', blocks: impact }, { id: 'timeline', title: 'Timeline (UTC)', blocks: timeline },
    { id: 'root-cause', title: 'Root cause', blocks: [...rootCause, ...sourceLines] }, { id: 'ruled-out', title: 'What was ruled out', blocks: ruled },
    { id: 'verification', title: 'Verification', blocks: verification }, { id: 'next', title: 'Next actions', blocks: next }, { id: 'provenance', title: 'Provenance', blocks: provenance },
  ]
  const md = [`# Postmortem draft: ${i.symptom}`, '', '> Draft generated from a saved investigation. It has not been reviewed by a person.', '']
  for (const s of sections) {
    md.push(`## ${s.title}`, '')
    let prev: Block['type'] | null = null
    for (const b of s.blocks) {
      const list = b.type === 'li' || b.type === 'todo'
      if (prev && !(list && (prev === 'li' || prev === 'todo')) && !(b.type === 'quote' && prev === 'quote')) md.push('')
      md.push(b.type === 'li' ? `- ${b.text}` : b.type === 'todo' ? `- [ ] ${b.text}` : b.type === 'quote' ? `> ${b.text}` : b.type === 'note' ? `*${b.text}*` : b.text)
      prev = b.type
    }
    md.push('')
  }
  return { sections, markdown: md.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n', unresolved }
}
export const postmortemFilename = (symptom: string) => `postmortem-${symptom.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'draft'}.md`
