'use client'
import { motion, useInView, useReducedMotion } from '@/components/motion'
import { Card, Chip, Tooltip, cx } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import Link from 'next/link'
import { useRef } from 'react'
import type { AgentVersions, Benchmark } from '@/lib/api'
import { changesBetween, deltaOf, gateDecision, rateOf, VERSION_NOTES, type Rate } from '@/lib/evolution'
import { versionOrder } from '@/lib/benchmarks'
import { dur, ease } from '@/lib/theme'

export type SectionBench = { id: 'dev' | 'heldout' | 'petshop'; versions: string[]; bench: Map<string, Benchmark> }
const ROWS: { id: SectionBench['id']; label: string }[] = [{ id: 'heldout', label: 'Unseen incidents' }, { id: 'dev', label: 'Practice incidents' }]

function RateBar({ label, rate, delay }: { label: string; rate: Rate; delay: number }) {
  const reduce = useReducedMotion()
  return <div>
    <div className="mb-1 flex items-baseline justify-between gap-2 text-label-s text-on-surface-variant"><span>{label}</span><span className="text-on-surface">{rate ? `${rate.solved} of ${rate.total}` : 'not run yet'}</span></div>
    {rate ? <div className="h-2 overflow-hidden rounded-full bg-surface-container-highest" role="img" aria-label={`${label}: ${rate.solved} of ${rate.total} solved`}>
      <motion.div className="h-full rounded-full bg-primary" initial={reduce ? false : { width: 0 }} animate={{ width: `${(rate.solved / rate.total) * 100}%` }} transition={{ duration: dur.long3, delay, ease: ease.emphasized }} /></div>
      : <div className="h-2 rounded-full border border-dashed border-outline" aria-label={`${label}: not benchmarked yet`} />}
  </div>
}
function Delta({ n, label }: { n: number | null; label: string }) {
  if (n == null) return null
  const tone = n > 0 ? 'bg-success-container text-on-success-container' : n < 0 ? 'bg-error-container text-on-error-container' : 'bg-surface-container-highest text-on-surface-variant'
  return <span className={cx('inline-flex h-8 items-center gap-1 rounded-sm px-3 text-label-l', tone)}><Icon name={n > 0 ? 'arrow_upward' : n < 0 ? 'arrow_downward' : 'remove'} size={16} />{label} {n > 0 ? `+${n}` : n}</span>
}

