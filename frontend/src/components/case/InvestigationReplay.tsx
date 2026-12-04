'use client'
import { FastForward, Flag, Footprints, Icon, Pause, Play, SkipBack, SkipForward } from '@/components/ui/icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, FadeUp, motion, useInView, useReducedMotion } from '@/components/motion'
import { Button, Card, EmptyState, IconButton, SegmentedButton, Select, Skeleton, Slider } from '@/components/ui'
import type { Evidence } from '@/lib/api'
import { cachedGet, classifyRun, prettyComponent } from '@/lib/cases'
import { fmtClock, fmtDate, plural } from '@/lib/fmt'
import { answerHeadline, causeFacts } from '@/lib/headline'
import { allOpened, plainMessage, storyAt, universeOf } from '@/lib/investigation'
import type { ReplayStep } from '@/lib/replay'
import { dur, ease } from '@/lib/theme'
import { AnsweredBy } from '@/components/AnsweredBy'
import { useCase } from './CaseContext'
import { useComponentGraph } from './ComponentGraph'
import { InvestigationMap, MapLegend, TimelineStrip } from './InvestigationMap'
import { FoundBlock, NowBlock, StepLog, SuspectsBlock } from './InvestigationStory'
const SPEEDS = [1, 2, 4] as const
const STEP_MS = 1900
const END_MS = 1500

// ---------- playback state machine ----------
type Player = { pos: number; finished: boolean; playing: boolean; speed: number }
function usePlayer(total: number, resetKey: string) {
  const [st, setSt] = useState<Player>({ pos: 0, finished: false, playing: false, speed: 1 })
  useEffect(() => { setSt(s => ({ ...s, pos: 0, finished: false, playing: false })) }, [resetKey])
  useEffect(() => {
    if (!st.playing || st.finished) return
    const wait = (st.pos >= total ? END_MS : STEP_MS) / st.speed
    const t = window.setTimeout(() => setSt(s => s.pos >= total ? { ...s, finished: true, playing: false } : { ...s, pos: s.pos + 1 }), wait)
    return () => window.clearTimeout(t)
  }, [st, total])
  const api = useMemo(() => ({
    play: () => setSt(s => s.finished ? { ...s, pos: 0, finished: false, playing: true } : { ...s, playing: true }),
    restart: () => setSt(s => ({ ...s, pos: 0, finished: false, playing: true })),
    pause: () => setSt(s => ({ ...s, playing: false })),
    toggle: () => setSt(s => s.playing ? { ...s, playing: false } : s.finished ? { ...s, pos: 0, finished: false, playing: true } : { ...s, playing: true }),
    seek: (pos: number) => setSt(s => ({ ...s, pos: Math.max(0, Math.min(total, pos)), finished: false, playing: false })),
    step: (d: number) => setSt(s => ({ ...s, pos: Math.max(0, Math.min(total, s.pos + d)), finished: false, playing: false })),
    skip: () => setSt(s => ({ ...s, pos: total, finished: true, playing: false })),
    setSpeed: (n: number) => setSt(s => ({ ...s, speed: n })),
  }), [total])
  return { ...st, ...api }
}

// ---------- toolbar: play controls, slider with one tick per tool call, speed ----------
function Controls({ p, total, onSkip }: { p: ReturnType<typeof usePlayer>; total: number; onSkip: () => void }) {
  return <div role="toolbar" aria-label="Replay controls" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md bg-surface-container-high px-4 py-1">
    <div className="flex items-center">
      <IconButton icon={<SkipBack size={24} />} label="Previous step" onClick={() => p.step(-1)} disabled={p.pos === 0} />
      <IconButton icon={p.playing ? <Pause size={24} /> : <Play size={24} />} label={p.playing ? 'Pause' : 'Play'} variant="filled" onClick={p.toggle} />
      <IconButton icon={<SkipForward size={24} />} label="Next step" onClick={() => p.step(1)} disabled={p.pos >= total} />
    </div>
    <div className="min-w-[160px] flex-1"><Slider label="Step" min={0} max={total} value={p.finished ? total : p.pos} onChange={v => p.seek(v)} /></div>
    <SegmentedButton ariaLabel="Speed" value={String(p.speed) as '1' | '2' | '4'} onChange={v => p.setSpeed(Number(v))} options={SPEEDS.map(s => ({ value: String(s) as '1' | '2' | '4', label: `${s}x` }))} />
    <Button variant="text" onClick={onSkip} icon={<FastForward size={20} />}>Skip to verdict</Button>
  </div>
}

