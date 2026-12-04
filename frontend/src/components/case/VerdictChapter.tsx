'use client'
import { useMemo, useState, type ReactNode } from 'react'
import { useApp } from '@/components/AppProvider'
import { postJson } from '@/lib/api'
import { motion, useReducedMotion } from '@/components/motion'
import { Badge, Card, CardHeader, Checkbox, EmptyState, ListItem, Skeleton, Verdict } from '@/components/ui'
import { Icon, Scale } from '@/components/ui/icons'
import { verdictOf } from '@/lib/judge'
import { verdictMeta } from '@/components/ui'
import { answerHeadline, causeFacts, evidenceCount, plainText } from '@/lib/headline'
import { dur, ease } from '@/lib/theme'
import type { OutcomeKind } from '@/lib/outcome'
import { ProofChart } from './ProofChart'
import { EvidenceNote } from './EvidenceNote'
import { PostmortemActions } from './PostmortemActions'
import { ProofChain } from './ProofChain'
import { RepairPreview } from '@/components/repair/RepairPreview'
import { useRepairPlan } from '@/components/repair/useRepairPlan'
import { useCase } from './CaseContext'
import { ConfirmCause, LearnsFromThis } from './ConfirmCause'
import { CrossExamination } from './CrossExamination'
import { CHECKS } from '@/lib/judge'
import { NextSteps } from './NextSteps'
import { OfficialReportCard } from './OfficialReportCard'
import { useStory } from './useStory'
import { isPublicOutage, outageVerdict } from '@/lib/outage'

const sentences = (t: string) => t.split(/(?<=[.!?])\s+(?=[A-Z0-9])/).map(s => s.trim()).filter(Boolean)
const notes = (ids: string[]) => <span className="inline-flex flex-wrap">{ids.map(id => <EvidenceNote key={id} id={id} />)}</span>