const runOf = (v: { change_spec?: Record<string, string> | null }) => { const r = v.change_spec?.['Orchestrator run id']; return r && /^orch_/.test(r) ? r : null }
/** The investigator lineage: a node per version, an edge per step between versions. Everything shown is read from saved version files, benchmarks and the promotion history. */
export function EvolutionTree({ versions, sections, onPick }: { versions: AgentVersions; sections: SectionBench[]; onPick: (version: string) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { once: true, amount: 0.2 })
  const reduce = useReducedMotion()
  const items = [...versions.items].filter(v => v.valid).sort((a, b) => versionOrder(a.version, b.version))
  const rate = (v: string, sec: SectionBench['id']) => rateOf(sections.find(s => s.id === sec)?.bench.get(v))
  return <div ref={ref} className="overflow-x-auto pb-2">
    <ol className="m-0 flex min-w-max list-none items-stretch gap-0 p-0 max-[839px]:flex-col max-[839px]:min-w-0" aria-label="Investigator versions, oldest first">
      {items.map((v, i) => {
        const prev = items[i - 1]
        const changes = changesBetween(prev, v)
        const decision = gateDecision(versions.history, v.version)
        const active = v.version === versions.active_version
        const step = 0.35
        return <li key={v.version} className="flex shrink-0 items-stretch max-[839px]:flex-col">
          {prev && <motion.div className="flex w-52 shrink-0 flex-col justify-center gap-2 px-3 max-[839px]:w-full max-[839px]:py-3" initial={reduce ? false : { opacity: 0 }} animate={inView || reduce ? { opacity: 1 } : { opacity: 0 }} transition={{ delay: i * step - 0.1, duration: dur.medium2 }}>
            <div className="text-center text-label-m text-on-surface">What {v.version} added over {prev.version}</div>
            <div className="flex flex-wrap justify-center gap-1">{changes.length ? changes.map(c => <span key={c.text} className="inline-flex items-center gap-1 rounded-sm border border-outline-variant px-2 py-1 text-label-m text-on-surface-variant"><Icon name={c.icon} size={16} />{c.text}</span>) : <span className="text-label-s text-on-surface-variant">No difference in the version files</span>}</div>
            <div className="relative flex items-center" aria-hidden>
              <motion.div className="h-0.5 flex-1 origin-left bg-outline max-[839px]:hidden" initial={reduce ? false : { scaleX: 0 }} animate={inView || reduce ? { scaleX: 1 } : { scaleX: 0 }} transition={{ delay: i * step - 0.05, duration: dur.long1, ease: ease.emphasized }} />
              <span className="text-outline max-[839px]:hidden"><Icon name="arrow_forward" size={20} /></span><span className="mx-auto text-outline min-[840px]:hidden"><Icon name="arrow_downward" size={20} /></span></div>
            {(() => { const ds = ROWS.map(r => ({ r, n: deltaOf(rate(prev.version, r.id), rate(v.version, r.id)) })); return ds.some(x => x.n != null)
              ? <div className="flex flex-wrap justify-center gap-1">{ds.map(x => <Delta key={x.r.id} label={x.r.id === 'dev' ? 'Practice' : 'Unseen'} n={x.n} />)}</div>
              : <p className="m-0 text-center text-label-s text-on-surface-variant">No benchmark on both versions to compare yet</p> })()}
            {decision && <div className="flex justify-center"><Tooltip content={decision === 'promoted' ? 'The promotion gate let this version take over.' : decision === 'forced' ? 'Promoted by force, with a written reason.' : 'The promotion gate blocked this version.'}>
              <span className={cx('inline-flex h-8 items-center gap-1 rounded-sm px-3 text-label-l', decision === 'blocked' ? 'bg-error-container text-on-error-container' : 'bg-success-container text-on-success-container')}><Icon name={decision === 'blocked' ? 'block' : 'shield_lock'} size={16} />{decision === 'blocked' ? 'Gate blocked it' : 'Gate passed it'}</span></Tooltip></div>}
          </motion.div>}
          <motion.div className="w-56 shrink-0 max-[839px]:w-full" initial={reduce ? false : { opacity: 0, scale: 0.92 }} animate={inView || reduce ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.92 }} transition={{ delay: i * step, duration: dur.medium3, ease: ease.decelerate }}>
            <Card variant={active ? 'filled' : 'outlined'} className={cx('flex h-full flex-col gap-3 !p-4', active && '!bg-primary-container text-on-primary-container')}>
              <button type="button" onClick={() => onPick(v.version)} className="state-layer -m-1 flex flex-col gap-1 rounded-sm p-1 text-left" aria-label={`${v.version}: show its column in the case tables`}>
                <span className="flex items-center gap-2 text-title-l">{v.version}{active && <Chip selected>In use</Chip>}</span>
                <span className={cx('text-body-s', active ? 'text-on-primary-container' : 'text-on-surface-variant')}>{VERSION_NOTES[v.version] ?? v.change_spec?.Change?.slice(0, 150) ?? 'No note written for this version.'}</span></button>
              <div className="flex flex-wrap items-center gap-1 text-label-s">
                <span className="inline-flex items-center gap-1 rounded-sm border border-outline-variant px-2 py-0.5"><Icon name={v.author === 'improver agent' ? 'build_circle' : 'person'} size={14} />{v.author === 'improver agent' ? 'Written by the improver agent' : 'Written by a developer'}</span>
                {v.parent && <span className="rounded-sm border border-outline-variant px-2 py-0.5">Parent {v.parent}</span>}
                {runOf(v) && <Link href={`/?run=${encodeURIComponent(runOf(v) as string)}`} className="inline-flex items-center gap-1 rounded-sm bg-secondary-container px-2 py-0.5 text-on-secondary-container no-underline hover:no-underline"><Icon name="sensors" size={14} />The run that made it</Link>}
              </div>
              {ROWS.map((r, k) => <RateBar key={r.id} label={r.label} rate={rate(v.version, r.id)} delay={i * step + 0.3 + k * 0.1} />)}
            </Card></motion.div>
        </li>
      })}
    </ol>
  </div>
}
