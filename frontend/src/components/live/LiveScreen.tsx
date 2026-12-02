'use client'
import { useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { Reveal } from '@/components/motion'
import { Grid12, PageHeader, SectionHeader } from '@/components/shell'
import { Banner, Button, Card, Chip, ListItem, SegmentedButton, Select, Skeleton } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { api, type AgentVersions } from '@/lib/api'
import { listTitle } from '@/lib/cases'
import { decide, derive, getBudget, lastOf, repairFromEvents, listRuns, OUTCOME_BADGE, startLive, stopReplay, useRun, useRunStream, type Budget, type OrchRun } from '@/lib/live'
import { ServiceBoard } from '@/components/health/ServiceBoard'
import { RepairPreview } from '@/components/repair/RepairPreview'
import { useHealthFromEvents } from '@/lib/health'
import { DraftPanel } from './DraftPanel'
import { IncomingChart } from './IncomingChart'
import { LiveGraph } from './LiveGraph'
import { MakeActive } from './MakeActive'
import { AnsweredBy } from '@/components/AnsweredBy'
import { JudgeNote } from '@/components/StatusDetails'
import { ModelPicker } from '@/components/ModelPicker'
import { useModels } from '@/lib/models'
const SPEEDS = [1, 10, 30, 120]
const hasMetricTools = (v?: { tools: string[] | null; tool_specs?: unknown[] } | null) => !!v && ((v.tools ?? []).some(t => t === 'rank_metric_changes' || t === 'compare_windows') || (v.tool_specs?.length ?? 0) > 0)
const OUTCOME_WORDS: Record<string, string> = {
  replay_only: 'This replay did not use the improvement loop.',
  passed: 'The investigator\u2019s answer passed the referee, so there was nothing to improve.',
  no_anomaly: 'The stream ended and the detector rules found nothing to investigate.',
  budget: 'Stopped: not enough free-model requests were left today. The daily limit resets at 00:00 UTC.',
  draft_rejected: 'The improver\u2019s draft failed the validator twice, so no version was written.',
  gate_blocked: 'The gate blocked the candidate version.',
  human_rejected: 'A person rejected the candidate version.',
  activated: 'A person approved the candidate and it is now the active version.',
  failed: 'The run stopped because of an error.',
}
/** The rule's own numbers, as the detector recorded them. Nothing from the answer files. */
function warningText(a: Record<string, any>): string {
  const d = a.details as { metric?: string; baseline?: number; peak?: number; factor?: number; peak_at?: string } | null
  const metric = d?.metric ?? 'a metric', svc = String(a.service ?? 'a service').replace(/_AWS::.*$/, '').replace(/[_-]+/g, ' ')
  if (!d || d.baseline == null) return `Unknown warning: a rule fired on ${metric} of ${svc}.`
  const ms = /^latency/i.test(metric)
  const f = (v: number) => (ms ? `${Math.round(v * 1000)} ms` : String(Number(v.toPrecision(3))))
  return `Unknown warning: a rule fired on ${metric.replace('.', ' ')} of ${svc}: baseline ${f(d.baseline)}, now ${f(d.peak ?? 0)}${d.factor ? ` (${d.factor > 50 ? 'more than 50' : d.factor.toFixed(1)}×)` : ''}${d.peak_at ? ` at ${d.peak_at.slice(11, 16)} UTC` : ''}.`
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
  const [version, setVersion] = useState('')
  const { choice: model } = useModels()
  const [versions, setVersions] = useState<AgentVersions | null>(null)
  const [budget, setBudget] = useState<Budget | null>(null)
  const [makeActive, setMakeActive] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const { events, ended } = useRunStream(runId, paced)
  const statusKey = events.filter(e => ['node_finished', 'awaiting_approval', 'run_finished', 'approval_recorded', 'anomaly_detected', 'replay_started'].includes(e.kind)).length
  const { run, reload } = useRun(runId, statusKey)
  const views = useMemo(() => derive(events), [events])
  const boardHealth = useHealthFromEvents(events)
  const repair = useMemo(() => repairFromEvents(events), [events])
  const titles = useMemo(() => new Map(incidents.map(i => [i.id, listTitle(i)])), [incidents])
  const refreshRuns = useCallback(() => { listRuns().then(setRuns).catch(() => setRuns([])) }, [])
  useEffect(() => { refreshRuns() }, [refreshRuns, runId, run?.status])
  useEffect(() => { api<AgentVersions>('/api/agent-versions').then(setVersions).catch(() => setVersions(null)) }, [tick])
  useEffect(() => { setBudget(null); getBudget(version || undefined, model).then(setBudget).catch(() => setBudget(null)) }, [version, model, tick, run?.status])
  useEffect(() => { api<{ items: { id: string; title: string; replayed: boolean }[] }>('/api/live/candidates?dataset=petshop').then(r => setCandidates(r.items)).catch(() => setCandidates([])) }, [runId])
  const anomaly = lastOf(events, 'anomaly_detected')?.data
  const band = anomaly?.window_start ? { from: Date.parse(anomaly.window_start) - 2 * 60_000, to: Date.parse(anomaly.window_end ?? anomaly.window_start) + 5 * 60_000 } : null
  const finishedEv = lastOf(events, 'run_finished')?.data
  const finished = run?.status === 'completed' || run?.status === 'failed' || !!finishedEv
  const investigated = lastOf(events, 'agent_finished' as string) && events.filter(e => e.kind === 'agent_finished' && e.data.agent === 'investigator').pop()?.data
  const streaming = run?.replay?.status === 'running'
  const go = (id: string | null) => router.replace(id ? `/live?run=${encodeURIComponent(id)}` : '/live', { scroll: false })
  const activeVersion = versions?.active_version ?? ''
  const chosen = versions?.items.find(v => v.version === (version || activeVersion)) ?? null
  const suggestion = versions && !hasMetricTools(versions.items.find(v => v.version === activeVersion)) ? [...versions.items].filter(v => v.valid && hasMetricTools(v) && v.version !== activeVersion).sort((a, b) => (a.version === 'v4' ? -1 : b.version === 'v4' ? 1 : b.version.localeCompare(a.version)))[0] : undefined
  const loopOk = !!budget?.available && budget.sufficient_for_loop !== false
  const start = async (fullLoop: boolean, next?: string) => {
    setBusy(true); setError('')
    try { const r = await startLive(speed, { issue: next ?? (issue || undefined), version: version || undefined, fullLoop, model }); setPaced(null); go(r.id) } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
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
    <JudgeNote />
    <Card variant="outlined" className="space-y-3">
      {readOnly && <Banner icon={<Icon name="lock" />}>This is a read-only demo. Starting a replay is switched off, but saved runs replay below.</Banner>}
      <div className="flex flex-wrap items-center gap-3">
        <Select label="Issue" aria-label="Issue to stream" value={issue} onChange={e => setIssue(e.target.value)} className="w-full min-[700px]:w-[420px]" disabled={readOnly}>
          <option value="">Next unseen real AWS issue</option>{candidates.map(c => <option key={c.id} value={c.id}>{(titles.get(c.id) ?? c.title.replace('PetShop ', ''))}{c.replayed ? ' (replayed before)' : ''}</option>)}</Select>
        <SegmentedButton ariaLabel="Replay speed" value={String(speed)} onChange={v => setSpeed(Number(v))} options={SPEEDS.map(s => ({ value: String(s), label: `${s}×` }))} />
        <Select label="Investigator version" aria-label="Investigator version" value={version || activeVersion} onChange={e => setVersion(e.target.value === activeVersion ? '' : e.target.value)} className="w-44" disabled={readOnly || !versions}>
          {(versions?.items ?? []).filter(v => v.valid).map(v => <option key={v.version} value={v.version}>{v.version}{v.version === activeVersion ? ' (in use)' : ''}</option>)}</Select>
        <ModelPicker disabled={readOnly} />
        <Button variant="tonal" icon={<Icon name="play_arrow" size={18} />} disabled={readOnly || busy || run?.status === 'running' || run?.status === 'awaiting_approval'} onClick={() => start(false)}>Start replay</Button>
        <Button variant="filled" icon={<Icon name="all_inclusive" size={18} />} title={!loopOk ? (budget?.available === false ? budget.reason : 'Not enough free-model requests left today for a full loop') : ''}
          disabled={readOnly || busy || !loopOk || run?.status === 'running' || run?.status === 'awaiting_approval'} onClick={() => start(true)}>Run full loop</Button>
        {streaming && run?.replay && <Button variant="text" onClick={() => stopReplay(run.replay!.id).then(reload)}>Stop streaming</Button>}
        <span className="text-label-m text-on-surface-variant">At 1× one minute of the dataset takes one second.{candidates.length > 0 && ` ${counts(candidates.length - used)} unseen.`}</span>
      </div>
      {chosen && !hasMetricTools(chosen) && <Banner icon={<Icon name="warning" />}>{chosen.version} has no metric tools, and this data is metrics only. It can only search log rows, so expect it to run out of steps. {suggestion ? `${suggestion.version} has metric tools.` : ''}</Banner>}
      {suggestion && (version || activeVersion) === activeVersion && !readOnly && <Banner icon={<Icon name="swap_horiz" />} actions={<Button variant="text" onClick={() => setMakeActive(suggestion.version)}>Make {suggestion.version} active…</Button>}>
        The version in use ({activeVersion}) has no metric tools. {suggestion.version} does. The gate checks the change and a person confirms it.</Banner>}
      {version && version !== activeVersion && <Banner icon={<Icon name="info" />}>This run investigates with {version}. Improvement is still judged against the version in use ({activeVersion}), so the gate will not promote a draft made from {version}. Make {version} active first to improve it.</Banner>}
      {budget && <p className="m-0 text-label-m text-on-surface-variant" aria-live="polite">{budget.available
        ? budget.limited
          ? <>Free-model requests left today: <b className="font-medium text-on-surface">{budget.remaining}</b>{budget.limit ? ` of ${budget.limit}` : ''}. A full loop needs up to <b className="font-medium text-on-surface">{budget.estimate?.total}</b> plus a reserve of {budget.reserve}
              {budget.estimate ? ` (investigation ${budget.estimate.parts.investigation}, improver ${budget.estimate.parts.improver}, new version's benchmarks ${budget.estimate.parts.candidate_benchmarks}${budget.estimate.parts.parent_benchmarks_not_saved ? `, ${budget.estimate.parts.parent_benchmarks_not_saved} more for benchmarks of ${budget.version} that are not saved yet` : ''})` : ''}.
              {!loopOk ? ` Not enough for a full loop; the replay still works. The count resets at ${budget.resets_at ?? '00:00 UTC'}.` : ''}</>
          : 'This model has no daily limit.'
        : budget.reason}</p>}
      {error && <Banner icon={<Icon name="error" />}><span role="alert">{error}</span></Banner>}
    </Card>
    {makeActive && <MakeActive active={activeVersion} candidate={makeActive} open onClose={() => setMakeActive(null)} onDone={() => { setTick(t => t + 1) }} />}
    {!runId ? <Card variant="outlined" large className="grid min-h-48 place-items-center text-center"><div className="space-y-2"><Icon name="sensors" size={40} className="text-primary" /><p className="m-0 max-w-[60ch] text-body-l text-on-surface">Start a replay to watch a real issue go through the whole loop, or open a saved run below.</p></div></Card> : <>
      <div className="flex flex-wrap items-center gap-2">
        {finished && <Chip icon={<Icon name="history" size={16} />}>Replay of a saved run</Chip>}
        {run && <Chip>{run.mode === 'live' ? 'Started from a dataset issue' : 'Started from a saved proposal'}</Chip>}
        {run?.active_version && <Chip>Investigator {run.active_version}</Chip>}
        {finished && <Button variant="tonal" icon={<Icon name="replay" size={18} />} onClick={() => setPaced(p => (p ? null : 6))}>{paced ? 'Show the final picture' : 'Replay it step by step'}</Button>}
      </div>
      <Grid12>
        <div className="col-span-4 min-[600px]:col-span-8 min-[1200px]:col-span-5"><Reveal><Card variant="outlined"><SectionHeader title="Incoming data" /><IncomingChart incidentId={run?.incident_id ?? null} streaming={!!streaming} band={band} pausedAt={anomaly ? (anomaly.window_start ? Date.parse(anomaly.window_start) : null) : null} focus={anomaly?.details?.metric ? { service: anomaly.service, metric: anomaly.details.metric } : null} /></Card></Reveal></div>
        <div className="col-span-4 min-[600px]:col-span-8 min-[1200px]:col-span-7"><Reveal delay={0.05}><Card variant="outlined" className="h-full space-y-3">
          <SectionHeader title="What is happening" />
          {!run ? <Skeleton className="h-24 w-full" /> : <div className="space-y-2 text-body-l text-on-surface" aria-live="polite">
            {run.status === 'running' && !finished && <p className="m-0 flex items-center gap-2"><Icon name="progress_activity" className="animate-spin motion-reduce:animate-none text-primary" />{Object.values(views).find(v => v.state === 'running')?.line || 'Working…'}</p>}
            {anomaly && <p className="m-0">{anomaly.source === 'dataset_alarm' ? `An alarm from the dataset arrived at ${new Date(anomaly.window_start).toISOString().slice(11, 16)} UTC: ${anomaly.summary}.` : warningText(anomaly)} It says something changed, not why. The stream paused there, so the investigator saw only what had arrived.</p>}
            {investigated && <p className="m-0">{investigated.answer_status === 'diagnosed' ? 'The investigator named a cause' : investigated.answer_status === 'insufficient_evidence' ? 'The investigator said there was not enough evidence' : `The investigator ended without an answer (${investigated.failure_reason ?? investigated.status})`}
              {investigated.confidence != null && investigated.answer_status ? `, rating its own confidence ${Math.round(investigated.confidence * 100)}% (the model\u2019s own estimate).` : '.'}</p>}
            {investigated && (investigated.answered_by?.length ?? 0) > 0 && <p className="m-0 text-body-s text-on-surface-variant"><AnsweredBy items={investigated.answered_by} pinnedProvider={investigated.pinned_provider} /></p>}
            {(() => { const j = lastOf(events, 'judge_result')?.data; return j ? <p className="m-0">The referee {j.scored ? (j.passed ? 'passed the answer' : 'did not pass the answer') : 'had nothing to score'}{j.note ? `. ${j.note}` : '.'}</p> : null })()}
            {outcome && <p className="m-0 font-medium">{OUTCOME_WORDS[outcome] ?? outcome}{finishedEv?.message && outcome !== 'activated' ? ` ${finishedEv.message}` : ''}</p>}
            {finishedEv?.technical && <details className="text-label-m text-on-surface-variant"><summary className="cursor-pointer">Technical details</summary><pre className="m-0 mt-1 whitespace-pre-wrap font-mono text-label-s">{String(finishedEv.technical)}</pre></details>}
          </div>}
        </Card></Reveal></div>
      </Grid12>
      <section aria-labelledby="board-title"><SectionHeader id="board-title" title="Services right now" supporting="Each service against its own earlier readings, as the stream arrives." />
        <ServiceBoard health={boardHealth} loading={!boardHealth && run?.status === 'running'} /></section>
      <section aria-labelledby="graph-title"><SectionHeader id="graph-title" title="The loop" supporting="Each part lights up from the events it produces." />
        <LiveGraph views={views} /></section>
      <section aria-labelledby="repair-title"><SectionHeader id="repair-title" title="If the repair is applied" supporting="Only a proven cause can be repaired, and only with the cheapest action that can be undone." />
        <RepairPreview plan={repair.plan} explanation={repair.explanation} simulated={repair.simulated} readyAfterMinutes={repair.readyAfterMinutes} awaiting={run?.status === 'awaiting_approval' ? repair.awaiting : null}
          onDecide={onDecide} busy={busy} readOnly={readOnly} emptyText={run?.status === 'running' ? 'Repair planning starts when the referee has judged the answer.' : 'Repair planning not run yet.'} /></section>
      <section aria-labelledby="draft-title"><SectionHeader id="draft-title" title="The next version" supporting="Written by the improver agent, checked by rules, decided by a person." />
        <DraftPanel events={events} run={run} readOnly={readOnly} onDecide={onDecide} onNext={() => start(true)} busy={busy} /></section>
      {!ended && !finished && events.length === 0 && <Skeleton className="h-8 w-48" />}
    </>}
    <section aria-labelledby="runs-title"><SectionHeader id="runs-title" title="Saved runs" supporting="Each one replays from the events it stored." />
      {runs === null ? <Skeleton className="h-24 w-full" /> : runs.length === 0 ? <Card variant="outlined" className="text-body-m text-on-surface-variant">No run yet.</Card>
        : <Card variant="outlined" className="overflow-hidden !p-0"><ul className="m-0 list-none p-0">{runs.map((r, i) => <li key={r.id}>{i > 0 && <hr className="m-0 h-px border-0 bg-outline-variant" />}
          <ListItem lines={2} selected={r.id === runId} onClick={() => { setPaced(null); go(r.id) }} leading={<Icon name={r.mode === 'live' ? 'sensors' : 'build_circle'} size={24} />}
            headline={r.mode === 'live' ? 'Real AWS issue, streamed' : 'Improvement from a proposal'} supporting={`${when(r.created_at)} · investigator ${r.active_version ?? '?'}${r.candidate_version ? ` · drafted ${r.candidate_version}` : ''}`}
            trailing={<Chip selected={r.outcome === 'activated'}>{r.status === 'running' ? 'Running' : r.status === 'awaiting_approval' ? 'Waiting for you' : (OUTCOME_BADGE[r.outcome ?? ''] ?? (r.status === 'failed' ? 'Stopped: error' : 'Finished'))}</Chip>} /></li>)}</ul></Card>}
    </section>
  </div>
}