/** Content is on the page from the first render. The entrance only fades it in on mount (no waiting to scroll into view), so nothing is ever an empty block. */
function Fade({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  const reduce = useReducedMotion()
  return <motion.div className={className} initial={reduce ? false : { opacity: 0.001, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.medium2, delay: Math.min(delay, 0.4), ease: ease.decelerate }}>{children}</motion.div>
}
function Section({ title, supporting, tone, children, delay }: { title: string; supporting?: string; tone?: 'error'; children: ReactNode; delay?: number }) {
  return <Fade delay={delay}><Card variant="outlined" className="!p-0"><div className="px-4 pt-4"><CardHeader title={<span className={tone === 'error' ? 'text-error' : ''}>{title}</span>} supporting={supporting} /></div><div className="mt-2 pb-2">{children}</div></Card></Fade>
}
/** The cause chip says one thing about the cause; whether every statement had evidence is a separate note. */
const CAUSE_WORD: Record<OutcomeKind, string> = { proven: 'Proven', declined: 'Correctly declined', nocause: 'Not enough evidence', wrong: 'Wrong', guessing: 'Not proven', ranout: 'Stopped without an answer', unscored: 'Not checked yet', undetermined: 'Not enough evidence', pending: 'Not investigated' }
/** Shown when the verdict on screen was made by an older referee than the one in use now (for example before graph-edge citations counted). One click scores the run again; the old verdict stays on record. */
function StaleVerdict({ runId, version }: { runId: string; version: string }) {
  const { refresh } = useCase()
  const { health } = useApp()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!health || health.read_only || !health.evaluator_version || health.evaluator_version === version) return null
  const go = async () => { setBusy(true); setError(''); try { await postJson(`/api/investigations/${encodeURIComponent(runId)}/evaluations`, {}); refresh() } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false) } }
  return <Fade><div className="flex flex-wrap items-center gap-3 rounded-md bg-surface-container px-4 py-3 text-body-m text-on-surface-variant">
    <Icon name="update" size={20} />This verdict was made by an older version of the referee. Scoring it again applies today&rsquo;s rules; the old verdict stays on record.
    <button type="button" disabled={busy} onClick={() => void go()} className="state-layer rounded-full border border-outline px-4 py-1 text-label-l text-primary disabled:opacity-40">{busy ? 'Scoring\u2026' : 'Score again with the current referee'}</button>
    {error && <span role="alert" className="text-error">{error}</span>}</div></Fade>
}
export function VerdictChapter() {
  const { incident, summary, run, steps, replay, evaluation, scoring } = useCase()
  const [done, setDone] = useState<Record<number, boolean>>({})
  const [showMore, setShowMore] = useState(false)
  const repairPlan = useRepairPlan(incident.id, run?.id)
  const outage = isPublicOutage(incident)
  const { story } = useStory(incident.id)
  const ownData = incident.source_kind === 'user-upload' || outage
  const own = outageVerdict(run, evaluation.data)
  const verdict = useMemo(() => verdictOf(run, evaluation.data, scoring), [run, evaluation.data, scoring])
  const facts = useMemo(() => causeFacts(run?.answer, replay), [run, replay])
  const headline = useMemo(() => answerHeadline(run?.answer, replay, summary.symptomNode, summary.symptomMetric), [run, replay, summary.symptomNode, summary.symptomMetric])
  if (!run) return <EmptyState icon={<Scale size={28} />} title="No verdict yet">There is no saved investigation for this case, so there is nothing to conclude.</EmptyState>
  if (steps.status === 'loading') return <Skeleton className="h-48 w-full" />
  const a = run.answer
  if (!a) return <EmptyState icon={<Scale size={28} />} title={run.status === 'limit_reached' ? 'Stopped without an answer: it used all its lookups' : 'This run did not reach an answer'}>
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
  const noEvidence = withoutEvidence.length + (unsupported.has('root_cause') ? 1 : 0)
  const basis = evidenceCount(a)
  const allIds = [...new Set([...(a.root_cause_evidence_ids ?? []), ...a.claims.flatMap(c => c.evidence_ids), ...a.hypotheses.flatMap(h => h.evidence_ids)])]
  const shownClaims = showMore ? established : established.slice(0, 4)
  const referee = evaluation.data ? `${verdictMeta(verdict.kind).word}${verdict.score != null ? `, score ${Math.round(verdict.score)} of 100` : ''}` : 'not checked by the referee yet'
  return <div className="space-y-6">
    <Fade><div className="flex flex-wrap items-center gap-3">
      {outage && own ? <Verdict kind={own.kind} size="lg">{own.text}</Verdict> : <Verdict kind={verdict.kind} size="lg">Cause: {CAUSE_WORD[verdict.kind]}</Verdict>}
      {noEvidence > 0 && <span className="inline-flex items-center gap-2 rounded-md bg-warning-container px-3 py-2 text-label-l text-on-warning-container"><Icon name="rule" size={20} />{noEvidence === 1 ? '1 statement had no evidence behind it' : `${noEvidence} statements had no evidence behind them`}: see below</span>}</div></Fade>
    {evaluation.data && run && <StaleVerdict runId={run.id} version={evaluation.data.evaluator_version} />}
    <div data-tour="verdict" className="max-w-[980px] space-y-3">
      {diagnosed ? (outage ? <div className="space-y-1 text-headline-s text-on-surface">
        {lines.map((l, i) => <Fade key={i} delay={i * 0.15}><span><span className={unsupported.has('root_cause') ? 'text-on-surface-variant line-through decoration-error' : ''}>{plainText(l)}</span>
          {i === lines.length - 1 && unsupported.has('root_cause') && <Badge tone="error" className="ml-2 align-middle">No evidence</Badge>}{i === lines.length - 1 && notes(a.root_cause_evidence_ids.slice(0, 1))}</span></Fade>)}</div>
        : <Fade><p className="m-0 text-headline-s text-on-surface">{headline}{unsupported.has('root_cause') && <Badge tone="error" className="ml-2 align-middle">No evidence</Badge>}</p></Fade>)
        : <div className="space-y-2"><Fade><p className="m-0 text-headline-s text-on-surface">{outage ? (plainText(a.summary) || 'The investigator found the evidence too thin to name a cause.') : headline}{notes(statementIds.slice(0, 1))}</p></Fade>
          <p className="m-0 text-body-m text-on-surface-variant">It named no cause. That is the answer the investigator gave, not a gap in this page.</p></div>}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body-m">
        {basis > 0 && <details className="group"><summary className="cursor-pointer list-none text-primary underline-offset-2 hover:underline">Based on {basis} {basis === 1 ? 'piece' : 'pieces'} of evidence</summary>
          <div className="mt-2 flex flex-wrap gap-1">{notes(allIds)}</div></details>}
        <details><summary className="cursor-pointer list-none text-primary underline-offset-2 hover:underline">The agent&apos;s own words</summary>
          <div className="mt-2 space-y-2 rounded-md bg-surface-container p-3 text-body-m text-on-surface-variant"><p className="m-0">{a.root_cause ? plainText(a.root_cause) : 'It named no cause.'}</p>{a.summary && <p className="m-0">{plainText(a.summary)}</p>}
            <p className="m-0 text-body-s">Written by the model, shown with long numbers rounded and component names made readable.</p></div></details>
      </div>
    </div>
    {!outage && <Fade delay={0.1}><ProofChart incidentId={incident.id} facts={facts} symptomNode={summary.symptomNode} alertMessage={summary.alertRow?.message ?? null} alertAt={summary.symptomAt} /></Fade>}
    {established.length > 0 && <Section title={outage ? 'Proven by the provider\u2019s own updates' : diagnosed ? 'Why we believe this' : 'What it established'} supporting={outage ? 'Each claim cites an update the investigator opened. That shows the provider said it, not that the provider is right.' : 'Claims that cite evidence the investigator read.'} delay={0.15}>
      <ol className="m-0 list-none p-0">{shownClaims.map(({ c }, n) => <ListItem key={n} lines={2} leading={<span className="text-label-l">{n + 1}</span>} headline={<span className="text-body-m">{plainText(c.text)}{notes(c.evidence_ids.slice(0, 1))}{c.evidence_ids.length > 1 && <span className="ml-1 text-label-m text-on-surface-variant">+{c.evidence_ids.length - 1} more</span>}</span>} />)}</ol>
      {established.length > 4 && <div className="px-4 pt-1"><button type="button" className="state-layer rounded-sm px-2 py-1 text-label-l text-primary" onClick={() => setShowMore(m => !m)}>{showMore ? 'Show fewer' : `Show ${established.length - 4} more`}</button></div>}</Section>}
    {ruledOut.length > 0 && <Section title="Ruled out" supporting="Rejected, with the evidence that contradicts them." delay={0.2}>
      {ruledOut.slice(0, 4).map((h, i) => <ListItem key={i} lines={2} leading={<span className="material-symbols-rounded text-on-surface-variant" style={{ fontSize: 20 }}>block</span>} headline={<span className="text-body-m text-on-surface-variant line-through decoration-outline">{plainText(h.statement)}{notes(h.evidence_ids.slice(0, 1))}</span>} />)}</Section>}
    {withoutEvidence.length > 0 && <Section title={outage ? 'Stated without a source' : 'Statement without evidence'} tone="error" supporting="The referee found no valid citation behind these." delay={0.25}>
      {withoutEvidence.map(({ c }, n) => <ListItem key={n} lines={2} leading={<Badge tone="error">No evidence</Badge>} headline={<span className="text-body-m text-on-surface-variant line-through decoration-error">{plainText(c.text)}</span>} />)}</Section>}
    {stillOpen.length > 0 && <Section title={outage ? 'Still unknown' : 'Still open'} supporting="Neither proven nor ruled out." delay={0.3}>
      {stillOpen.slice(0, 4).map((h, i) => <ListItem key={i} lines={2} headline={<span className="text-body-m">{plainText(h.statement)}{notes(h.evidence_ids.slice(0, 1))}</span>} />)}</Section>}
    <div className="grid grid-cols-1 gap-6 min-[840px]:grid-cols-2">
      <Fade delay={0.2}><Card variant="outlined" className="h-full"><CardHeader title="How sure" supporting="The referee checked the answer against the evidence" />
        <p className="m-0 mt-3 text-title-m text-on-surface">The referee: {referee}</p>
        <p className="m-0 mt-2 text-body-s text-on-surface-variant">The agent said it was {Math.round(conf * 100)}% sure. That is the model&apos;s own estimate, not something the referee verified.</p></Card></Fade>
      {a.next_checks.length > 0 && <Fade delay={0.25}><Card variant="outlined" className="!p-0"><div className="px-4 pt-4"><CardHeader title="Next checks" supporting="Ticks stay on your screen only." /></div>
        <div className="p-2">{a.next_checks.map((c, i) => <Checkbox key={i} label={plainText(c)} checked={!!done[i]} onChange={() => setDone(d => ({ ...d, [i]: !d[i] }))} />)}</div></Card></Fade>}
    </div>
    {steps.data && <Fade delay={0.3}><details className="rounded-md border border-outline-variant bg-surface px-4 py-2">
      <summary className="cursor-pointer text-title-s text-on-surface">How the evidence flows</summary>
      <p className="mt-2 text-body-s text-on-surface-variant">From the raw data, through what the investigator opened, to each claim and the verdict.</p>
      <div className="pb-2"><ProofChain incident={incident} run={run} steps={steps.data} evaluation={evaluation.data} verdictText={verdict.text} verdictKind={verdict.kind} verdictTone={verdict.tone} /></div></details></Fade>}
    {outage ? <Fade><NextSteps story={story} /></Fade>
      : <Section title={incident.source_kind === 'user-upload' ? 'Repair suggestion' : 'If the repair is applied'} supporting={incident.source_kind === 'user-upload' ? 'Only a proven cause gets a suggestion, and only the cheapest action that can be undone. IncidentIQ never changes your systems.' : 'Only a proven cause can be repaired, and only with the cheapest action that can be undone.'}><div className="px-4 pb-2">
        <RepairPreview plan={repairPlan.data?.plan ? (incident.source_kind === 'user-upload' ? { ...repairPlan.data.plan, label: 'A suggestion only: nothing is executed, and no recovery is claimed.' } : repairPlan.data.plan) : null} explanation={repairPlan.data?.explanation ?? null} emptyText={repairPlan.loading ? 'Reading the repair plan…' : 'Repair planning not run yet.'} /></div></Section>}
    <Fade delay={0.1}><details className="rounded-md border border-outline-variant bg-surface px-4 py-2">
      <summary className="cursor-pointer text-title-s text-on-surface">The referee&rsquo;s {CHECKS.length} checks</summary>
      <p className="mt-2 text-body-s text-on-surface-variant">Plain code, no AI. Each check tests one thing about the answer against the evidence, and the score is the sum.</p>
      <div className="pb-2"><CrossExamination /></div></details></Fade>
    <Fade><LearnsFromThis /></Fade>
    <Fade><ConfirmCause /></Fade>
    {ownData && <Fade><OfficialReportCard /></Fade>}
    <PostmortemActions />
  </div>
}
