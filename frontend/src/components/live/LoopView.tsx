'use client'
import { useEffect, useMemo, useState } from 'react'
import { motion, useReducedMotion } from '@/components/motion'
import { Banner, Card, LinkButton, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { getCatalog } from '@/lib/catalog'
import { derive, useRun, useRunStream } from '@/lib/live'
import { decideShift, deriveShift, useShift, useShiftStream } from '@/lib/shift'
import { dur, ease } from '@/lib/theme'
import { IncidentPanel } from './IncidentPanel'
import { LearningPanel, type Testing } from './LearningPanel'
import { ThreeSteps, type StepView } from './ThreeSteps'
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
  return <div className="flex flex-col gap-6">
    {note && <Banner icon={<Icon name="history" />}>{note}</Banner>}
    <ThreeSteps steps={steps} />
    {events.length === 0 ? <Skeleton className="h-10 w-full" /> : runId ? <IncidentPanel run={run} events={runEvents} readOnly={readOnly} caption="The incident" /> : <Skeleton className="h-48 w-full" />}
    <LearningPanel story={story} canDecide={shift?.status === 'awaiting_decision' && !readOnly && !paced} busy={busy} error={error} onDecide={decide} finishedText={finishedText} titles={titles} testing={testing} />
    {story.finished && noLearning && <Banner icon={<Icon name="info" />}>Not enough free requests are left today for the learning steps.</Banner>}
    {shift?.error && !/^[a-z_]+$/.test(shift.error) && <Banner icon={<Icon name="error" />}>{shift.error}</Banner>}
    {(finished || ended) && sample && <motion.div initial={reduce ? false : { opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.medium2, ease: ease.decelerate }}>
      <Card variant="filled" large className="flex flex-wrap items-center gap-3">
        <div className="min-w-[220px] flex-1 text-title-m text-on-surface">{story.finished?.summary ? String(story.finished.summary) : 'The run has ended.'}</div>
        <LinkButton variant="filled" href={`/incidents/${encodeURIComponent(sample)}`} icon={<Icon name="gavel" size={18} />}>See the full incident</LinkButton>
        <LinkButton variant="outlined" href="/agent" icon={<Icon name="smart_toy" size={18} />}>See your agent</LinkButton>
      </Card></motion.div>}
  </div>
}
