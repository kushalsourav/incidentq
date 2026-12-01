'use client'
import { Flag, RotateCw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CountUp, motion, useInView, useReducedMotion } from '@/components/motion'
import { Badge, Button, EmptyState, Select, Skeleton, Stamp } from '@/components/ui'
import { useElementWidth } from '@/components/ui/Chart'
import { buildXRayModel } from '@/components/xray/xrayModel'
import type { AgentVersions, Evidence, EvidencePage, Run, Step } from '@/lib/api'
import { versionOrder } from '@/lib/benchmarks'
import { cachedGet, classifyRun, isGood, pickLatestRun } from '@/lib/cases'
import { plural } from '@/lib/fmt'
import { buildReplay, type Replay } from '@/lib/replay'
import { easeOut, palette } from '@/lib/theme'
import { useCase } from './CaseContext'

const TICK_MS = 1100
const MAX_LANES = 8
const GUTTER = 118

type Lane = { run: Run; replay: Replay }
type Ev = { id: string; service: string; ms: number }

/** Burst of teal particles from a point. */
function Burst({ x, y }: { x: number; y: number }) {
  const reduce = useReducedMotion()
  if (reduce) return null
  return <g pointerEvents="none">{Array.from({ length: 16 }, (_, i) => { const a = (i / 16) * Math.PI * 2, d = 28 + (i % 3) * 12
    return <motion.circle key={i} cx={x} cy={y} r={2.6} fill={i % 2 ? palette.proof : palette.fg} initial={{ opacity: 1, cx: x, cy: y }} animate={{ opacity: 0, cx: x + Math.cos(a) * d, cy: y + Math.sin(a) * d }} transition={{ duration: 0.9, ease: easeOut }} /> })}</g>
}

/** One mini stage: component names in a left gutter, evidence markers by time, a cursor that follows the active call. */
function MiniStage({ replay, events, services, pos, done }: { replay: Replay; events: Ev[]; services: string[]; pos: number; done: boolean }) {
  const { ref, width } = useElementWidth<HTMLDivElement>(420)
  const reduce = useReducedMotion()
  const evs = events.filter(e => services.includes(e.service))
  const t0 = evs.length ? Math.min(...evs.map(e => e.ms)) : 0, t1 = evs.length ? Math.max(...evs.map(e => e.ms)) : 1, span = t1 - t0 || 1
  const padR = 16, laneH = 32, h = Math.max(1, services.length) * laneH + 12
  const x = (ms: number) => GUTTER + 10 + ((ms - t0) / span) * (width - GUTTER - 10 - padR)
  const y = (svc: string) => 6 + services.indexOf(svc) * laneH + laneH / 2
  const read = new Set<string>(); replay.steps.slice(0, pos).forEach(s => s.readIds.forEach(id => read.add(id)))
  const cited = new Set(replay.cited)
  const active = pos > 0 && !done ? replay.steps[pos - 1] : null
  const byId = new Map(evs.map(e => [e.id, e]))
  const tgt = active ? (active.readIds.map(id => byId.get(id)).find(Boolean) ?? null) : null
  const laneSvc = active && active.services !== 'all' ? active.services.find(s => services.includes(s)) : undefined
  const cur = tgt ? { x: x(tgt.ms), y: y(tgt.service) } : laneSvc ? { x: GUTTER + (width - GUTTER) / 2, y: y(laneSvc) } : { x: GUTTER + 14, y: 6 + laneH / 2 }
  return <div ref={ref} className="w-full overflow-hidden rounded-xl border border-hairline bg-surface-2">
    <svg width={width} height={h} role="img" aria-label="Mini stage of the replay">
      {services.map((s, i) => <g key={s}><rect x={0} y={6 + i * laneH} width={width} height={laneH} fill={i % 2 ? palette.surface2 : palette.surface1} />
        <text x={10} y={6 + i * laneH + laneH / 2 + 4} fontSize="12" fill={palette.fg2}>{s.length > 15 ? s.slice(0, 14) + '…' : s}</text></g>)}
      <line x1={GUTTER} x2={GUTTER} y1={6} y2={h - 6} stroke={palette.hairline} />
      {evs.map(e => { const on = read.has(e.id), isCited = done && cited.has(e.id), dim = done && on && !cited.has(e.id)
        return <g key={e.id} transform={`translate(${x(e.ms)},${y(e.service)})`} opacity={dim ? 0.35 : 1}>
          {on && <motion.circle r={11} fill={palette.proof} fillOpacity={0.16} stroke={palette.proof} strokeWidth={isCited ? 2.4 : 1.2} initial={reduce ? false : { scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 14 }} />}
          <circle r={on ? 5 : 4} fill={on ? palette.proof : palette.fg3} /></g> })}
      {!done && <motion.g initial={false} animate={{ x: cur.x, y: cur.y }} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 110, damping: 18 }}>
        <circle r={13} fill={palette.claim} opacity={0.2} /><circle r={5.5} fill={palette.claim} style={{ filter: 'drop-shadow(0 0 6px rgba(167,139,250,.9))' }} /></motion.g>}
    </svg>
  </div>
}

