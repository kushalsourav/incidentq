'use client'
import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { AnimatePresence, FadeUp, motion, Reveal, StaggerList, useReducedMotion } from '@/components/motion'
import { SectionHeader } from '@/components/shell'
import { Banner, Button, Card, Chip as UiChip, cx, Skeleton, TextField } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { api, type AgentVersions } from '@/lib/api'
import { derive, useRunStream } from '@/lib/live'
import { decideShift, deriveShift, stopShift, useShift, useShiftStream, type Chip, type Promote, type Tone } from '@/lib/shift'
import { dur, ease } from '@/lib/theme'
import { LiveGraph } from './LiveGraph'
import { SuccessLine } from './SuccessLine'
import { VersionTree } from './VersionTree'
const TONE: Record<Tone, string> = {
  done: 'bg-success-container text-on-success-container', bad: 'bg-error-container text-on-error-container', active: 'bg-primary-container text-on-primary-container',
  wait: 'bg-warning-container text-on-warning-container', idle: 'bg-surface-container-high text-on-surface-variant',
}
const SUITE_WORDS: Record<string, string> = { 'petshop/dev': 'Real AWS cases, development', 'petshop/heldout': 'Real AWS cases, held out', 'controlled/dev': 'Training cases' }
const STATUS_WORDS: Record<string, string> = { running: 'Shift in progress', awaiting_decision: 'Waiting for your decision', completed: 'Shift finished', stopped: 'Shift stopped', failed: 'Shift stopped by an error' }
function TimelineChip({ c, selected, onPick }: { c: Chip; selected: boolean; onPick: (runId: string) => void }) {
  const reduce = useReducedMotion()
  const body = <><Icon name={c.icon} size={18} fill={c.tone !== 'idle'} className={cx(c.tone === 'active' && 'animate-pulse motion-reduce:animate-none')} /><span className="min-w-0 truncate">{c.text}</span></>
  const cls = cx('state-layer inline-flex h-9 max-w-full items-center gap-2 rounded-sm px-3 text-label-l', TONE[c.tone], selected && 'ring-2 ring-primary')
  return <motion.li layout={!reduce} initial={reduce ? false : { opacity: 0, scale: 0.9, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ duration: dur.medium2, ease: ease.emphasized }} className="list-none">
    {c.runId ? <button type="button" className={cls} title={c.title ?? 'Show this step in the loop below'} onClick={() => onPick(c.runId as string)}>{body}</button> : <span className={cls} title={c.title}>{body}</span>}</motion.li>
}
function PromoteCard({ p, canDecide, busy, error, onDecide }: { p: Promote; canDecide: boolean; busy: boolean; error: string; onDecide: (approve: boolean, reason: string) => void }) {
  const [reason, setReason] = useState('')
  const rows = Object.entries(p.benchmarks)
  return <FadeUp><Card variant="outlined" large className="space-y-3 !border-2 !border-secondary">
    <div className="flex items-center gap-2 text-title-l text-on-surface"><Icon name="how_to_reg" fill className="text-secondary" />Promote the new candidate?</div>
    <p className="m-0 text-body-l text-on-surface">The improver drafted <b className="font-medium">{p.candidate}</b>{p.parent ? <> from {p.parent}</> : null}. The gate allows a request. Only you can make it the champion.</p>
    {(p.problem || p.change) && <dl className="m-0 grid gap-2 text-body-m min-[700px]:grid-cols-2">
      {p.problem && <div><dt className="text-label-l text-on-surface-variant">The pattern it saw</dt><dd className="m-0 text-on-surface">{p.problem}</dd></div>}
      {p.change && <div><dt className="text-label-l text-on-surface-variant">What it changed</dt><dd className="m-0 text-on-surface">{p.change}</dd></div>}
      {p.expected && <div><dt className="text-label-l text-on-surface-variant">What it expects (not a result)</dt><dd className="m-0 text-on-surface">{p.expected}</dd></div>}
      {p.risks && <div><dt className="text-label-l text-on-surface-variant">What could get worse</dt><dd className="m-0 text-on-surface">{p.risks}</dd></div>}</dl>}
    {rows.length > 0 && <div className="space-y-1"><div className="text-label-l text-on-surface-variant">Measured on the same fixed test set, {p.parent ?? 'the champion'} against {p.candidate}</div>
      <ul className="m-0 list-none space-y-1 p-0">{rows.map(([k, v]) => <li key={k} className="flex flex-wrap items-center gap-2 text-body-m"><span className="min-w-[200px] text-on-surface">{SUITE_WORDS[k] ?? k}</span>
        <UiChip>{v.improved} better</UiChip><UiChip>{v.regressed} worse</UiChip><UiChip>{v.unchanged} the same</UiChip></li>)}</ul></div>}
    {canDecide ? <><TextField label="Reason (kept with the run)" value={reason} onChange={e => setReason(e.target.value)} maxLength={500} />
      <div className="flex flex-wrap justify-end gap-2"><Button variant="outlined" disabled={busy} onClick={() => onDecide(false, reason)}>Keep {p.parent ?? 'the champion'}</Button><Button variant="filled" icon={<Icon name="rocket_launch" size={18} />} disabled={busy} onClick={() => onDecide(true, reason)}>Promote {p.candidate}</Button></div></>
      : <Banner icon={<Icon name="lock" />}>This is a saved shift or a read-only view, so the decision is switched off.</Banner>}
    {error && <Banner icon={<Icon name="error" />}><span role="alert">{error}</span></Banner>}
  </Card></FadeUp>
}
/** One shift as a story: the timeline of what happened, the running success rate, the loop lighting up for the step in focus, the one decision, and the family of versions. */
export function ShiftView({ shiftId, readOnly }: { shiftId: string; readOnly: boolean }) {
  const [paced, setPaced] = useState<number | null>(null)
  const { events, ended } = useShiftStream(shiftId, paced)
  const { shift, reload } = useShift(shiftId, events.length)
  const story = useMemo(() => deriveShift(events), [events])
  const [picked, setPicked] = useState<string | null>(null)
  const [versions, setVersions] = useState<AgentVersions | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const finished = !!shift && ['completed', 'stopped', 'failed'].includes(shift.status)
  const live = !!shift && !finished && !paced
  const runId = picked ?? story.latestRunId
  const { events: runEvents } = useRunStream(runId, paced)
  const views = useMemo(() => derive(runEvents), [runEvents])
  const learnedKey = events.filter(e => e.kind === 'learning_finished' || e.kind === 'drafted').length
  useEffect(() => { api<AgentVersions>('/api/agent-versions').then(setVersions).catch(() => setVersions(null)) }, [learnedKey, finished])
  useEffect(() => { setPicked(null) }, [shiftId, paced])
  const marks = useMemo(() => {
    const m: Record<string, { text: string; tone: 'good' | 'bad' | 'wait' }> = {}
    for (const d of story.drafts) m[d.version] = d.outcome === 'allowed' ? { text: story.decided?.approved ? 'Promoted' : 'Allowed by the gate', tone: 'good' } : d.outcome === 'blocked' ? { text: 'Blocked by the gate', tone: 'bad' } : { text: 'Drafted', tone: 'wait' }
    return m
  }, [story.drafts, story.decided])
  const waiting = shift?.status === 'awaiting_decision' || (!!story.promote && !finished)
  const decide = async (approve: boolean, reason: string) => {
    setBusy(true); setError('')
    try { await decideShift(shiftId, approve, reason); reload() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const total = shift?.incidents ?? (story.started?.incidents as number | undefined) ?? 0
  const headline = shift ? STATUS_WORDS[shift.status] : 'Loading the shift'
  return <div className="space-y-6">
    <div className="flex flex-wrap items-center gap-2">
      {(finished || !!paced) && <UiChip icon={<Icon name="history" size={16} />}>Replay of a saved shift</UiChip>}
      <UiChip icon={<Icon name="military_tech" size={16} />}>Champion {story.championNow ?? shift?.champion_start ?? '…'}</UiChip>
      <UiChip>Real AWS data (public PetShop dataset)</UiChip>
      <span className="text-label-l text-on-surface-variant" aria-live="polite">{headline}</span>
      {finished && <Button variant="tonal" icon={<Icon name="replay" size={18} />} onClick={() => setPaced(p => (p ? null : 6))}>{paced ? 'Show the final picture' : 'Replay it step by step'}</Button>}
      {live && !readOnly && <Button variant="outlined" onClick={() => stopShift(shiftId).then(reload)}>Stop after this step</Button>}
    </div>
    {finished && shift?.summary && <FadeUp><Card variant="filled" large className="space-y-1"><div className="flex items-center gap-2 text-title-m text-on-surface"><Icon name="summarize" fill />How the shift went</div><p className="m-0 text-body-l text-on-surface">{shift.summary}</p></Card></FadeUp>}
    {waiting && story.promote && <PromoteCard p={story.promote} canDecide={shift?.status === 'awaiting_decision' && !readOnly && !paced} busy={busy} error={error} onDecide={decide} />}
    <section aria-labelledby="timeline-title"><SectionHeader id="timeline-title" title="What happened, in order" supporting="Select a step to see the loop as it was for that step." />
      {events.length === 0 ? <Skeleton className="h-10 w-full" /> : <ul className="m-0 flex list-none flex-wrap gap-2 p-0"><AnimatePresence initial={false}>{story.chips.map(c => <TimelineChip key={c.key} c={c} selected={!!c.runId && c.runId === runId} onPick={setPicked} />)}</AnimatePresence></ul>}
      {story.notes.map(n => <p key={n} className="m-0 mt-2 text-label-m text-on-surface-variant">{n}</p>)}
      {story.learning && story.banked > story.learning.failures && <p className="m-0 mt-2 text-label-m text-on-surface-variant">A shift has one learning round, so later failures stay in the bank.</p>}
    </section>
    <div className="grid gap-6 min-[900px]:grid-cols-2">
      <Reveal><Card variant="outlined" className="h-full space-y-2"><SectionHeader title="Success so far" />
        {story.points.length === 0 ? <p className="m-0 text-body-m text-on-surface-variant">{events.length ? 'No incident has finished yet.' : 'Waiting for the first incident.'}</p> : <SuccessLine points={story.points} total={total} />}
        {story.banked > 0 && <p className="m-0 text-body-m text-on-surface"><Icon name="inventory_2" size={18} className="mr-1 align-text-bottom" />{story.banked} failure{story.banked === 1 ? '' : 's'} in the bank, kept to learn from together.</p>}
        {story.reruns.length > 0 && <div className="space-y-1 border-t border-outline-variant pt-2"><div className="text-label-l text-on-surface-variant">The cases it learned from, tried again</div>
          <StaggerList className="space-y-1" gap={0.08}>{story.reruns.map(r => <div key={r.index} className="flex items-center gap-2 text-body-m"><Icon name="cancel" size={18} className="text-error" /><Icon name="arrow_forward" size={16} className="text-outline" /><Icon name={r.after ? 'verified' : 'cancel'} size={18} fill className={r.after ? 'text-success' : 'text-error'} /><span className="min-w-0 truncate">{(r.title ?? 'Incident').replace(/ at \d\d:\d\d UTC$/, '')}: {r.after ? 'now proven' : 'still not proven'}</span></div>)}</StaggerList>
          <p className="m-0 text-label-m text-on-surface-variant">These are cases the improver saw. Trying them again shows whether the fix works on them, not that it holds on new incidents.</p></div>}
      </Card></Reveal>
      <Reveal delay={0.05}><Card variant="outlined" className="h-full space-y-2"><SectionHeader title="Where each version came from" />
        {!versions ? <Skeleton className="h-24 w-full" /> : <VersionTree items={versions.items} champion={story.championNow ?? versions.active_version} marks={marks} />}</Card></Reveal>
    </div>
    <section aria-labelledby="loop-title"><SectionHeader id="loop-title" title="The loop" supporting="Each part lights up from the events of the step in focus." />
      {runId ? <><LiveGraph views={views} />{runId && <p className="m-0 mt-2 text-label-m"><Link href={`/live?run=${encodeURIComponent(runId)}`} className="text-primary underline">Open this step on its own</Link></p>}</> : <Card variant="outlined" className="text-body-m text-on-surface-variant">The loop appears when the first incident starts.</Card>}
    </section>
    {shift?.error && <Banner icon={<Icon name="error" />}>{shift.error}</Banner>}
    {!ended && !finished && events.length === 0 && <Skeleton className="h-8 w-48" />}
  </div>
}
