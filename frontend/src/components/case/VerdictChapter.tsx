'use client'
import { useMemo, useState, type ReactNode } from 'react'
import { FadeUp, Reveal, StaggerList } from '@/components/motion'
import { Badge, Card, CardHeader, Checkbox, EmptyState, LinearProgress, ListItem, Skeleton, Verdict } from '@/components/ui'
import { Scale } from '@/components/ui/icons'
import { verdictOf } from '@/lib/judge'
import { EvidenceNote } from './EvidenceNote'
import { PostmortemActions } from './PostmortemActions'
import { ProofChain } from './ProofChain'
import { RepairPreview } from '@/components/repair/RepairPreview'
import { useRepairPlan } from '@/components/repair/useRepairPlan'
import { useCase } from './CaseContext'
import { NextSteps } from './NextSteps'
import { OfficialReportCard } from './OfficialReportCard'
import { useStory } from './useStory'
import { isPublicOutage, outageVerdict } from '@/lib/outage'

const sentences = (t: string) => t.split(/(?<=[.!?])\s+(?=[A-Z0-9])/).map(s => s.trim()).filter(Boolean)
const notes = (ids: string[]) => <span className="inline-flex flex-wrap">{ids.map(id => <EvidenceNote key={id} id={id} />)}</span>

function Section({ title, supporting, tone, children }: { title: string; supporting?: string; tone?: 'error'; children: ReactNode }) {
  return <Reveal><Card variant="outlined" className="!p-0"><div className="px-4 pt-4"><CardHeader title={<span className={tone === 'error' ? 'text-error' : ''}>{title}</span>} supporting={supporting} /></div><div className="mt-2 pb-2">{children}</div></Card></Reveal>
}

