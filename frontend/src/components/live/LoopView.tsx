'use client'
import { useEffect, useMemo, useState } from 'react'
import { motion, useReducedMotion } from '@/components/motion'
import { Banner, Card, Chip, LinkButton, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { getCatalog } from '@/lib/catalog'
import { derive, lastOf, useRun, useRunStream } from '@/lib/live'
import { decideShift, deriveShift, useShift, useShiftStream } from '@/lib/shift'
import { dur, ease } from '@/lib/theme'
import { IncidentPanel } from './IncidentPanel'
import { LearningPanel, type Testing } from './LearningPanel'
import { ThreeSteps, type StepView } from './ThreeSteps'
type Stage = 'start' | 'alert' | 'investigation' | 'referee' | 'repair' | 'learning' | 'approval' | 'rerun' | 'end'
/** Where to look for each stage: the heading or card that belongs to it. */
const TARGET: Record<Stage, string | null> = { start: null, alert: 'alert-title', investigation: 'inv-title', referee: 'verdict-title', repair: 'fix-title', learning: 'loop-learning', approval: 'approval-card', rerun: 'loop-learning', end: 'loop-end' }
const scrollTo = (id: string) => {
  const el = document.getElementById(id)
  if (!el) return
  el.style.scrollMarginTop = '96px'
  el.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
}
/** One run, top to bottom: the three steps lighting up, the alert and the data, the investigation on the map, the referee, the repair, what the agent learned, your one decision, the re-runs, and the way on. Every part appears when its stage starts. */
export function LoopView({ shiftId, readOnly, note, paced = null }: { shiftId: string; readOnly: boolean; note?: string | null; paced?: number | null }) {
  const reduce = useReducedMotion()
  const { events, ended } = useShiftStream(shiftId, paced)
  const { shift, reload } = useShift(shiftId, events.length)
  const story = useMemo(() => deriveShift(events), [events])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [titles, setTitles] = useState<Map<string, string>>(new Map())
  useEffect(() => { getCatalog().then(c => setTitles(new Map(c.incidents.map(e => [e.id, e.title])))).catch(() => undefined) }, [])
  const runId = story.sampleRunId
  const { events: runEvents } = useRunStream(runId, paced)
  const statusKey = runEvents.filter(e => ['node_finished', 'run_finished', 'anomaly_detected', 'replay_started'].includes(e.kind)).length
  const { run } = useRun(runId, statusKey)
  const views = useMemo(() => derive(runEvents), [runEvents])
  const modelCalls = runEvents.filter(e => e.kind === 'agent_step' || e.kind === 'agent_finished').length + events.filter(e => e.kind === 'drafted' || e.kind === 'benchmark_compared').length
  useEffect(() => { if (modelCalls > 0) window.dispatchEvent(new Event('iiq:model-call')) }, [modelCalls])  // the counter of free requests follows every model call
  const learnRunId = story.learning ? story.latestRunId : null
  const { events: learnEvents } = useRunStream(learnRunId && learnRunId !== runId ? learnRunId : null, paced)
  const testing = useMemo<Testing | null>(() => { const e = [...learnEvents].reverse().find(x => x.kind === 'benchmark_progress'); const d = e?.data; return d ? { version: String(d.version), split: String(d.split), done: Number(d.done ?? 0), total: Number(d.total ?? 0), reused: !!d.reused } : null }, [learnEvents])
  const finished = !!shift && ['completed', 'stopped', 'failed'].includes(shift.status)
  const sample = (story.started?.sample as string | undefined) ?? (shift?.state?.sample as string | undefined) ?? null
  const learnDone = story.chips.find(c => c.key === 'learn')?.tone !== 'active'
  const noLearning = story.started?.learn === false
  const steps: Record<'investigate' | 'check' | 'improve', StepView> = {
    investigate: { state: views.investigate.state !== 'idle' ? views.investigate.state : views.detect.state === 'running' || views.ingest.state === 'running' ? 'running' : 'idle', line: views.investigate.line || (views.detect.state === 'running' || views.ingest.state === 'running' ? 'Waiting for the first change' : '') },
    check: { state: views.judge.state, line: views.judge.line },
    improve: story.promote ? { state: 'waiting', line: 'Waiting for you' } : story.learning ? (finished && !learnDone ? { state: 'failed', line: 'Stopped before it finished' } : { state: learnDone ? 'done' : 'running', line: learnDone ? 'Finished' : 'Learning' })
      : finished ? { state: 'idle', line: noLearning ? 'Not enough free requests today' : '' } : { state: 'idle', line: '' },
  }
  const decide = async (approve: boolean) => {
    setBusy(true); setError('')
    try { await decideShift(shiftId, approve, ''); reload() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const finishedText = story.chips.find(c => c.key === 'learn' && c.tone !== 'active')?.text ?? null
  // The screen follows the run: when a stage starts, the page moves to it. Scrolling by hand switches this off until it is switched on again.
  const [follow, setFollow] = useState(true)
  const stage: Stage = (finished || ended) && story.finished ? 'end' : story.reruns.length > 0 || story.chips.some(c => c.group === 'rerun') ? 'rerun' : story.promote && !story.decided ? 'approval' : story.learning ? 'learning'
    : lastOf(runEvents, 'repair_planned') ? 'repair' : lastOf(runEvents, 'judge_result') ? 'referee' : views.investigate.state !== 'idle' ? 'investigation' : lastOf(runEvents, 'anomaly_detected') ? 'alert' : 'start'
  useEffect(() => { if (follow && TARGET[stage] && !paced) { const t = window.setTimeout(() => scrollTo(TARGET[stage]!), 350); return () => window.clearTimeout(t) } }, [stage, follow, paced])  // a beat later, so the new part is on the page
  useEffect(() => {
    const off = () => setFollow(false)
    const keys = (e: KeyboardEvent) => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key) && !(e.target as HTMLElement | null)?.closest?.('input,textarea,select,button')) off() }
    window.addEventListener('wheel', off, { passive: true }); window.addEventListener('touchmove', off, { passive: true }); window.addEventListener('keydown', keys)
    return () => { window.removeEventListener('wheel', off); window.removeEventListener('touchmove', off); window.removeEventListener('keydown', keys) }
  }, [])
  const running = !finished && !paced
  return <div className="flex flex-col gap-6">
    {running && <div className="flex items-center gap-2"><Chip variant="filter" selected={follow} onClick={() => { setFollow(f => !f); if (!follow && TARGET[stage]) scrollTo(TARGET[stage]!) }} icon={<Icon name="my_location" size={18} />}>Follow the run</Chip>
      <span className="text-label-m text-on-surface-variant">{follow ? 'The page moves to what is happening now. Scroll to take over.' : 'Following is off.'}</span></div>}
    {note && <Banner icon={<Icon name="history" />}>{note}</Banner>}
    <ThreeSteps steps={steps} />
    {events.length === 0 ? <Skeleton className="h-10 w-full" /> : runId ? <IncidentPanel run={run} events={runEvents} readOnly={readOnly} caption="The incident" /> : <Skeleton className="h-48 w-full" />}
    <div id="loop-learning"><LearningPanel story={story} canDecide={shift?.status === 'awaiting_decision' && !readOnly && !paced} busy={busy} error={error} onDecide={decide} finishedText={finishedText} titles={titles} testing={testing} /></div>
    {story.finished && noLearning && <Banner icon={<Icon name="info" />}>Not enough free requests are left today for the learning steps.</Banner>}
    {shift?.error && !/^[a-z_]+$/.test(shift.error) && <Banner icon={<Icon name="error" />}>{shift.error}</Banner>}
    {(finished || ended) && sample && <motion.div id="loop-end" initial={reduce ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.medium2, ease: ease.decelerate }}>
      <Card variant="filled" large className="flex flex-wrap items-center gap-3">
        <div className="min-w-[220px] flex-1 text-title-m text-on-surface">{story.finished?.summary ? String(story.finished.summary) : 'The run has ended.'}</div>
        <LinkButton variant="filled" href={`/incidents/${encodeURIComponent(sample)}`} icon={<Icon name="gavel" size={18} />}>See the full incident</LinkButton>
        <LinkButton variant="outlined" href="/agent" icon={<Icon name="smart_toy" size={18} />}>See your agent</LinkButton>
      </Card></motion.div>}
  </div>
}
