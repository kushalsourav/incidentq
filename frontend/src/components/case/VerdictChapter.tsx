'use client'
import { Check, Scale } from 'lucide-react'
import { useState } from 'react'
import { DrawLine, FadeUp, FillBar, motion, Reveal, StaggerList, useReducedMotion } from '@/components/motion'
import { Badge, EmptyState, Skeleton } from '@/components/ui'
import { easeOut, palette } from '@/lib/theme'
import { EvidenceNote } from './EvidenceNote'
import { PostmortemActions } from './PostmortemActions'
import { useCase } from './CaseContext'

const sentences = (t: string) => t.split(/(?<=[.!?])\s+(?=[A-Z0-9])/).map(s => s.trim()).filter(Boolean)

function CheckBox({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  const reduce = useReducedMotion()
  return <button type="button" role="checkbox" aria-checked={checked} onClick={onChange} className="flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface-2">
    <span className={'mt-0.5 grid size-5 shrink-0 place-items-center rounded-md border transition-colors ' + (checked ? 'border-proof bg-proof-soft' : 'border-hairline bg-surface-2')}>
      {checked && <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><DrawLine d="M5 12.5l4.5 4.5L19 7.5" stroke={palette.proof} strokeWidth={3} duration={reduce ? 0 : 0.35} /></svg>}</span>
    <span className={'text-[14px] leading-snug transition-colors ' + (checked ? 'text-fg-3 line-through decoration-proof/60' : 'text-fg')}>{label}</span>
  </button>
}

export function VerdictChapter() {
  const { run, steps, evaluation } = useCase()
  const [done, setDone] = useState<Record<number, boolean>>({})
  if (!run) return <EmptyState icon={<Scale size={22} />} title="No verdict yet">There is no saved investigation for this case, so there is nothing to conclude.</EmptyState>
  if (steps.status === 'loading') return <Skeleton className="h-48 w-full" />
  const a = run.answer
  if (!a) return <EmptyState icon={<Scale size={22} />} title={run.status === 'limit_reached' ? 'The investigator ran out of steps' : 'This run did not reach an answer'}>
    {run.status === 'limit_reached' ? 'It stopped before it could name a cause, so there is no verdict to read.' : (run.failure_reason ?? 'No answer was saved.')}</EmptyState>

  const diagnosed = a.status === 'diagnosed' && !!a.root_cause
  const lines = diagnosed ? sentences(a.root_cause as string) : []
  const rawUnsupported = evaluation.data?.metrics.find(m => m.id === 'unsupported_claim_rate')?.details?.unsupported
  const unsupported = new Set(Array.isArray(rawUnsupported) ? (rawUnsupported as string[]) : [])
  const established = a.claims.map((c, i) => ({ c, i })).filter(x => !unsupported.has(`claim:${x.i}`))
  const withoutEvidence = a.claims.map((c, i) => ({ c, i })).filter(x => unsupported.has(`claim:${x.i}`))
  const ruledOut = a.hypotheses.filter(h => h.stance === 'rejected' && h.evidence_ids.length > 0)
  const stillOpen = a.hypotheses.filter(h => h.stance === 'unresolved' || (h.stance === 'rejected' && h.evidence_ids.length === 0) || (!diagnosed && h.stance === 'supported'))
  const conf = Math.max(0, Math.min(1, a.confidence ?? 0))
  const statementIds = [...new Set(established.flatMap(x => x.c.evidence_ids))].slice(0, 4)

  return <div className="space-y-12">
    <div>
      {diagnosed ? <div data-tour="verdict" className="max-w-[980px] space-y-1 font-display text-[clamp(30px,3.6vw,40px)] leading-[1.18] text-fg">
        {lines.map((l, i) => <Reveal key={i} delay={i * 0.35} y={14}><span><span className={unsupported.has('root_cause') ? 'text-fg-3 line-through decoration-danger' : ''}>{l}</span>{i === lines.length - 1 && unsupported.has('root_cause') && <Badge tone="danger" className="ml-2 align-middle">No evidence</Badge>}{i === lines.length - 1 && a.root_cause_evidence_ids.map((id, k) => <EvidenceNote key={id} id={id} delay={0.5 + k * 0.1} />)}</span></Reveal>)}
      </div> : <div data-tour="verdict" className="max-w-[980px] space-y-3">
        <Reveal><p className="m-0 font-display text-[clamp(30px,3.6vw,40px)] leading-[1.18]">{a.summary || 'The investigator found the evidence too thin to name a cause.'}{statementIds.map((id, k) => <EvidenceNote key={id} id={id} delay={0.5 + k * 0.1} />)}</p></Reveal>
        <Reveal delay={0.3}><p className="m-0 text-[15px] text-fg-2">It named no cause. That is the answer the investigator gave, not a gap in this page.</p></Reveal>
      </div>}
      {diagnosed && a.summary && <FadeUp delay={0.3}><p className="mt-5 max-w-[860px] text-[15px] leading-relaxed text-fg-2">{a.summary}</p></FadeUp>}
    </div>

    {established.length > 0 && <div>
      <h3 className="mb-3 text-xs uppercase tracking-[.18em] text-fg-3">{diagnosed ? 'Why we believe this' : 'What it established'}</h3>
      <StaggerList as="ol" className="m-0 max-w-[900px] list-none space-y-3 p-0" gap={0.14}>
        {established.map(({ c }, n) => <div key={n} className="flex gap-3 rounded-xl border border-hairline bg-surface-1 px-4 py-3 shadow-edge">
          <span className="font-mono text-[13px] text-claim">{n + 1}.</span>
          <p className="m-0 text-[15px] leading-relaxed text-fg">{c.text}{c.evidence_ids.map(id => <EvidenceNote key={id} id={id} />)}</p></div>)}
      </StaggerList>
    </div>}

    {withoutEvidence.length > 0 && <div>
      <h3 className="mb-3 text-xs uppercase tracking-[.18em] text-danger">What it said without evidence</h3>
      <div className="max-w-[900px] space-y-3">{withoutEvidence.map(({ c }, n) => <Reveal key={n} delay={n * 0.15}><div className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3">
        <p className="m-0 text-[15px] leading-relaxed text-fg-3 line-through decoration-danger">{c.text}</p><Badge tone="danger" className="mt-2">No evidence</Badge></div></Reveal>)}</div>
    </div>}

    {stillOpen.length > 0 && <div>
      <h3 className="mb-3 text-xs uppercase tracking-[.18em] text-fg-3">Still open</h3>
      <div className="max-w-[900px] space-y-3">{stillOpen.map((h, i) => <Reveal key={i} delay={i * 0.12}><div className="rounded-xl border border-dashed border-hairline px-4 py-3 text-[15px] text-fg-2">{h.statement}{h.evidence_ids.map(id => <EvidenceNote key={id} id={id} />)}</div></Reveal>)}</div>
    </div>}

    {ruledOut.length > 0 && <div>
      <h3 className="mb-3 text-xs uppercase tracking-[.18em] text-fg-3">Ruled out</h3>
      <div className="max-w-[900px] space-y-3">
        {ruledOut.map((h, i) => <Reveal key={i} delay={i * 0.2}><div className="rounded-xl border border-hairline bg-surface-1 px-4 py-3 shadow-edge">
          <p className="relative m-0 inline text-[15px] leading-relaxed text-fg-2">
            <span>{h.statement}</span>
            <motion.span aria-hidden className="absolute left-0 right-0 top-1/2 h-px origin-left bg-danger" initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }} transition={{ delay: 0.7 + i * 0.2, duration: 0.6, ease: easeOut }} />
          </p>
          <span className="ml-2 text-xs text-danger">ruled out by</span>{h.evidence_ids.map(id => <EvidenceNote key={id} id={id} />)}
        </div></Reveal>)}
      </div>
    </div>}

    <div className="grid max-w-[900px] grid-cols-2 gap-8 max-[760px]:grid-cols-1">
      <div>
        <h3 className="mb-2 text-xs uppercase tracking-[.18em] text-fg-3">How sure it is</h3>
        <div className="flex items-baseline gap-3"><span className="font-display text-[44px] leading-none">{Math.round(conf * 100)}%</span><span className="text-[13px] text-fg-3">Model&apos;s own estimate (not verified)</span></div>
        <FillBar value={conf} tone="claim" className="mt-3" height={6} />
      </div>
      {a.next_checks.length > 0 && <div>
        <h3 className="mb-2 text-xs uppercase tracking-[.18em] text-fg-3">Next checks</h3>
        <div className="space-y-0.5">{a.next_checks.map((c, i) => <CheckBox key={i} label={c} checked={!!done[i]} onChange={() => setDone(d => ({ ...d, [i]: !d[i] }))} />)}</div>
        {Object.values(done).filter(Boolean).length === a.next_checks.length && <p className="mt-2 flex items-center gap-1.5 text-[13px] text-proof"><Check size={14} /> All checks ticked off. This list is only on your screen and is not saved.</p>}
      </div>}
    </div>

    <PostmortemActions />
  </div>
}