export function VerdictChapter() {
  const { incident, run, steps, evaluation, scoring } = useCase()
  const [done, setDone] = useState<Record<number, boolean>>({})
  const repairPlan = useRepairPlan(incident.id, run?.id)
  const outage = isPublicOutage(incident)
  const { story } = useStory(incident.id)
  const ownData = incident.source_kind === 'user-upload' || outage
  const own = outageVerdict(run, evaluation.data)
  const verdict = useMemo(() => verdictOf(run, evaluation.data, scoring), [run, evaluation.data, scoring])
  if (!run) return <EmptyState icon={<Scale size={28} />} title="No verdict yet">There is no saved investigation for this case, so there is nothing to conclude.</EmptyState>
  if (steps.status === 'loading') return <Skeleton className="h-48 w-full" />
  const a = run.answer
  if (!a) return <EmptyState icon={<Scale size={28} />} title={run.status === 'limit_reached' ? 'The investigator ran out of steps' : 'This run did not reach an answer'}>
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

  return <div className="space-y-6">
    <div className="flex flex-wrap items-center gap-3">{outage && own ? <Verdict kind={own.kind} size="lg">{own.text}</Verdict> : <Verdict kind={verdict.kind} size="lg" tone={verdict.tone}>{verdict.text}</Verdict>}
      {verdict.failedChecks.length > 0 && verdict.kind === 'proven' && <span className="text-body-m text-warning">Failed check: {verdict.failedChecks.join('; ')}.</span>}</div>

    <div data-tour="verdict" className="max-w-[980px]">
      {diagnosed ? <div className="space-y-1 text-headline-s text-on-surface">
        {lines.map((l, i) => <Reveal key={i} delay={i * 0.2} y={8}><span><span className={unsupported.has('root_cause') ? 'text-on-surface-variant line-through decoration-error' : ''}>{l}</span>
          {i === lines.length - 1 && unsupported.has('root_cause') && <Badge tone="error" className="ml-2 align-middle">No evidence</Badge>}{i === lines.length - 1 && notes(a.root_cause_evidence_ids)}</span></Reveal>)}</div>
        : <div className="space-y-2"><Reveal><p className="m-0 text-headline-s text-on-surface">{a.summary || 'The investigator found the evidence too thin to name a cause.'}{notes(statementIds)}</p></Reveal>
          <p className="m-0 text-body-m text-on-surface-variant">It named no cause. That is the answer the investigator gave, not a gap in this page.</p></div>}
      {diagnosed && a.summary && <FadeUp delay={0.2}><p className="mb-0 mt-4 text-body-l text-on-surface-variant">{a.summary}</p></FadeUp>}
    </div>

    {steps.data && <Section title="The proof chain" supporting="From the raw data, through what the investigator opened, to each claim and the verdict."><div className="px-4 pb-2">
      <ProofChain incident={incident} run={run} steps={steps.data} evaluation={evaluation.data} verdictText={verdict.text} verdictKind={verdict.kind} verdictTone={verdict.tone} /></div></Section>}
    {established.length > 0 && <Section title={outage ? 'Proven by the provider\u2019s own updates' : diagnosed ? 'Why we believe this' : 'What it established'} supporting={outage ? 'Each claim cites an update the investigator opened. That shows the provider said it, not that the provider is right.' : 'Claims that cite evidence the investigator opened.'}>
      <StaggerList as="ol" className="m-0 list-none p-0" gap={0.08}>{established.map(({ c }, n) => <ListItem key={n} lines={1} leading={<span className="text-label-l">{n + 1}</span>} headline={<span className="text-body-m">{c.text}{notes(c.evidence_ids)}</span>} />)}</StaggerList></Section>}
    {withoutEvidence.length > 0 && <Section title={outage ? 'Stated without a source' : 'What it said without evidence'} tone="error" supporting="The referee found no valid citation behind these.">
      {withoutEvidence.map(({ c }, n) => <ListItem key={n} lines={1} leading={<Badge tone="error">No evidence</Badge>} headline={<span className="text-body-m text-on-surface-variant line-through decoration-error">{c.text}</span>} />)}</Section>}
    {stillOpen.length > 0 && <Section title={outage ? 'Still unknown' : 'Still open'} supporting="Neither proven nor ruled out.">
      {stillOpen.map((h, i) => <ListItem key={i} lines={1} headline={<span className="text-body-m">{h.statement}{notes(h.evidence_ids)}</span>} />)}</Section>}
    {ruledOut.length > 0 && <Section title="Ruled out" supporting="Rejected, with the evidence that contradicts them.">
      {ruledOut.map((h, i) => <ListItem key={i} lines={1} leading={<span className="material-symbols-rounded text-on-surface-variant" style={{ fontSize: 20 }}>block</span>} headline={<span className="text-body-m text-on-surface-variant line-through decoration-outline">{h.statement}{notes(h.evidence_ids)}</span>} />)}</Section>}

    <div className="grid grid-cols-1 gap-6 min-[840px]:grid-cols-2">
      <Card variant="outlined"><CardHeader title="How sure it is" supporting="Model's own estimate (not verified)" />
        <div className="mt-4 flex items-center gap-4"><span className="text-headline-s tabular-nums text-on-surface">{Math.round(conf * 100)}%</span><LinearProgress value={conf} tone="tertiary" label="Model's own estimate" className="flex-1" /></div></Card>
      {a.next_checks.length > 0 && <Card variant="outlined" className="!p-0"><div className="px-4 pt-4"><CardHeader title="Next checks" supporting="Ticks stay on your screen only." /></div>
        <div className="p-2">{a.next_checks.map((c, i) => <Checkbox key={i} label={c} checked={!!done[i]} onChange={() => setDone(d => ({ ...d, [i]: !d[i] }))} />)}</div></Card>}
    </div>

    {outage ? <Reveal><NextSteps story={story} /></Reveal>
      : <Section title={incident.source_kind === 'user-upload' ? 'Repair suggestion' : 'If the repair is applied'} supporting={incident.source_kind === 'user-upload' ? 'Only a proven cause gets a suggestion, and only the cheapest action that can be undone. IncidentIQ never changes your systems.' : 'Only a proven cause can be repaired, and only with the cheapest action that can be undone.'}><div className="px-4 pb-2">
        <RepairPreview plan={repairPlan.data?.plan ? (incident.source_kind === 'user-upload' ? { ...repairPlan.data.plan, label: 'A suggestion only: nothing is executed, and no recovery is claimed.' } : repairPlan.data.plan) : null} explanation={repairPlan.data?.explanation ?? null} emptyText={repairPlan.loading ? 'Reading the repair plan…' : 'Repair planning not run yet.'} /></div></Section>}
    {ownData && <Reveal><OfficialReportCard /></Reveal>}
    <PostmortemActions />
  </div>
}
