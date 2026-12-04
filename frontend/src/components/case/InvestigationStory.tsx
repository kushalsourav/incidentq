'use client'
import { useMemo, useState } from 'react'
import { AnimatePresence, motion, Typewriter, useReducedMotion } from '@/components/motion'
import { Card, Chip } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { prettyComponent } from '@/lib/cases'
import { foundOf, narrateNow, type Found, type Spark, type Story } from '@/lib/investigation'
import type { ReplayStep } from '@/lib/replay'
import { plural } from '@/lib/fmt'
import { fmtValue } from '@/lib/symptom'
import { dur, ease } from '@/lib/theme'
const Eyebrow = ({ children }: { children: string }) => <div className="text-label-m uppercase tracking-wide text-primary">{children}</div>
/** NOW: one plain sentence for what the agent is doing and why, and its own words when the run kept them. */
export function NowBlock({ step, universe, finished, outcome = 'answered' }: { step: ReplayStep | null; universe: number | null; finished: boolean; outcome?: string }) {
  const reduce = useReducedMotion()
  const text = finished ? (outcome === 'answered' ? 'The agent has finished and written its conclusion.' : outcome === 'limit' ? 'Stopped without an answer: it used all its lookups.' : 'The agent stopped without a conclusion.') : step ? narrateNow(step, universe) : 'Press play. The agent starts from the alert and works out which component to look at, one tool at a time.'
  return <Card variant="filled" className="space-y-1" aria-label="Now">
    <Eyebrow>Now</Eyebrow>
    <p className="m-0 min-h-[3.5rem] text-title-m text-on-surface" aria-live="polite">{step && !finished && !reduce ? <Typewriter key={step.ordinal} text={text} speed={10} /> : text}</p>
    {step?.reason && !finished && <p className="m-0 text-body-s italic text-on-surface-variant">The agent said: &ldquo;{step.reason}&rdquo; <span className="not-italic">(its own words)</span></p>}
  </Card>
}
/** A before / during picture drawn from the numbers in the result: the stored series when there is one, otherwise the two readings it compared. */
export function SparkLine({ spark }: { spark: Spark }) {
  const reduce = useReducedMotion()
  const series = spark.series && spark.series.length > 1 ? spark.series : [spark.before, spark.during]
  const lo = Math.min(...series), hi = Math.max(...series), span = hi - lo || 1
  const W = 132, H = 36
  const px = (i: number) => 4 + (i / (series.length - 1)) * (W - 8)
  const py = (v: number) => H - 5 - ((v - lo) / span) * (H - 10)
  const d = series.map((v, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)},${py(v).toFixed(1)}`).join(' ')
  return <div className="flex items-center gap-3">
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Before ${fmtValue(spark.metric, spark.before)}, during ${fmtValue(spark.metric, spark.during)}`}>
      <motion.path d={d} fill="none" className="stroke-primary" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: dur.long1, ease: ease.decelerate }} />
      {spark.onsetIndex != null && <circle cx={px(spark.onsetIndex)} cy={py(series[spark.onsetIndex])} r={3} className="fill-warning" />}
      {spark.peakIndex != null && <circle cx={px(spark.peakIndex)} cy={py(series[spark.peakIndex])} r={3.5} className="fill-error" />}
    </svg>
    <div className="text-label-m text-on-surface-variant"><div>before {fmtValue(spark.metric, spark.before)}</div><div className="text-on-surface">during {fmtValue(spark.metric, spark.during)}</div></div>
  </div>
}
/** FOUND: what the last tool returned, in one line, with a small picture for metric results and one chip for the evidence behind it. */
export function FoundBlock({ step }: { step: ReplayStep | null }) {
  const [open, setOpen] = useState(false)
  const found: Found | null = useMemo(() => (step ? foundOf(step) : null), [step])
  return <Card variant="outlined" className="space-y-2" aria-label="Found">
    <Eyebrow>Found</Eyebrow>
    <AnimatePresence mode="wait" initial={false}>
      {found ? <motion.div key={step!.ordinal} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: dur.short4, ease: ease.decelerate }} className="flex flex-col gap-2">
        <p className="m-0 text-body-l text-on-surface">{found.line}</p>
        {found.spark && <SparkLine spark={found.spark} />}
        {found.items.length > 0 && <div>
          <Chip variant="filter" selected={open} onClick={() => setOpen(o => !o)} icon={<Icon name="fact_check" size={18} />}>{plural(found.items.length, 'piece')} of evidence</Chip>
          {open && <ul className="m-0 mt-2 list-none space-y-1 p-0 text-body-s text-on-surface-variant">{found.items.map(i => <li key={i.id} title={i.id} className="flex gap-2"><Icon name="subdirectory_arrow_right" size={16} />{i.label}</li>)}</ul>}
        </div>}
      </motion.div> : <p className="m-0 text-body-m text-on-surface-variant">Nothing yet. What each step finds appears here.</p>}
    </AnimatePresence>
  </Card>
}
/** SUSPECTS: the components the agent's evidence points at so far, strongest first. A suspect is where something changed, not a verdict. */
export function SuspectsBlock({ story }: { story: Story }) {
  const reduce = useReducedMotion()
  return <Card variant="outlined" className="space-y-2" aria-label="Suspects">
    <div className="flex items-baseline justify-between gap-2"><Eyebrow>Suspects</Eyebrow><span className="text-label-s text-on-surface-variant">where something changed, not a verdict</span></div>
    {story.suspects.length === 0 && story.ruledOut.length === 0 && <p className="m-0 text-body-m text-on-surface-variant">No suspect yet. The agent has not found a component that changed.</p>}
    <ol className="m-0 list-none space-y-2 p-0">
      <AnimatePresence initial={false}>
        {story.suspects.map((s, i) => <motion.li key={s.name} layout={!reduce} initial={reduce ? false : { opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: dur.medium2, ease: ease.decelerate }} className="space-y-1">
          <div className="flex items-baseline gap-2"><span className="w-4 text-label-m text-on-surface-variant">{i + 1}</span><span className="min-w-0 flex-1 truncate text-title-s text-on-surface" title={s.name}>{prettyComponent(s.name)}</span></div>
          <div className="ml-6 h-1.5 overflow-hidden rounded-full bg-surface-container-highest"><motion.div className={i === 0 ? 'h-full rounded-full bg-error' : 'h-full rounded-full bg-warning'} initial={reduce ? false : { width: 0 }} animate={{ width: `${Math.max(8, Math.round(s.score * 100))}%` }} transition={{ duration: dur.medium3, ease: ease.decelerate }} /></div>
          <div className="ml-6 text-body-s text-on-surface-variant">{s.reason}</div>
        </motion.li>)}
        {story.ruledOut.map(n => <motion.li key={`r-${n}`} layout={!reduce} initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 0.7 }} exit={{ opacity: 0 }} className="flex items-baseline gap-2 text-body-s text-on-surface-variant">
          <Icon name="block" size={16} /><span className="line-through" title={n}>{prettyComponent(n)}</span><span>ruled out: looked normal</span></motion.li>)}
      </AnimatePresence>
    </ol>
  </Card>
}
/** The plain step-by-step log, folded away until asked for. */
export function StepLog({ steps, upTo }: { steps: ReplayStep[]; upTo: number }) {
  const shown = steps.slice(0, upTo)
  return <details className="rounded-md border border-outline-variant bg-surface px-4 py-2">
    <summary className="cursor-pointer text-title-s text-on-surface">Step-by-step log</summary>
    <ol className="m-0 mt-2 list-none space-y-3 p-0" aria-label="Step-by-step log">
      {shown.length === 0 && <li className="text-body-m text-on-surface-variant">No step has played yet.</li>}
      {shown.map(s => <li key={s.ordinal} className="flex gap-3 text-body-m">
        <span className="w-6 shrink-0 text-label-m text-on-surface-variant">{String(s.index + 1).padStart(2, '0')}</span>
        <div><div className="text-on-surface">{narrateNow(s, null)}</div><div className="text-on-surface-variant">{foundOf(s).line || 'This step returned nothing to read.'}</div></div></li>)}
    </ol>
  </details>
}
