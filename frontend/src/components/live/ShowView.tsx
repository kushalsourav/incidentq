'use client'
import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, motion, useReducedMotion } from '@/components/motion'
import { Banner, Button, Chip as UiChip, cx, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { derive, useRun, useRunStream } from '@/lib/live'
import { decideShift, deriveShift, stopShift, useShift, useShiftStream, type Chip, type Tone } from '@/lib/shift'
import { RAN_OUT_TIP } from '@/lib/outcome'
import { dur, ease } from '@/lib/theme'
import { IncidentPanel } from './IncidentPanel'
import { LearningPanel } from './LearningPanel'
import { ThreeSteps, type StepView } from './ThreeSteps'
const TONE: Record<Tone, string> = {
  done: 'bg-success-container text-on-success-container', bad: 'bg-error-container text-on-error-container', active: 'bg-primary-container text-on-primary-container',
  wait: 'bg-warning-container text-on-warning-container', idle: 'bg-surface-container-high text-on-surface-variant',
}
/** Status of one incident, as a chip: waiting, proven, not proven, ran out of steps. */
function IncidentChip({ c, selected, onPick }: { c: Chip; selected: boolean; onPick: (runId: string) => void }) {
  const reduce = useReducedMotion()
  const ran = /Stopped without an answer/.test(c.text)
  const icon = c.tone === 'active' ? 'hourglass_top' : ran ? 'timer' : c.icon
  return <motion.li layout={!reduce} initial={reduce ? false : { opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: dur.medium2, ease: ease.emphasized }} className="list-none">
    <button type="button" disabled={!c.runId} onClick={() => c.runId && onPick(c.runId)} aria-pressed={selected} title={ran ? RAN_OUT_TIP : c.title}
      className={cx('state-layer inline-flex h-9 max-w-full items-center gap-2 rounded-sm px-3 text-label-l', TONE[c.tone], selected && 'ring-2 ring-primary')}>
      <Icon name={icon} size={18} fill={c.tone !== 'idle'} className={cx(c.tone === 'active' && 'animate-pulse motion-reduce:animate-none')} /><span className="min-w-0 truncate">{c.text}</span></button></motion.li>
}
/** A batch: three incidents, then the learning. One decision is yours. */
export function ShowView({ shiftId, readOnly, note, onRunAgain, runAgainBusy }: { shiftId: string; readOnly: boolean; note?: string | null; onRunAgain?: () => void; runAgainBusy?: boolean }) {
  const [paced, setPaced] = useState<number | null>(null)
  const { events, ended } = useShiftStream(shiftId, paced)
  const { shift, reload } = useShift(shiftId, events.length)
  const story = useMemo(() => deriveShift(events), [events])
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { setPicked(null) }, [shiftId, paced])
  const runId = picked ?? story.incidentRunId
  const { events: runEvents } = useRunStream(runId, paced)
  const statusKey = runEvents.filter(e => ['node_finished', 'run_finished', 'anomaly_detected', 'replay_started'].includes(e.kind)).length
  const { run } = useRun(runId, statusKey)
  const views = useMemo(() => derive(runEvents), [runEvents])
  const modelCalls = runEvents.filter(e => e.kind === 'agent_step' || e.kind === 'agent_finished').length + events.filter(e => e.kind === 'drafted' || e.kind === 'benchmark_compared').length
  useEffect(() => { if (modelCalls > 0) window.dispatchEvent(new Event('iiq:model-call')) }, [modelCalls])  // the counter of free requests follows every model call
  const finished = !!shift && ['completed', 'stopped', 'failed'].includes(shift.status)
  const live = !!shift && !finished && !paced
  const total = shift?.incidents ?? (story.started?.incidents as number | undefined) ?? 0
  const incidentChips = story.chips.filter(c => c.group === 'incident' && c.key !== 'quiet')
  const pending = Math.max(0, total - incidentChips.length)
  const learnDone = story.chips.find(c => c.key === 'learn')?.tone !== 'active'
  const steps: Record<'investigate' | 'check' | 'improve', StepView> = {
    investigate: { state: views.investigate.state !== 'idle' ? views.investigate.state : views.detect.state === 'running' || views.ingest.state === 'running' ? 'running' : 'idle', line: views.investigate.line || (views.detect.state === 'running' || views.ingest.state === 'running' ? 'Waiting for the first change' : '') },
    check: { state: views.judge.state, line: views.judge.line },
    improve: story.promote ? { state: 'waiting', line: 'Waiting for you' } : story.learning ? (finished && !learnDone ? { state: 'failed', line: 'Stopped before it finished' } : { state: learnDone ? 'done' : 'running', line: learnDone ? 'Finished' : 'Learning from the mistakes' }) : finished ? { state: 'idle', line: story.points.length && story.points.every(p => p.proven) ? 'Nothing went wrong, so nothing to learn' : '' } : { state: 'idle', line: '' },
  }
  const decide = async (approve: boolean) => {
    setBusy(true); setError('')
    try { await decideShift(shiftId, approve, ''); reload() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const finishedText = story.chips.find(c => c.key === 'learn' && c.tone !== 'active')?.text ?? null
  return <div className="flex flex-col gap-6">
    {note && <Banner icon={<Icon name="history" />}>{note}</Banner>}
    <div className="flex flex-wrap items-center gap-2">
      {(finished || !!paced) && !note && <UiChip icon={<Icon name="history" size={16} />}>Replay of a saved batch</UiChip>}
      <UiChip>Real AWS data (public PetShop dataset)</UiChip>
      {finished && <Button variant="tonal" icon={<Icon name="replay" size={18} />} onClick={() => setPaced(p => (p ? null : 6))}>{paced ? 'Show the final picture' : 'Replay it step by step'}</Button>}
      {finished && !readOnly && onRunAgain && <Button variant="filled" icon={<Icon name="play_arrow" size={18} />} disabled={runAgainBusy} onClick={onRunAgain}>Run a new one</Button>}
      {live && !readOnly && <Button variant="text" onClick={() => stopShift(shiftId).then(reload)}>Stop after this step</Button>}
    </div>
    <ThreeSteps steps={steps} />
    {events.length === 0 ? <Skeleton className="h-10 w-full" /> : <ul className="flex list-none flex-wrap items-center gap-2 p-0" aria-label="Incidents in this batch"><AnimatePresence initial={false}>
      {incidentChips.map(c => <IncidentChip key={c.key} c={c} selected={!!c.runId && c.runId === runId} onPick={setPicked} />)}
      {Array.from({ length: pending }, (_, i) => <li key={`p${i}`} className="list-none"><span className="inline-flex h-9 items-center gap-2 rounded-sm bg-surface-container-high px-3 text-label-l text-on-surface-variant"><Icon name="hourglass_empty" size={18} />Waiting</span></li>)}
    </AnimatePresence></ul>}
    {runId ? <IncidentPanel run={run} events={runEvents} readOnly={readOnly} caption={incidentChips.length > 1 || pending ? 'The incident in focus' : 'The incident'} /> : events.length > 0 ? <Skeleton className="h-48 w-full" /> : null}
    <LearningPanel story={story} canDecide={shift?.status === 'awaiting_decision' && !readOnly && !paced} busy={busy} error={error} onDecide={decide} finishedText={finishedText} />
    {shift?.error && !/^[a-z_]+$/.test(shift.error) && <Banner icon={<Icon name="error" />}>{shift.error}</Banner>}
    {!ended && !finished && events.length === 0 && <Skeleton className="h-8 w-48" />}
  </div>
}
