'use client'
import { useMemo, useState } from 'react'
import { motion, useReducedMotion } from '@/components/motion'
import { Badge, Card, CardHeader } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { fmtClock, fmtDate, fmtWhen } from '@/lib/fmt'
import { MARKER_WORDS, type MarkerKind, type Story } from '@/lib/outage'
import { dur, ease } from '@/lib/theme'
import type { Replay } from '@/lib/replay'

const MAX_LANES = 8
const LEVEL_DOT: Record<string, string> = { ERROR: 'bg-error', CRITICAL: 'bg-error', FATAL: 'bg-error', WARN: 'bg-warning', WARNING: 'bg-warning' }
const pct = (t: number, a: number, b: number) => (b > a ? ((t - a) / (b - a)) * 100 : 50)

/**
 * Text evidence in time order, one lane per service. Markers (first report, acknowledged, mitigation, resolved) come from simple wording rules.
 * Evidence the agent read is ringed when its step is pointed at, and evidence its answer cites is outlined. Scrolls sideways inside its card on narrow screens.
 */
export function StoryTimeline({ story, replay, title = 'What was said, and when' }: { story: Story; replay?: Replay | null; title?: string }) {
  const reduce = useReducedMotion()
  const [selected, setSelected] = useState<string | null>(null)
  const [hoverStep, setHoverStep] = useState<number | null>(null)
  const a = story.start ? Date.parse(story.start) : NaN
  const bRaw = story.end ? Date.parse(story.end) : NaN
  const b = Number.isFinite(bRaw) && bRaw > a ? bRaw : a + 60_000
  const lanes = useMemo(() => {
    const top = story.lanes.slice(0, MAX_LANES).map(l => l.service)
    return story.lanes.length > MAX_LANES ? [...top, 'Other'] : top
  }, [story.lanes])
  const laneOf = (svc: string) => (lanes.includes(svc) ? svc : 'Other')
  const cited = useMemo(() => new Set(replay?.cited ?? []), [replay])
  const read = useMemo(() => new Set(hoverStep != null ? replay?.steps[hoverStep]?.readIds ?? [] : []), [hoverStep, replay])
  const byId = useMemo(() => new Map(story.events.map(e => [e.id, e])), [story.events])
  const sel = selected ? byId.get(selected) ?? null : null
  const markerGroups = useMemo(() => {
    const m = new Map<string, { at: string; kinds: MarkerKind[]; id: string }>()
    story.markers.forEach(x => { const g = m.get(x.evidence_id); if (g) g.kinds.push(x.kind); else m.set(x.evidence_id, { at: x.at, kinds: [x.kind], id: x.evidence_id }) })
    return [...m.values()]
  }, [story.markers])
  const ticks = useMemo(() => Array.from({ length: 5 }, (_, i) => a + ((b - a) * i) / 4), [a, b])
  const maxReport = Math.max(1, ...story.reports.map(r => r.count))
  const multiDay = fmtDate(new Date(a).toISOString()) !== fmtDate(new Date(b).toISOString())

  if (!story.events.length && !story.reports.length) return null
  return <Card variant="outlined" className="!p-0">
    <div className="px-4 pt-4"><CardHeader title={title} supporting={`${fmtWhen(story.start)} to ${fmtClock(story.end)} UTC. The markers read the wording of each line; they do not show that it happened.`} /></div>
    <div className="overflow-x-auto px-4 pb-4 pt-2" tabIndex={0} aria-label="Timeline, scrolls sideways">
      <div className="min-w-[720px]">
        {markerGroups.length > 0 && <div className="relative ml-36 mr-0 h-14" aria-hidden={false}>
          {markerGroups.map((g, i) => <motion.div key={g.id} className={'absolute top-0 ' + (pct(Date.parse(g.at), a, b) > 88 ? '-translate-x-full' : pct(Date.parse(g.at), a, b) < 6 ? '' : '-translate-x-1/2')} style={{ left: `${pct(Date.parse(g.at), a, b)}%`, marginTop: (i % 2) * 22 }}
            initial={reduce ? false : { opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 + i * 0.15, duration: dur.medium2, ease: ease.decelerate }}>
            <button type="button" onClick={() => setSelected(g.id)} className="state-layer inline-flex items-center gap-1 whitespace-nowrap rounded-sm bg-secondary-container px-2 py-0.5 text-label-m text-on-secondary-container">
              <Icon name={MARKER_WORDS[g.kinds[g.kinds.length - 1]].icon} size={16} />{g.kinds.map(k => MARKER_WORDS[k].label).join(' · ')}</button>
          </motion.div>)}
        </div>}
        <div className="relative">
          <div className="pointer-events-none absolute inset-y-0 left-36 right-0 mx-3" aria-hidden>
            {markerGroups.map((g, i) => <motion.div key={g.id} className="absolute inset-y-0 w-px origin-top bg-secondary" style={{ left: `${pct(Date.parse(g.at), a, b)}%` }}
              initial={reduce ? false : { scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ delay: 0.2 + i * 0.15, duration: dur.long1, ease: ease.emphasized }} />)}
          </div>
          {lanes.map((lane, li) => <div key={lane} className="flex items-stretch border-t border-outline-variant first:border-t-0">
            <div className="sticky left-0 z-10 flex h-12 w-36 shrink-0 items-center bg-surface pr-3 text-label-l text-on-surface"><span className="truncate" title={lane}>{lane}</span></div>
            <div className="relative mx-3 h-12 flex-1">
              <div className="absolute inset-x-0 top-1/2 h-px bg-outline-variant" aria-hidden />
              {story.events.filter(e => e.services.some(s => laneOf(s) === lane)).map((e, i) => {
                const x = pct(Date.parse(e.at), a, b), isRead = read.has(e.id), isCited = cited.has(e.id), isSel = selected === e.id
                return <motion.button key={e.id} type="button" onClick={() => setSelected(s => (s === e.id ? null : e.id))} aria-label={`${fmtClock(e.at)} UTC, ${lane}: ${e.text}`} aria-pressed={isSel}
                  className={'absolute top-1/2 grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary'}
                  style={{ left: `${x}%`, marginTop: ((i % 3) - 1) * 4 }} initial={reduce ? false : { scale: 0 }} animate={{ scale: isRead || isSel ? 1.35 : 1 }}
                  transition={{ delay: reduce ? 0 : 0.4 + li * 0.08 + Math.min(i, 20) * 0.03, duration: dur.medium1, ease: ease.emphasized }}>
                  <span className={'block size-3 rounded-full ' + (LEVEL_DOT[e.level] ?? 'bg-primary') + (isCited ? ' ring-2 ring-tertiary ring-offset-1 ring-offset-surface' : '') + (isRead ? ' ring-2 ring-primary ring-offset-2 ring-offset-surface' : '') + (isSel ? ' ring-2 ring-on-surface ring-offset-1 ring-offset-surface' : '')} />
                </motion.button>
              })}
            </div>
          </div>)}
          <div className="flex"><div className="w-36 shrink-0" /><div className="relative mx-3 h-8 flex-1 border-t border-outline" aria-hidden>
            {ticks.map((t, i) => <span key={i} className="absolute top-1 -translate-x-1/2 whitespace-nowrap font-mono text-label-s text-on-surface-variant" style={{ left: `${i * 25}%` }}>{fmtClock(new Date(t).toISOString())}{multiDay && i % 2 === 0 ? ` · ${fmtDate(new Date(t).toISOString()).slice(0, 6)}` : ''}</span>)}
          </div></div>
        </div>
        {story.reports.length > 0 && <div className="mt-2 flex items-end border-t border-outline-variant pt-2">
          <div className="w-36 shrink-0 pr-3 text-label-l text-on-surface">People reporting a problem<div className="text-label-s text-on-surface-variant">Counts typed in from an outage tracker</div></div>
          <div className="relative mx-3 h-20 flex-1">{story.reports.map((r, i) => <motion.div key={r.id} title={`${fmtClock(r.at)} UTC: ${r.count.toLocaleString()}`} className="absolute bottom-0 w-3 -translate-x-1/2 origin-bottom rounded-t-xs bg-tertiary"
            style={{ left: `${pct(Date.parse(r.at), a, b)}%`, height: `${Math.max(4, (r.count / maxReport) * 100)}%` }} initial={reduce ? false : { scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ delay: 0.5 + i * 0.06, duration: dur.long1, ease: ease.emphasized }} />)}
          </div>
        </div>}
      </div>
    </div>
    {sel && <div className="mx-4 mb-4 rounded-md bg-surface-container-high p-3" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2 text-label-m text-on-surface-variant"><span className="font-mono">{fmtWhen(sel.at)}</span><Badge>{sel.services.join(', ')}</Badge>
        {sel.source_name && <span>Source: {sel.source_name}</span>}</div>
      <p className="m-0 mt-1 text-body-m text-on-surface">{sel.text}</p>
      {sel.url && <a href={sel.url} target="_blank" rel="noopener noreferrer" className="text-label-l">Link in the update</a>}
    </div>}
    {replay && replay.steps.length > 0 && <div className="border-t border-outline-variant px-4 pb-4 pt-3">
      <h3 className="m-0 text-title-s text-on-surface">What the agent did</h3>
      <p className="m-0 text-body-s text-on-surface-variant">Point at a step to ring the evidence it read. Outlined dots are the evidence its answer cites.</p>
      <ol className="m-0 mt-2 list-none space-y-1 p-0">{replay.steps.map((s, i) => <li key={s.ordinal}>
        <button type="button" onMouseEnter={() => setHoverStep(i)} onMouseLeave={() => setHoverStep(null)} onFocus={() => setHoverStep(i)} onBlur={() => setHoverStep(null)}
          className="state-layer flex w-full items-start gap-3 rounded-sm px-2 py-1 text-left text-body-m text-on-surface"><span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-secondary-container text-label-s text-on-secondary-container">{i + 1}</span>{s.line}</button></li>)}</ol>
    </div>}
  </Card>
}
