'use client'
import { Flag, RotateCw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CountUp, motion, useInView, useReducedMotion } from '@/components/motion'
import { Badge, Button, EmptyState, Select, Skeleton, Stamp } from '@/components/ui'
import { useElementWidth } from '@/components/ui/Chart'
import { buildXRayModel } from '@/components/xray/xrayModel'
import type { AgentVersions, Evidence, EvidencePage, Run, Step } from '@/lib/api'
import { versionOrder } from '@/lib/benchmarks'
import { cachedGet, outcomeOfRun, pickLatestRun } from '@/lib/cases'
import { plural } from '@/lib/fmt'
import { buildReplay, type Replay } from '@/lib/replay'
import { easeOut, palette } from '@/lib/theme'
import { useCase } from './CaseContext'

const TICK_MS = 1100

type Lane = { run: Run; replay: Replay }
/** Burst of teal particles from a point. */
function Burst({ x, y }: { x: number; y: number }) {
  const reduce = useReducedMotion()
  if (reduce) return null
  return <g pointerEvents="none">{Array.from({ length: 16 }, (_, i) => { const a = (i / 16) * Math.PI * 2, d = 28 + (i % 3) * 12
    return <motion.circle key={i} cx={x} cy={y} r={2.6} fill={i % 2 ? palette.proof : palette.fg} initial={{ opacity: 1, cx: x, cy: y }} animate={{ opacity: 0, cx: x + Math.cos(a) * d, cy: y + Math.sin(a) * d }} transition={{ duration: 0.9, ease: easeOut }} /> })}</g>
}

/** One mini stage: service lanes by time, markers light up as the run reads them, a cursor follows the active call. */
function MiniStage({ replay, events, pos, done }: { replay: Replay; events: { id: string; service: string; ms: number }[]; pos: number; done: boolean }) {
  const { ref, width } = useElementWidth<HTMLDivElement>(420)
  const reduce = useReducedMotion()
  const services = useMemo(() => { const seen: string[] = []; events.forEach(e => { if (!seen.includes(e.service)) seen.push(e.service) }); return seen }, [events])
  const t0 = Math.min(...events.map(e => e.ms)), t1 = Math.max(...events.map(e => e.ms)), span = t1 - t0 || 1
  const padL = 8, padR = 14, laneH = 26, h = Math.max(1, services.length) * laneH + 12
  const x = (ms: number) => padL + ((ms - t0) / span) * (width - padL - padR)
  const y = (svc: string) => 10 + services.indexOf(svc) * laneH + laneH / 2
  const read = new Set<string>(); replay.steps.slice(0, pos).forEach(s => s.readIds.forEach(id => read.add(id)))
  const cited = new Set(replay.cited)
  const active = pos > 0 && !done ? replay.steps[pos - 1] : null
  const byId = new Map(events.map(e => [e.id, e]))
  const tgt = active ? (active.readIds.map(id => byId.get(id)).find(Boolean) ?? null) : null
  const laneSvc = active && active.services !== 'all' ? active.services[0] : undefined
  const cur = tgt ? { x: x(tgt.ms), y: y(tgt.service) } : laneSvc && services.includes(laneSvc) ? { x: width / 2, y: y(laneSvc) } : { x: padL + 6, y: 10 }
  return <div ref={ref} className="w-full overflow-hidden rounded-xl border border-hairline bg-surface-2">
    <svg width={width} height={h} role="img" aria-label="Mini stage of the replay">
      {services.map((s, i) => <g key={s}><rect x={0} y={10 + i * laneH} width={width} height={laneH} fill={i % 2 ? palette.surface2 : palette.surface1} />
        <text x={padL} y={10 + i * laneH + 10} fontSize="12" fill={palette.fg3}>{s.length > 18 ? s.slice(0, 17) + '…' : s}</text></g>)}
      {events.map(e => { const on = read.has(e.id), isCited = done && cited.has(e.id), dim = done && on && !cited.has(e.id)
        return <g key={e.id} transform={`translate(${x(e.ms)},${y(e.service)})`} opacity={dim ? 0.35 : 1}>
          {on && <motion.circle r={9} fill={palette.proof} fillOpacity={0.15} stroke={palette.proof} strokeWidth={isCited ? 2 : 1} initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 14 }} />}
          <circle r={3.2} fill={on ? palette.proof : palette.fg3} /></g> })}
      {!done && <motion.g initial={false} animate={{ x: cur.x, y: cur.y }} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 110, damping: 18 }}>
        <circle r={11} fill={palette.claim} opacity={0.2} /><circle r={4.5} fill={palette.claim} style={{ filter: 'drop-shadow(0 0 6px rgba(167,139,250,.9))' }} /></motion.g>}
    </svg>
  </div>
}

