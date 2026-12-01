'use client'
import { useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { Reveal } from '@/components/motion'
import { Grid12, PageHeader, SectionHeader } from '@/components/shell'
import { Banner, Button, Card, Chip, ListItem, SegmentedButton, Select, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { api } from '@/lib/api'
import { listTitle } from '@/lib/cases'
import { decide, derive, lastOf, listRuns, startLive, stopReplay, useRun, useRunStream, type OrchRun } from '@/lib/live'
import { DraftPanel } from './DraftPanel'
import { IncomingChart } from './IncomingChart'
import { LiveGraph } from './LiveGraph'

const SPEEDS = [1, 10, 30, 120]
const OUTCOME_WORDS: Record<string, string> = {
  passed: 'The investigator\u2019s answer passed the referee, so there was nothing to improve.',
  no_anomaly: 'The stream ended and the detector rules found nothing to investigate.',
  budget: 'Stopped: not enough free-model requests were left today. The daily limit resets at 00:00 UTC.',
  draft_rejected: 'The improver\u2019s draft failed the validator twice, so no version was written.',
  gate_blocked: 'The gate blocked the candidate version.',
  human_rejected: 'A person rejected the candidate version.',
  activated: 'A person approved the candidate and it is now the active version.',
  failed: 'The run stopped because of an error.',
}
const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })

/** Live: a real dataset issue streams in, rules watch it, an investigator agent looks into it, a referee judges it, and an improver agent may draft a better version. A person decides. */
export function LiveScreen() {
  const { health, incidents } = useApp()
  const readOnly = !!health?.read_only
  const router = useRouter()
  const params = useSearchParams()
  const runId = params.get('run')
  const [paced, setPaced] = useState<number | null>(null)
  const [speed, setSpeed] = useState(10)
  const [issue, setIssue] = useState('')
  const [candidates, setCandidates] = useState<{ id: string; title: string; replayed: boolean }[]>([])
  const [runs, setRuns] = useState<OrchRun[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { events, ended } = useRunStream(runId, paced)
  const statusKey = events.filter(e => ['node_finished', 'awaiting_approval', 'run_finished', 'approval_recorded', 'anomaly_detected', 'replay_started'].includes(e.kind)).length
  const { run, reload } = useRun(runId, statusKey)
  const views = useMemo(() => derive(events), [events])
  const titles = useMemo(() => new Map(incidents.map(i => [i.id, listTitle(i)])), [incidents])
  const refreshRuns = useCallback(() => { listRuns().then(setRuns).catch(() => setRuns([])) }, [])
  useEffect(() => { refreshRuns() }, [refreshRuns, runId, run?.status])
  useEffect(() => { api<{ items: { id: string; title: string; replayed: boolean }[] }>('/api/live/candidates?dataset=petshop').then(r => setCandidates(r.items)).catch(() => setCandidates([])) }, [runId])
  const anomaly = lastOf(events, 'anomaly_detected')?.data
  const band = anomaly?.window_start ? { from: Date.parse(anomaly.window_start) - 2 * 60_000, to: Date.parse(anomaly.window_end ?? anomaly.window_start) + 5 * 60_000 } : null
  const finishedEv = lastOf(events, 'run_finished')?.data
  const finished = run?.status === 'completed' || run?.status === 'failed' || !!finishedEv
  const investigated = lastOf(events, 'agent_finished' as string) && events.filter(e => e.kind === 'agent_finished' && e.data.agent === 'investigator').pop()?.data
  const streaming = run?.replay?.status === 'running'
  const go = (id: string | null) => router.replace(id ? `/live?run=${encodeURIComponent(id)}` : '/live', { scroll: false })
  const start = async (next?: string) => {
    setBusy(true); setError('')
    try { const r = await startLive(speed, next ?? (issue || undefined)); setPaced(null); go(r.id) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const onDecide = async (approve: boolean, reason: string) => {
    if (!runId) return
    setBusy(true); setError('')
    try { await decide(runId, approve, reason); reload() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const outcome = finishedEv?.outcome ?? (run?.state as { outcome?: string } | undefined)?.outcome
  const counts = (n: number) => `${n} ${n === 1 ? 'issue' : 'issues'}`
  const used = candidates.filter(c => c.replayed).length
  return <div className="space-y-6">
    <PageHeader title="Live" supporting="A real dataset issue streams in. Rules watch it, an investigator agent looks into it, a referee judges the answer, and an improver agent may draft a better version. A person decides." />
    <Card variant="outlined" className="space-y-3">
      {readOnly && <Banner icon={<Icon name="lock" />}>This is a read-only demo. Starting a replay is switched off, but saved runs replay below.</Banner>}
      <div className="flex flex-wrap items-center gap-3">
        <Select label="Issue" aria-label="Issue to stream" value={issue} onChange={e => setIssue(e.target.value)} className="w-full min-[700px]:w-[420px]" disabled={readOnly}>
          <option value="">Next unseen real AWS issue</option>{candidates.map(c => <option key={c.id} value={c.id}>{(titles.get(c.id) ?? c.title.replace('PetShop ', ''))}{c.replayed ? ' (replayed before)' : ''}</option>)}</Select>
        <SegmentedButton ariaLabel="Replay speed" value={String(speed)} onChange={v => setSpeed(Number(v))} options={SPEEDS.map(s => ({ value: String(s), label: `${s}×` }))} />
        <Button variant="filled" icon={<Icon name="play_arrow" size={18} />} disabled={readOnly || busy || run?.status === 'running' || run?.status === 'awaiting_approval'} onClick={() => start()}>Start replay</Button>
        {streaming && run?.replay && <Button variant="text" onClick={() => stopReplay(run.replay!.id).then(reload)}>Stop streaming</Button>}
        <span className="text-label-m text-on-surface-variant">At 1× one minute of the dataset takes one second.{candidates.length > 0 && ` ${counts(candidates.length - used)} unseen.`}</span>
      </div>
      {error && <Banner icon={<Icon name="error" />}><span role="alert">{error}</span></Banner>}
    </Card>
    {!runId ? <Card variant="outlined" large className="grid min-h-48 place-items-center text-center"><div className="space-y-2"><Icon name="sensors" size={40} className="text-primary" /><p className="m-0 max-w-[60ch] text-body-l text-on-surface">Start a replay to watch a real issue go through the whole loop, or open a saved run below.</p></div></Card> : <>
      <div className="flex flex-wrap items-center gap-2">
        {finished && <Chip icon={<Icon name="history" size={16} />}>Replay of a saved run</Chip>}
        {run && <Chip>{run.mode === 'live' ? 'Started from a dataset issue' : 'Started from a saved proposal'}</Chip>}
        {run?.active_version && <Chip>Investigator {run.active_version}</Chip>}
        {finished && <Button variant="tonal" icon={<Icon name="replay" size={18} />} onClick={() => setPaced(p => (p ? null : 6))}>{paced ? 'Show the final picture' : 'Replay it step by step'}</Button>}
      </div>
      <Grid12>
        <div className="col-span-4 min-[600px]:col-span-8 min-[1200px]:col-span-5"><Reveal><Card variant="outlined"><SectionHeader title="Incoming data" /><IncomingChart incidentId={run?.incident_id ?? null} streaming={!!streaming} band={band} /></Card></Reveal></div>
        <div className="col-span-4 min-[600px]:col-span-8 min-[1200px]:col-span-7"><Reveal delay={0.05}><Card variant="outlined" className="h-full space-y-3">
          <SectionHeader title="What is happening" />
          {!run ? <Skeleton className="h-24 w-full" /> : <div className="space-y-2 text-body-l text-on-surface" aria-live="polite">
            {run.status === 'running' && !finished && <p className="m-0 flex items-center gap-2"><Icon name="progress_activity" className="animate-spin motion-reduce:animate-none text-primary" />{Object.values(views).find(v => v.state === 'running')?.line || 'Working…'}</p>}
            {anomaly && <p className="m-0">A rule fired at {new Date(anomaly.window_start).toISOString().slice(11, 16)} UTC: {anomaly.summary}. It says something changed, not why.</p>}
            {investigated && <p className="m-0">{investigated.answer_status === 'diagnosed' ? 'The investigator named a cause' : investigated.answer_status === 'insufficient_evidence' ? 'The investigator said there was not enough evidence' : `The investigator ended without an answer (${investigated.failure_reason ?? investigated.status})`}
              {investigated.confidence != null && investigated.answer_status ? `, rating its own confidence ${Math.round(investigated.confidence * 100)}% (the model\u2019s own estimate).` : '.'}</p>}
            {(() => { const j = lastOf(events, 'judge_result')?.data; return j ? <p className="m-0">The referee {j.scored ? (j.passed ? 'passed the answer' : 'did not pass the answer') : 'had nothing to score'}{j.note ? `. ${j.note}` : '.'}</p> : null })()}
            {outcome && <p className="m-0 font-medium">{OUTCOME_WORDS[outcome] ?? outcome}{finishedEv?.message && outcome === 'failed' ? ` ${finishedEv.message}` : ''}</p>}
          </div>}
        </Card></Reveal></div>
      </Grid12>
      <section aria-labelledby="graph-title"><SectionHeader id="graph-title" title="The loop" supporting="Each part lights up from the events it produces." />
        <LiveGraph views={views} /></section>
      <section aria-labelledby="draft-title"><SectionHeader id="draft-title" title="The next version" supporting="Written by the improver agent, checked by rules, decided by a person." />
        <DraftPanel events={events} run={run} readOnly={readOnly} onDecide={onDecide} onNext={() => start()} busy={busy} /></section>
      {!ended && !finished && events.length === 0 && <Skeleton className="h-8 w-48" />}
    </>}
    <section aria-labelledby="runs-title"><SectionHeader id="runs-title" title="Saved runs" supporting="Each one replays from the events it stored." />
      {runs === null ? <Skeleton className="h-24 w-full" /> : runs.length === 0 ? <Card variant="outlined" className="text-body-m text-on-surface-variant">No run yet.</Card>
        : <Card variant="outlined" className="overflow-hidden !p-0"><ul className="m-0 list-none p-0">{runs.map((r, i) => <li key={r.id}>{i > 0 && <hr className="m-0 h-px border-0 bg-outline-variant" />}
          <ListItem lines={2} selected={r.id === runId} onClick={() => { setPaced(null); go(r.id) }} leading={<Icon name={r.mode === 'live' ? 'sensors' : 'build_circle'} size={24} />}
            headline={r.mode === 'live' ? 'Real AWS issue, streamed' : 'Improvement from a proposal'} supporting={`${when(r.created_at)} · investigator ${r.active_version ?? '?'}${r.candidate_version ? ` · drafted ${r.candidate_version}` : ''}`}
            trailing={<Chip selected={r.outcome === 'activated'}>{r.status === 'running' ? 'Running' : r.status === 'awaiting_approval' ? 'Waiting for you' : (r.outcome ?? r.status).replace(/_/g, ' ')}</Chip>} /></li>)}</ul></Card>}
    </section>
  </div>
}
