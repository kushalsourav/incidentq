'use client'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { motion, useInView, useReducedMotion } from '@/components/motion'
import { Button, Card, Chip, EmptyState, LinearProgress, Select, Skeleton, Verdict } from '@/components/ui'
import { Flag, Icon, RotateCw } from '@/components/ui/icons'
import { api, postJson, type AgentVersion, type AgentVersions, type Benchmark, type Run, type Step } from '@/lib/api'
import { latestByVersion, rightCount, totalCount, versionOrder } from '@/lib/benchmarks'
import { cachedGet, classifyRun, pickLatestRun, type Outcome } from '@/lib/cases'
import { fmtDate, plural } from '@/lib/fmt'
import { foundOf, shortAction, splitPoint } from '@/lib/investigation'
import { buildReplay, type Replay, type ReplayStep } from '@/lib/replay'
import { dur, ease } from '@/lib/theme'
import { parentOf } from '@/lib/evolution'
import { whatChanged } from '@/lib/versionDiff'
import { useCase } from './CaseContext'
const TICK_MS = 750
type Lane = { version: string; run: Run; replay: Replay }
const CARD_WORD: Record<string, string> = { proven: 'Proven', wrong: 'Wrong cause', ranout: 'Stopped without an answer', guessing: 'Not proven', nocause: 'Not enough evidence', undetermined: 'Not enough evidence', declined: 'Correctly declined', unscored: 'Not scored', pending: 'Not investigated' }
const evidenceRead = (r: Replay) => new Set(r.steps.flatMap(s => s.readIds)).size
// ---------------------------------------------------------------- one version's result
function ResultCard({ version, lane, outcome, model, winner, show }: { version: string; lane: Lane | null; outcome: Outcome | null; model: string | null; winner: boolean; show: boolean }) {
  const { refresh, incident } = useCase()
  const { health } = useApp()
  const readOnly = !!health?.read_only
  const available = health?.ai_investigator_available !== false
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [runId, setRunId] = useState<string | null>(null)
  // a run started here is followed until it ends, then the case reloads so the card fills in
  useEffect(() => {
    if (!runId) return
    let live = true
    const t = window.setInterval(async () => {
      try {
        const r = await api<Run>(`/api/investigations/${encodeURIComponent(runId)}`)
        if (live && ['succeeded', 'failed', 'timed_out', 'limit_reached', 'cancelled'].includes(r.status)) { setRunId(null); refresh() }
      } catch { /* try again on the next tick */ }
    }, 3000)
    return () => { live = false; window.clearInterval(t) }
  }, [runId, refresh])
  const start = async () => {
    setBusy(true); setError('')
    try { const r = await postJson<Run>(`/api/incidents/${encodeURIComponent(incident.id)}/investigations`, { agent_version: version }); setRunId(r.id) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  if (!lane) return <Card variant="outlined" className="flex flex-col gap-3" aria-label={`${version}, no saved run`}>
    <div className="flex items-center justify-between gap-2"><span className="text-title-l text-on-surface">{version}</span><Chip>No saved run</Chip></div>
    <p className="m-0 text-body-m text-on-surface-variant">{version} has not investigated this case yet.</p>
    {runId ? <div className="space-y-2"><LinearProgress indeterminate label={`Running ${version}`} /><p className="m-0 text-body-s text-on-surface-variant">Running {version} on this case. The card fills in when it finishes.</p></div>
      : <div className="flex flex-col items-start gap-2"><Button variant="filled" onClick={start} disabled={busy || readOnly || !available} icon={<Icon name={busy ? 'progress_activity' : 'play_arrow'} size={18} className={busy ? 'animate-spin motion-reduce:animate-none' : ''} />}>Run {version} on this case</Button>
        {(readOnly || !available) && <span className="text-body-s text-on-surface-variant">{readOnly ? 'This is a read-only demo, so nothing new can be started.' : 'No investigator model is set up, so nothing new can be started.'}</span>}</div>}
    {error && <p role="alert" className="m-0 text-body-s text-error">{error}</p>}
  </Card>
  const o = outcome ?? classifyRun(lane.run, null)
  const max = lane.run.limits?.max_steps
  return <Card variant={winner && show ? 'elevated' : 'outlined'} className="flex flex-col gap-3" aria-label={`${version}, saved run`}>
    <div className="flex items-center justify-between gap-2"><span className="text-title-l text-on-surface">{version}</span><span className="text-label-m text-on-surface-variant">{fmtDate(lane.run.created_at)}</span></div>
    <div className="min-h-10">{show ? <Verdict kind={o.kind === 'pending' ? 'unscored' : o.kind} delay={0.05}>{o.kind === 'ranout' ? o.label : (CARD_WORD[o.kind] ?? o.label)}</Verdict> : <span className="text-body-m text-on-surface-variant">Racing…</span>}</div>
    <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body-m">
      <dt className="text-on-surface-variant">Model</dt><dd className="m-0 truncate" title={model ?? undefined}>{model ?? lane.run.model_id}</dd>
      {o.score != null && <><dt className="text-on-surface-variant">Referee&rsquo;s score</dt><dd className="m-0">{Math.round(o.score)}</dd></>}
      <dt className="text-on-surface-variant">Steps used</dt><dd className="m-0">{lane.replay.steps.length}{max ? ` of ${max} allowed` : ''}</dd>
      <dt className="text-on-surface-variant">Evidence read</dt><dd className="m-0">{plural(evidenceRead(lane.replay), 'piece')}</dd>
    </dl>
  </Card>
}
// ---------------------------------------------------------------- the two runs, side by side
const Cell = ({ step, ended, version }: { step: ReplayStep | undefined; ended: string; version: string }) => step
  ? <div className="min-w-0"><div className="text-body-m text-on-surface">{shortAction(step)}</div><div className="text-body-s text-on-surface-variant">{foundOf(step).line}</div></div>
  : <div className="text-body-s italic text-on-surface-variant">{version} {ended}</div>
function SideBySide({ a, b, tick, show, ended }: { a: Lane; b: Lane; tick: number; show: boolean; ended: (l: Lane) => string }) {
  const reduce = useReducedMotion()
  const split = useMemo(() => splitPoint(a.replay.steps, b.replay.steps), [a, b])
  const rows = Math.max(a.replay.steps.length, b.replay.steps.length)
  const at = split.at
  const shared = a.replay.steps.slice(0, split.same)
  const list = at == null ? [] : Array.from({ length: rows - at }, (_, i) => at + i)
  const visible = (i: number) => reduce || tick > i
  const sameStory = at == null
  return <div className="space-y-3">
    {shared.length > 0 && <motion.div initial={reduce ? false : { opacity: 0 }} animate={{ opacity: 1 }} className="rounded-md bg-surface-container px-4 py-3 text-body-m text-on-surface-variant">
      <b className="font-medium text-on-surface">{sameStory ? 'Both versions did exactly the same thing here.' : `The first ${plural(shared.length, 'step')} were the same.`}</b> {shared.map(shortAction).join(' \u2192 ')}.</motion.div>}
    {!sameStory && <div className="overflow-hidden rounded-md border border-outline-variant" role="table" aria-label="Where the two versions split">
      <div role="row" className="grid grid-cols-2 border-b border-outline-variant bg-surface-container-high px-4 py-2 text-label-l text-on-surface"><span role="columnheader">{a.version}</span><span role="columnheader">{b.version}</span></div>
      {list.map((i, n) => visible(n) && <motion.div role="row" key={i} initial={reduce ? false : { opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.medium2, ease: ease.decelerate }}
        className={'grid grid-cols-2 gap-4 border-b border-outline-variant px-4 py-3 last:border-b-0 ' + (n === 0 ? 'bg-secondary-container/50' : '')}>
        {n === 0 && <div className="col-span-2 -mb-2 flex items-center gap-1 text-label-m text-on-secondary-container"><Icon name="call_split" size={18} />Here they split</div>}
        <div role="cell"><Cell step={a.replay.steps[i]} ended={ended(a)} version={a.version} /></div>
        <div role="cell"><Cell step={b.replay.steps[i]} ended={ended(b)} version={b.version} /></div>
      </motion.div>)}
    </div>}
    {show && <div className="grid grid-cols-2 gap-4" aria-label="How each version ended">{[a, b].map(l => <span key={l.version} className="text-label-m text-on-surface-variant">{l.version} ended: {l.replay.outcome === 'answered' ? 'wrote an answer' : l.replay.outcome === 'limit' ? 'used all its lookups without an answer' : 'stopped without an answer'}</span>)}</div>}
  </div>
}
export function VersionRace() {
  const { runs, evalByRun } = useCase()
  const reduce = useReducedMotion()
  const root = useRef<HTMLDivElement>(null)
  const inView = useInView(root, { once: true, amount: 0.3 })
  const [catalog, setCatalog] = useState<AgentVersion[]>([])
  const [benchmarks, setBenchmarks] = useState<Benchmark[]>([])
  const byVersion = useMemo(() => {
    const m = new Map<string, Run>()
    ;[...new Set(runs.map(r => r.agent_config_version))].forEach(v => { const pick = pickLatestRun(runs.filter(r => r.agent_config_version === v)); if (pick) m.set(v, pick) })
    return m
  }, [runs])
  const versions = useMemo(() => [...new Set([...catalog.filter(v => v.valid).map(v => v.version), ...byVersion.keys()])].sort(versionOrder), [catalog, byVersion])
  const [a, setA] = useState('')
  const [b, setB] = useState('')
  const [steps, setSteps] = useState<Record<string, Step[]>>({})
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const [running, setRunning] = useState(false)
  const started = useRef(false)
  useEffect(() => { cachedGet<AgentVersions>('/api/agent-versions').then(v => setCatalog(v.items)).catch(() => setCatalog([])) }, [])
  useEffect(() => { cachedGet<{ items: Benchmark[] }>('/api/benchmarks').then(r => setBenchmarks(r.items)).catch(() => setBenchmarks([])) }, [])
  // the default pair: the first version that has a saved run here against the newest one
  useEffect(() => {
    const have = [...byVersion.keys()].sort(versionOrder)
    if (!versions.length) return
    setA(cur => (versions.includes(cur) ? cur : have[0] ?? versions[0]))
    setB(cur => (versions.includes(cur) && cur ? cur : have.length > 1 ? have[have.length - 1] : versions.find(v => v !== (have[0] ?? versions[0])) ?? ''))
  }, [versions, byVersion])
  // steps of the picked runs
  useEffect(() => {
    let live = true
    setError('')
    ;[a, b].filter(Boolean).forEach(v => {
      const run = byVersion.get(v)
      if (!run || steps[run.id]) return
      cachedGet<{ items: Step[] }>(`/api/investigations/${encodeURIComponent(run.id)}/steps`).then(r => { if (live) setSteps(s => ({ ...s, [run.id]: r.items })) }).catch(e => { if (live) setError(e instanceof Error ? e.message : String(e)) })
    })
    return () => { live = false }
  }, [a, b, byVersion, steps])
  const lane = useCallback((v: string): Lane | null => { const run = byVersion.get(v); return run && steps[run.id] ? { version: v, run, replay: buildReplay(run, steps[run.id]) } : null }, [byVersion, steps])
  const la = lane(a), lb = lane(b)
  const loadingLanes = (!!a && byVersion.has(a) && !la) || (!!b && byVersion.has(b) && !lb)
  const both = la && lb ? { a: la, b: lb } : null
  const split = useMemo(() => (both ? splitPoint(both.a.replay.steps, both.b.replay.steps) : null), [both])
  const rows = both ? Math.max(both.a.replay.steps.length, both.b.replay.steps.length) : 0
  const total = split && split.at != null ? rows - split.at : 0
  const done = !both || reduce || tick >= total
  const oa = la ? classifyRun(la.run, evalByRun[la.run.id] ?? null) : null
  const ob = lb ? classifyRun(lb.run, evalByRun[lb.run.id] ?? null) : null
  const winner = oa && ob && done ? (isRight(oa) && !isRight(ob) ? a : isRight(ob) && !isRight(oa) ? b : null) : null
  const identical = !!both && !!split && split.at == null && !!oa && !!ob && oa.kind === ob.kind
  useEffect(() => {
    if (!running || !both) return
    if (tick >= total) { setRunning(false); return }
    const t = window.setTimeout(() => setTick(n => n + 1), TICK_MS)
    return () => window.clearTimeout(t)
  }, [running, tick, total, both])
  useEffect(() => { if (inView && both && !started.current && !reduce) { started.current = true; setTick(0); setRunning(true) } }, [inView, both, reduce])
  const again = () => { setTick(0); setRunning(true) }
  const restart = () => { started.current = true; setTick(0); setRunning(true) }  // a new pair plays from the start (and plays at all, even if the first race already ran)
  useEffect(() => {
    const h = (e: Event) => { if ((e as CustomEvent<{ action: string }>).detail?.action === 'race') { started.current = true; setTick(0); setRunning(true) } }
    window.addEventListener('iiq:tour', h)
    return () => window.removeEventListener('iiq:tour', h)
  }, [])
  const [older, newer] = a && b && versionOrder(a, b) > 0 ? [b, a] : [a, b]  // the newer version is the one that "added" something
  // "What v7 added over v4": the newer version is always compared with its own parent, whichever version it is raced against.
  const newerVersion = catalog.find(v => v.version === newer)
  const parentVersion = newerVersion ? parentOf(newerVersion, catalog) : null
  const changes = useMemo(() => whatChanged(parentVersion ?? undefined, newerVersion), [parentVersion, newerVersion])
  // The bottom line is the ten incidents: the five unseen ones (never seen while tuning) and the four practice ones, newer version first.
  const overall = useMemo(() => {
    if (!older || !newer) return null
    const sets = [{ split: 'heldout', label: 'Unseen incidents' }, { split: 'dev', label: 'Practice incidents' }]
    const lines = sets.map(s => {
      const by = latestByVersion(benchmarks, 'catalog', s.split)
      const x = by.get(newer), y = by.get(older)
      return x && y && totalCount(x) && totalCount(y) ? `${s.label}: ${newer} ${rightCount(x)} of ${totalCount(x)}, ${older} ${rightCount(y)} of ${totalCount(y)}.` : null
    }).filter((l): l is string => !!l)
    return lines.length ? lines.join(' ') : null
  }, [benchmarks, older, newer])
  if (!versions.length && !runs.length) return <EmptyState icon={<Flag size={22} />} title="No version has investigated this case yet">When two versions of the investigator have each run on it, they are compared here.</EmptyState>
  const models = (v: string) => byVersion.get(v)?.model_id ?? null
  return <div ref={root} data-tour="race" className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="m-0 flex flex-wrap items-center gap-2 text-body-m text-on-surface-variant"><Chip>Replay of a saved run</Chip>The same case, two versions of the investigator.</p>
      {versions.length > 1 && <div className="flex items-center gap-2 text-body-m text-on-surface-variant">
        <Select aria-label="First version" value={a} onChange={e => { setA(e.target.value); restart() }} className="!w-auto">{versions.map(v => <option key={v} value={v}>{v}{byVersion.has(v) ? '' : ' (no saved run)'}</option>)}</Select>vs
        <Select aria-label="Second version" value={b} onChange={e => { setB(e.target.value); restart() }} className="!w-auto">{versions.filter(v => v !== a).map(v => <option key={v} value={v}>{v}{byVersion.has(v) ? '' : ' (no saved run)'}</option>)}</Select></div>}
    </div>
    {error ? <EmptyState tone="error" icon={<Flag size={22} />} title="The comparison could not be set up">{error}</EmptyState>
      : loadingLanes ? <div className="grid grid-cols-2 gap-4 max-[900px]:grid-cols-1"><Skeleton className="h-[200px]" /><Skeleton className="h-[200px]" /></div>
      : <div className={'grid gap-4 max-[900px]:grid-cols-1 ' + (a && b ? 'grid-cols-2' : 'grid-cols-1 max-w-[560px]')}>
        {[a, b].filter(Boolean).map(v => <ResultCard key={v} version={v} lane={lane(v)} outcome={(v === a ? oa : ob)} model={models(v)} winner={winner === v} show={done} />)}</div>}
    {identical && done && <motion.p initial={reduce ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="m-0 rounded-md bg-surface-container-highest px-4 py-3 text-title-m text-on-surface">{a} and {b} did exactly the same on this case, step for step, and ended the same way. Nothing to race here.</motion.p>}
    {changes.length > 0 && <Card variant="filled" className="flex flex-col gap-2" aria-label={`What ${newer} added over ${parentVersion?.version}`}>
      <h3 className="m-0 text-title-m text-on-surface">What {newer} added over {parentVersion?.version}</h3>
      <ul className="m-0 list-none space-y-1 p-0">{changes.map(c => <li key={c} className="flex items-start gap-2 text-body-m text-on-surface"><Icon name="arrow_right_alt" size={20} className="mt-0.5 text-primary" />{c}</li>)}</ul>
      <Link href="/agent" className="text-label-l">See every version on Your agent</Link>
    </Card>}
    {both && !identical && !loadingLanes && <div className="space-y-2"><h3 className="m-0 text-title-m text-on-surface">Where they split</h3><SideBySide a={both.a} b={both.b} tick={tick} show={done} ended={l => (l.replay.outcome === 'answered' ? 'had already written its answer' : l.replay.outcome === 'limit' ? 'used all its lookups without an answer' : 'stopped here')} /></div>}
    {overall && <p className="m-0 text-body-m text-on-surface-variant">{overall}</p>}
    <div className="flex flex-wrap items-center gap-3">
      {both && !identical && <Button variant="tonal" onClick={again} icon={<RotateCw size={18} />}>Race again</Button>}
    </div>
  </div>
}
const isRight = (o: Outcome) => o.kind === 'proven' || o.kind === 'declined'