function LaneCard({ lane, tick, maxSteps, events, label, capped }: { capped: boolean; lane: Lane; tick: number; maxSteps: number; events: { id: string; service: string; ms: number }[]; label: string }) {
  const total = lane.replay.steps.length
  const pos = Math.min(tick, total)
  const done = tick >= total
  const o = outcomeOfRun(lane.run, capped)
  const { ref, width } = useElementWidth<HTMLDivElement>(420)
  const answered = lane.replay.outcome === 'answered'
  const stampText = answered ? (o.kind === 'proven' ? `Proven in ${plural(total, 'step')}` : o.kind === 'guessing' ? `Caught guessing in ${plural(total, 'step')}` : o.kind === 'insufficient' ? `Not enough evidence in ${plural(total, 'step')}` : o.kind === 'partly' ? `Partly proven in ${plural(total, 'step')}` : `Answered in ${plural(total, 'step')}`) : lane.replay.outcome === 'limit' ? `Ran out of steps at ${total}` : `Ended after ${plural(total, 'step')}`
  const kind = answered ? (o.kind === 'pending' ? 'unscored' : o.kind) : 'unscored'
  const trackW = Math.max(100, width - 8), finishX = trackW - 6
  const runnerX = Math.min(pos / Math.max(1, maxSteps), 1) * (finishX - 10) + 4
  const crossed = done && answered
  return <div className="min-w-0 rounded-2xl border border-hairline bg-surface-1 p-4 shadow-edge">
    <div className="mb-3 flex items-center justify-between gap-2"><span className="text-[22px] font-medium leading-none">{label}</span>
      <span className="font-mono text-xs text-fg-3">step <CountUp value={pos} duration={0.3} /> of {total}</span></div>
    <MiniStage replay={lane.replay} events={events} pos={pos} done={done} />
    <div ref={ref} className="mt-4">
      <svg width={trackW} height={34} role="img" aria-label="Race track">
        <line x1={4} x2={finishX} y1={20} y2={20} stroke={palette.hairline} strokeWidth={2} />
        <line x1={finishX} x2={finishX} y1={6} y2={34} stroke={palette.proof} strokeWidth={2} strokeDasharray="3 3" />
        <motion.circle r={7} cy={20} fill={crossed ? palette.proof : lane.replay.outcome === 'limit' && done ? palette.judge : palette.claim} animate={{ cx: crossed ? finishX : runnerX }} transition={{ duration: 0.8, ease: easeOut }} style={{ filter: 'drop-shadow(0 0 6px rgba(167,139,250,.6))' }} />
        {crossed && <Burst x={finishX} y={20} />}
      </svg>
    </div>
    <div className="mt-2 min-h-[56px]">{done && <Stamp kind={kind} size="md" delay={0.1}>{stampText}</Stamp>}</div>
  </div>
}

