'use client'
import { useMemo, type ReactNode } from 'react'
import { motion, useReducedMotion } from '@/components/motion'
import { Skeleton, Verdict } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { fmtWhen } from '@/lib/fmt'
import { verdictOf } from '@/lib/judge'
import { isPublicOutage, outageVerdict } from '@/lib/outage'
import { dur, ease } from '@/lib/theme'
import { InvestigateCard } from './InvestigateCard'
import { useCase } from './CaseContext'

function Box({ n, icon, title, children, delay }: { n: number; icon: string; title: string; children: ReactNode; delay: number }) {
  const reduce = useReducedMotion()
  return <motion.section aria-labelledby={`glance-${n}`} initial={reduce ? false : { opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay, duration: dur.medium3, ease: ease.decelerate }}
    className="flex min-w-0 flex-col gap-2 rounded-md bg-surface-container-low p-4 elev-1">
    <div className="flex items-center gap-2 text-label-l text-primary"><Icon name={icon} size={20} /><h2 id={`glance-${n}`} className="m-0 text-label-l">{title}</h2></div>
    {children}
  </motion.section>
}
const Arrow = ({ delay }: { delay: number }) => {
  const reduce = useReducedMotion()
  return <motion.div aria-hidden initial={reduce ? false : { opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay, duration: dur.medium1, ease: ease.emphasized }} className="grid place-items-center text-outline">
    <span className="max-[839px]:hidden"><Icon name="arrow_forward" /></span><span className="min-[840px]:hidden"><Icon name="arrow_downward" size={20} /></span></motion.div>
}
const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '\u2026' : t)

/** The top of every case: what happened, what the AI said, what the referee found. */
export function Glance() {
  const { incident, summary, run, steps, evaluation, scoring } = useCase()
  const verdict = useMemo(() => verdictOf(run, evaluation.data, scoring), [run, evaluation.data, scoring])
  const outage = isPublicOutage(incident)
  const own = outageVerdict(run, evaluation.data)
  const a = run?.answer ?? null
  const source = (incident.provenance as { source_name?: string } | undefined)?.source_name
  const verified = evaluation.data?.verification_status === 'verified'
  return <div className="mb-8 grid grid-cols-1 items-stretch gap-3 min-[840px]:grid-cols-[1fr_auto_1fr_auto_1fr] min-[840px]:gap-4" aria-label="At a glance">
    <Box n={1} icon="crisis_alert" title="What happened" delay={0}>
      <p className="m-0 text-title-m text-on-surface">{summary.symptom}</p>
      <p className="m-0 text-body-m text-on-surface-variant">{summary.start ? `From ${fmtWhen(summary.start)}.` : ''}{outage && source ? ` As reported by ${source}.` : summary.services.length ? ` ${summary.services.slice(0, 3).join(', ')}${summary.services.length > 3 ? ' and more' : ''}.` : ''}</p>
    </Box>
    <Arrow delay={0.25} />
    <Box n={2} icon="smart_toy" title="What the AI said" delay={0.15}>
      {!run ? <InvestigateCard />
        : steps.status === 'loading' && !a ? <Skeleton className="h-16 w-full" />
        : !a ? <p className="m-0 text-body-m text-on-surface">The investigation ended without an answer{run.failure_reason ? `: ${run.failure_reason.replace(/_/g, ' ')}` : ''}.</p>
        : a.status === 'diagnosed' && a.root_cause ? <><p className="m-0 text-body-l text-on-surface">{clip(a.root_cause, 260)}</p>
          <p className="m-0 text-label-m text-on-surface-variant">The model rates its own confidence at {Math.round((a.confidence ?? 0) * 100)}%. That is its own estimate, not a check.</p></>
        : <p className="m-0 text-body-l text-on-surface">{clip(a.summary || 'It said the evidence was not enough to name a cause.', 260)}</p>}
    </Box>
    <Arrow delay={0.4} />
    <Box n={3} icon="gavel" title="What the referee found" delay={0.3}>
      {!run ? <p className="m-0 text-body-m text-on-surface-variant">Nothing to check until the investigation has an answer.</p>
        : evaluation.status === 'loading' ? <Skeleton className="h-16 w-full" />
        : !evaluation.data ? <p className="m-0 text-body-m text-on-surface-variant">{a ? 'The referee has not checked this answer yet.' : 'There was no answer to judge.'}</p>
        : <><div><Verdict kind={verified || !own ? verdict.kind : own.kind} tone={verified || !own ? verdict.tone : undefined}>{verified || !own ? verdict.text : own.text}</Verdict></div>
          <p className="m-0 text-body-m text-on-surface-variant">
            {verified ? (outage ? 'Checked against the official report you added.' : 'Checked against a known cause.')
              : outage ? 'Each claim was checked against the updates it cites. Whether the cause is right is graded only once the official report is added.'
              : 'No known cause exists for this case, so the referee checked the evidence behind each claim, not whether the cause is right.'}</p></>}
    </Box>
  </div>
}