function LaneCard({ lane, tick, maxSteps, events, services, label, winner, anyWinner, solo, allDone }: {
  lane: Lane; tick: number; maxSteps: number; events: Ev[]; services: string[]; label: string; winner: boolean; anyWinner: boolean; solo: boolean; allDone: boolean
}) {
  const { evalByRun } = useCase()
  const total = lane.replay.steps.length
  const pos = Math.min(tick, total)
  const done = tick >= total
  const o = classifyRun(lane.run, evalByRun[lane.run.id] ?? null)
  const { ref, width } = useElementWidth<HTMLDivElement>(420)
  const answered = lane.replay.outcome === 'answered'
  const words = answered ? `${o.label} in ${plural(total, 'step')}` : lane.replay.outcome === 'limit' ? `Ran out of steps at ${total}` : `Ended after ${plural(total, 'step')}`
  const trackW = Math.max(100, width - 8), finishX = trackW - 6
  const runnerX = Math.min(pos / Math.max(1, maxSteps), 1) * (finishX - 10) + 4
  const crossed = done && winner
  const dim = allDone && anyWinner && !winner
  return <motion.div animate={{ opacity: dim ? 0.5 : 1 }} transition={{ duration: 0.6 }} className={'relative min-w-0 overflow-hidden rounded-2xl border bg-surface-1 p-4 shadow-edge ' + (winner && done ? 'border-proof/60 shadow-glow-proof' : 'border-hairline')}>
    {winner && done && <motion.div aria-hidden className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-proof/25 to-transparent" initial={{ x: '-100%' }} animate={{ x: '100%' }} transition={{ duration: 1.2, ease: 'easeInOut' }} />}
    <div className="mb-3 flex items-center justify-between gap-2"><span className="text-[22px] font-medium leading-none">{label}</span>
      <span className="font-mono text-xs text-fg-3">step <CountUp value={pos} duration={0.3} /> of {total}</span></div>
    <MiniStage replay={lane.replay} events={events} services={services} pos={pos} done={done} />
    <div ref={ref} className="mt-4">
      <svg width={trackW} height={34} role="img" aria-label="Race track">
        <line x1={4} x2={finishX} y1={20} y2={20} stroke={palette.hairline} strokeWidth={2} />
        <line x1={finishX} x2={finishX} y1={6} y2={34} stroke={palette.proof} strokeWidth={2} strokeDasharray="3 3" />
        <motion.circle r={7} cy={20} fill={crossed ? palette.proof : lane.replay.outcome === 'limit' && done ? palette.judge : palette.claim} animate={{ cx: crossed ? finishX : runnerX }} transition={{ duration: 0.8, ease: easeOut }} style={{ filter: 'drop-shadow(0 0 6px rgba(167,139,250,.6))' }} />
        {crossed && <Burst x={finishX} y={20} />}
      </svg>
    </div>
    {/* with a winner both lanes show what they ended with; with no winner a single banner below replaces the two stamps */}
    <div className="mt-2 min-h-[56px]">{done && (anyWinner || solo) && <Stamp kind={o.kind === 'pending' ? 'unscored' : o.kind} size="md" delay={0.1}>{words}</Stamp>}</div>
  </motion.div>
}

export function VersionRace() {
  const { incident, runs, summary, evalByRun } = useCase()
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
  const [events, setEvents] = useState<Ev[]>([])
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
        else {
          // large cases: the rows each version opened or cited (metric tools return ids only), plus the dataset's alert row
          const have = new Set(rows.map(r => r.id))
          const want = [...new Set(ls.flatMap(l => [...l.replay.cited, ...l.replay.firstRead.keys()]))].filter(id => !have.has(id)).slice(0, 80)
          const got = await Promise.all(want.map(id => cachedGet<Evidence>(`/api/evidence/${encodeURIComponent(id)}`).catch(() => null)))
          rows = [...rows, ...got.filter((x): x is Evidence => !!x), ...(summary.alertRow ? [summary.alertRow] : [])]
        }
        const model = buildXRayModel(rows)
        if (!cancelled) { setEvents(model.events.filter(e => e.timeMs != null).map(e => ({ id: e.id, service: e.service, ms: e.timeMs as number }))); setLanes(ls) }
      }).catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)) })
    return () => { cancelled = true }
  }, [picks, byVersion, incident.id, incident.event_count, summary.alertRow])

  // Lanes to draw: the symptom component, then the components either version opened, in the order they were first opened.
  const services = useMemo(() => {
    const present = new Set(events.map(e => e.service))
    if (!lanes) return [] as string[]
    const svcOf = new Map(events.map(e => [e.id, e.service]))
    const order: string[] = []
    const add = (s: string | undefined | null) => { if (s && present.has(s) && !order.includes(s)) order.push(s) }
    add(summary.symptomNode)
    lanes.forEach(l => l.replay.steps.forEach(st => { if (Array.isArray(st.services)) st.services.forEach(add); st.readIds.forEach(id => add(svcOf.get(id))) }))
    if (present.size <= MAX_LANES) present.forEach(add)
    return order.slice(0, MAX_LANES)
  }, [events, lanes, summary.symptomNode])

  const maxTotal = lanes ? Math.max(...lanes.map(l => l.replay.steps.length), 1) : 1
  const limit = lanes ? Math.max(maxTotal, ...lanes.map(l => l.run.limits?.max_steps ?? 0)) : 1
  const allDone = !!lanes && tick >= maxTotal
  const verdicts = useMemo(() => (lanes ?? []).map(l => ({ id: l.run.id, good: isGood(classifyRun(l.run, evalByRun[l.run.id] ?? null).kind), steps: l.replay.steps.length })), [lanes, evalByRun])
  const winnerId = useMemo(() => [...verdicts].filter(v => v.good).sort((x, y) => x.steps - y.steps)[0]?.id ?? null, [verdicts])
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
        {lanes.map(l => <LaneCard key={l.run.id} lane={l} tick={tick} maxSteps={limit} events={events} services={services} label={l.run.agent_config_version} winner={l.run.id === winnerId} anyWinner={!!winnerId} solo={lanes.length === 1} allDone={allDone} />)}</div>}
    {lanes && lanes.length > 1 && allDone && !winnerId && <motion.p initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="m-0 rounded-xl border border-hairline bg-surface-1 px-4 py-3 text-center font-display text-[24px]">Neither version found the cause.</motion.p>}
    <div className="flex flex-wrap items-center gap-3">
      <Button onClick={again} disabled={!lanes} icon={<RotateCw size={14} />}>Race again</Button>
      {lanes && lanes.length === 1 && missing.length > 0 && <span className="text-[13px] text-fg-3">{missing.length === 1 ? `${missing[0]} has` : `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]} have`} not been run on this case.</span>}
    </div>
  </div>
}