export function VersionRace() {
  const { incident, runs, summary } = useCase()
  const reduce = useReducedMotion()
  const root = useRef<HTMLDivElement>(null)
  const inView = useInView(root, { once: true, amount: 0.4 })
  const [catalog, setCatalog] = useState<string[]>([])
  const byVersion = useMemo(() => {
    const m = new Map<string, Run>()
    ;[...new Set(runs.map(r => r.agent_config_version))].forEach(v => { const pick = pickLatestRun(runs.filter(r => r.agent_config_version === v)); if (pick) m.set(v, pick) })
    return m
  }, [runs])
  const have = useMemo(() => [...byVersion.keys()].sort(versionOrder), [byVersion])
  const [a, setA] = useState<string>('')
  const [b, setB] = useState<string>('')
  const [lanes, setLanes] = useState<Lane[] | null>(null)
  const [events, setEvents] = useState<{ id: string; service: string; ms: number }[]>([])
  const [error, setError] = useState('')
  const [tick, setTick] = useState(0)
  const [running, setRunning] = useState(false)
  const started = useRef(false)

  useEffect(() => { cachedGet<AgentVersions>('/api/agent-versions').then(v => setCatalog(v.items.filter(i => i.valid).map(i => i.version))).catch(() => setCatalog([])) }, [])
  useEffect(() => {
    if (!have.length) return
    setA(cur => (have.includes(cur) ? cur : have[0])); setB(cur => (have.includes(cur) && cur !== have[0] ? cur : have.length > 1 ? have[have.length - 1] : ''))
  }, [have])

  const picks = useMemo(() => [a, b].filter((v, i, arr) => v && arr.indexOf(v) === i), [a, b])
  useEffect(() => {
    let cancelled = false
    setLanes(null); setError('')
    if (!picks.length) return
    Promise.all(picks.map(async v => { const run = byVersion.get(v) as Run; const st = await cachedGet<{ items: Step[] }>(`/api/investigations/${encodeURIComponent(run.id)}/steps`); return { run, replay: buildReplay(run, st.items) } as Lane }))
      .then(async ls => {
        if (cancelled) return
        let rows: Evidence[] = ls.flatMap(l => l.replay.stageRows)
        if (incident.event_count <= 400) { const page = await cachedGet<EvidencePage>(`/api/incidents/${encodeURIComponent(incident.id)}/evidence?limit=500&order=time`).catch(() => null); if (page) rows = page.items }
        const model = buildXRayModel(rows)
        if (!cancelled) { setEvents(model.events.filter(e => e.timeMs != null).map(e => ({ id: e.id, service: e.service, ms: e.timeMs as number }))); setLanes(ls) }
      }).catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)) })
    return () => { cancelled = true }
  }, [picks, byVersion, incident.id, incident.event_count])

  const maxTotal = lanes ? Math.max(...lanes.map(l => l.replay.steps.length), 1) : 1
  const limit = lanes ? Math.max(maxTotal, ...lanes.map(l => l.run.limits?.max_steps ?? 0)) : 1
  useEffect(() => {
    if (!running || !lanes) return
    if (tick >= maxTotal) { setRunning(false); return }
    const t = window.setTimeout(() => setTick(n => n + 1), TICK_MS)
    return () => window.clearTimeout(t)
  }, [running, tick, lanes, maxTotal])
  useEffect(() => { if (inView && lanes && !started.current && !reduce) { started.current = true; setTick(0); setRunning(true) } }, [inView, lanes, reduce])
  useEffect(() => { if (reduce && lanes) setTick(maxTotal) }, [reduce, lanes, maxTotal])
  const again = () => { setTick(0); setRunning(true) }
  useEffect(() => {
    const h = (e: Event) => { if ((e as CustomEvent<{ action: string }>).detail?.action === 'race') { started.current = true; setTick(0); setRunning(true) } }
    window.addEventListener('iiq:tour', h)
    return () => window.removeEventListener('iiq:tour', h)
  }, [])
  const missing = catalog.filter(v => !byVersion.has(v)).sort(versionOrder)

  if (!runs.length) return <EmptyState icon={<Flag size={22} />} title="No version has investigated this case yet">When two versions of the investigator have each run on it, they race here.</EmptyState>
  return <div ref={root} data-tour="race" className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="m-0 text-[13px] text-fg-2"><Badge tone="claim" className="mr-2">Replays of saved runs</Badge>Same case, different investigator versions.</p>
      {have.length > 1 && <div className="flex items-center gap-2 text-[13px] text-fg-2">
        <Select aria-label="First version" value={a} onChange={e => setA(e.target.value)} className="!w-auto">{have.map(v => <option key={v} value={v}>{v}</option>)}</Select>vs
        <Select aria-label="Second version" value={b} onChange={e => setB(e.target.value)} className="!w-auto">{have.filter(v => v !== a).map(v => <option key={v} value={v}>{v}</option>)}</Select></div>}
    </div>
    {error ? <EmptyState tone="danger" icon={<Flag size={22} />} title="The race could not be set up">{error}</EmptyState>
      : !lanes ? <div className="grid grid-cols-2 gap-5 max-[900px]:grid-cols-1"><Skeleton className="h-[320px]" /><Skeleton className="h-[320px]" /></div>
      : <div className={'grid gap-5 max-[900px]:grid-cols-1 ' + (lanes.length > 1 ? 'grid-cols-2' : 'grid-cols-1 max-w-[560px]')}>
        {lanes.map(l => <LaneCard key={l.run.id} lane={l} tick={tick} maxSteps={limit} events={events} label={l.run.agent_config_version} capped={!!summary.capped[l.run.id]} />)}</div>}
    <div className="flex flex-wrap items-center gap-3">
      <Button onClick={again} disabled={!lanes} icon={<RotateCw size={14} />}>Race again</Button>
      {lanes && lanes.length === 1 && missing.length > 0 && <span className="text-[13px] text-fg-3">{missing.length === 1 ? `${missing[0]} has` : `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]} have`} not been run on this case.</span>}
    </div>
  </div>
}