// ---------- main ----------
/** The components a step is looking at right now: what it names, and the ones a ranking put on top. */
function lookingAt(step: ReplayStep | null): Set<string> {
  const out = new Set<string>()
  if (!step) return out
  if (Array.isArray(step.services)) step.services.forEach(s => out.add(s))
  ;[step.args.component, step.args.service].forEach(v => { if (typeof v === 'string') out.add(v) })
  step.ranked?.filter(r => r.ratio > 0).sort((a, b) => Math.max(b.ratio, 1 / b.ratio) - Math.max(a.ratio, 1 / a.ratio)).slice(0, 4).forEach(r => out.add(r.component))
  return out
}
export function InvestigationReplay() {
  const { incident, summary, runs, run, setRunId, steps, replay, playRequest, focus, evalByRun, skipRequest, live } = useCase()
  const reduce = useReducedMotion()
  const total = replay.steps.length
  const player = usePlayer(total, run?.id ?? 'none')
  const root = useRef<HTMLDivElement>(null)
  const inView = useInView(root, { amount: 0.4 })
  const startedFor = useRef<string | null>(null)
  const [pinned, setPinned] = useState<Evidence | null>(null)
  const graph = useComponentGraph(incident.id, true)
  const symptom = summary.symptomNode
  const shown = player.finished ? total : player.pos
  const nodes = useMemo(() => allOpened(replay, symptom), [replay, symptom])
  const story = useMemo(() => storyAt(replay, shown, symptom), [replay, shown, symptom])
  const whole = useMemo(() => storyAt(replay, total, symptom), [replay, total, symptom])
  const active = player.pos > 0 && !player.finished ? replay.steps[player.pos - 1] ?? null : null
  const lastShown = shown > 0 ? replay.steps[shown - 1] ?? null : null
  const looking = useMemo(() => lookingAt(active), [active])
  const universe = universeOf(replay) ?? graph?.nodes.length ?? summary.componentCount
  const hidden = universe != null ? Math.max(0, universe - story.opened.size) : 0
  const allTimes = useMemo(() => replay.steps.flatMap(s => s.times), [replay])
  const readTimes = useMemo(() => replay.steps.slice(0, shown).flatMap(s => s.times), [replay, shown])
  const nowTimes = active?.times ?? []
  const alertLine = summary.alertRow ? plainMessage(summary.alertRow.message, summary.alertRow.ts_utc ?? summary.alertRow.timestamp) : `The alert: ${summary.symptom}`
  const facts = useMemo(() => causeFacts(run?.answer, replay), [run, replay])
  const headline = useMemo(() => answerHeadline(run?.answer, replay, symptom, summary.symptomMetric), [run, replay, symptom, summary.symptomMetric])
  const topSuspect = player.finished ? (facts?.component ?? story.suspects[0]?.name ?? null) : null
  // autoplay when the chapter scrolls into view (not under reduced motion), once per run
  useEffect(() => {
    if (!run || reduce || !inView || total === 0 || steps.status !== 'ready' || live) return
    if (startedFor.current === run.id) return
    startedFor.current = run.id
    player.play()
  }, [inView, run, reduce, total, steps.status, player])
  // a running investigation: the player stays on the newest step, and settles at the end when the run finishes
  const seek = player.seek, skipNow = player.skip, wasLive = useRef(live)
  useEffect(() => { if (live && total > 0) seek(total) }, [live, total, seek])
  useEffect(() => { if (wasLive.current && !live) skipNow(); wasLive.current = live }, [live, skipNow])
  // "Watch the investigation" from chapter 1
  const lastReq = useRef(playRequest)
  useEffect(() => { if (playRequest !== lastReq.current) { lastReq.current = playRequest; if (run) { startedFor.current = run.id; player.restart() } } }, [playRequest, run, player])
  // guided tour: play at the requested speed
  useEffect(() => {
    const h = (e: Event) => { const d = (e as CustomEvent<{ action: string; speed?: number }>).detail; if (d?.action === 'play' && run) { startedFor.current = run.id; player.setSpeed(d.speed ?? 1); player.restart() } }
    window.addEventListener('iiq:tour', h)
    return () => window.removeEventListener('iiq:tour', h)
  }, [run, player])
  // the locked chapters open when the replay has ended, or when "skip to verdict" is asked for from there
  const lastSkip = useRef(skipRequest)
  useEffect(() => { if (skipRequest !== lastSkip.current) { lastSkip.current = skipRequest; player.skip() } }, [skipRequest, player])
  // a footnote clicked in the verdict: jump to the end and show that piece of evidence
  useEffect(() => {
    if (!focus) return
    player.skip()
    let live = true
    cachedGet<Evidence>(`/api/evidence/${encodeURIComponent(focus.id)}`).then(r => { if (live) setPinned(r) }).catch(() => { if (live) setPinned(null) })
    return () => { live = false }
  }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps
  // keyboard: space = play/pause, arrows = step
  useEffect(() => {
    if (!inView) return
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(t.tagName) || t.isContentEditable)) return
      if (e.key === ' ') { e.preventDefault(); player.toggle() }
      else if (e.key === 'ArrowRight') { e.preventDefault(); player.step(1) }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); player.step(-1) }
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [inView, player])
  if (!run) return <EmptyState icon={<Footprints size={22} />} title="No investigation has been saved for this case">When the investigator has run on this case, its steps replay here.</EmptyState>
  if (steps.status === 'loading') return <div className="space-y-3"><Skeleton className="h-6 w-2/3" /><Skeleton className="h-[320px] w-full" /></div>
  if (steps.status === 'error') return <EmptyState tone="danger" icon={<Footprints size={22} />} title="The saved steps could not be loaded">{steps.error}</EmptyState>
  if (total === 0) return <EmptyState icon={<Footprints size={22} />} title="This run made no tool calls">There is nothing to replay. {run.answer ? 'The answer is in the next chapter.' : ''}</EmptyState>
  const maxSteps = run.limits?.max_steps
  const verdictCard = player.finished && replay.outcome === 'answered' && run.answer
  return <div ref={root} className="space-y-4">
    <Card variant="filled" className="!p-0">
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
        <div className="min-w-0"><div className="text-title-m text-on-surface">Replay of a saved run</div>
          <div className="text-body-s text-on-surface-variant">{fmtDate(run.created_at)}{run.incident_id !== incident.id ? ' · live replay of this incident' : ''} · {run.model_id} · investigator {run.agent_config_version}</div>
          {run.answered_by && run.answered_by.length > 0 && <div className="mt-1 text-body-s text-on-surface-variant"><AnsweredBy items={run.answered_by} pinnedProvider={run.provider} /></div>}</div>
        {runs.length > 1 && <Select aria-label="Saved run" value={run.id} onChange={e => setRunId(e.target.value)} className="w-[320px] max-w-full">
          {runs.map(r => <option key={r.id} value={r.id}>{fmtDate(r.created_at)} {fmtClock(r.created_at)} · {r.agent_config_version} · {classifyRun(r, evalByRun[r.id] ?? null).label}{r.incident_id !== incident.id ? ' · live replay' : ''}</option>)}</Select>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-outline-variant bg-surface-container px-4 py-2 text-label-l text-on-surface">
        <span className="flex items-center gap-2"><Icon name="notification_important" size={20} className="text-error" />{alertLine}</span>
        <span className="tabular-nums text-on-surface-variant" aria-live="polite">Step {shown} of {total} · {plural(story.evidenceRead, 'piece')} of evidence read</span>
      </div>
      <div className="grid grid-cols-1 min-[1020px]:grid-cols-[3fr_2fr]">
        <div data-tour="stage" className="flex min-w-0 flex-col gap-3 border-t border-outline-variant bg-surface-container-low p-4">
          <InvestigationMap nodes={nodes} graphEdges={graph?.edges ?? []} layoutFollowed={whole.followed} story={story} symptom={symptom} looking={looking} highlight={topSuspect} hidden={hidden} unopened={(graph?.nodes ?? []).filter(n => !story.opened.has(n)).slice(0, 40)} />
          <TimelineStrip times={allTimes} readTimes={readTimes} nowTimes={nowTimes} alertMs={summary.symptomAt} />
          <MapLegend />
        </div>
        <div className="min-w-0 space-y-3 border-t border-outline-variant p-4 min-[1020px]:border-l" aria-label="The story so far">
          <NowBlock step={active} universe={universe} finished={player.finished} outcome={replay.outcome} />
          <FoundBlock step={lastShown} />
          <SuspectsBlock story={story} />
        </div>
      </div>
      {pinned && <FadeUp><div className="space-y-1 border-t border-outline-variant px-4 py-3 text-body-m">
        <div className="text-label-m text-on-surface-variant">Evidence you pointed at</div>
        <div className="text-body-s text-on-surface-variant">{pinned.service} · {fmtClock(pinned.ts_utc ?? pinned.timestamp, true)} UTC</div>
        <div className="font-mono text-body-s text-on-surface">{plainMessage(pinned.message, pinned.ts_utc ?? pinned.timestamp)}</div></div></FadeUp>}
    </Card>
    <div className="z-10 max-[1020px]:sticky max-[1020px]:bottom-20"><Controls p={player} total={total} onSkip={player.skip} /></div>
    {lastShown == null && !player.playing && <p className="m-0 text-body-s text-on-surface-variant">Press space to play, and the arrow keys to step.</p>}
    <AnimatePresence>
      {player.finished && (replay.outcome === 'limit' || replay.outcome === 'failed') && <motion.div key="end" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.medium4, ease: ease.decelerate }}>
        <Card variant="filled" large className="!bg-warning-container text-on-warning-container">
          <div className="flex items-center gap-3"><Flag size={24} /><h3 className="m-0 text-title-l">{replay.outcome === 'limit' ? 'Stopped without an answer: it used all its lookups' : 'The run ended before it reached an answer'}</h3></div>
          <p className="mb-0 mt-2 text-body-m">{replay.outcome === 'limit' ? `The agent used ${plural(total, 'tool call')}${maxSteps ? ` within a limit of ${maxSteps} steps` : ''} and stopped without a conclusion. Nothing was concluded, so there is nothing to verify.` : (run.failure_reason ?? 'The run stopped before an answer was written.').replace(/_/g, ' ')}</p>
          {story.suspects[0] && <p className="mb-0 mt-2 text-body-m">The strongest lead it had: {prettyComponent(story.suspects[0].name)} ({story.suspects[0].reason}). It did not conclude anything from it.</p>}
          <div className="mt-3"><Button variant="tonal" onClick={player.restart} icon={<Icon name="replay" size={18} />}>Replay</Button></div>
        </Card></motion.div>}
      {verdictCard && <motion.div key="verdict" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.medium4, ease: ease.decelerate, delay: 0.3 }}>
        <Card variant="elevated" large className="flex flex-col gap-3">
          <div className="text-label-m uppercase tracking-wide text-primary">The agent&apos;s conclusion</div>
          <p className="m-0 text-headline-s text-on-surface">{headline}</p>
          {topSuspect && <p className="m-0 text-body-m text-on-surface-variant">It is highlighted on the map above. Whether the conclusion holds is for the referee to say, in the next chapter.</p>}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="filled" onClick={() => document.getElementById('chapter-verdict')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' })} icon={<Icon name="gavel" size={18} />}>See the referee&apos;s verdict</Button>
            <Button variant="outlined" onClick={player.restart} icon={<Icon name="replay" size={18} />}>Replay</Button>
          </div></Card></motion.div>}
    </AnimatePresence>
    <StepLog steps={replay.steps} upTo={shown} />
  </div>
}
