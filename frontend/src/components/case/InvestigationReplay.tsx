'use client'
import { Flag, Pause, Play, SkipBack, SkipForward, FastForward, Footprints } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, CountUp, DrawLine, FadeUp, FillBar, motion, Typewriter, useInView, useReducedMotion } from '@/components/motion'
import { Badge, Button, EmptyState, Footnote, Select, Skeleton } from '@/components/ui'
import { XRayCanvas, type StageGeometry } from '@/components/xray/XRayCanvas'
import { buildXRayModel, parseTimeMs } from '@/components/xray/xrayModel'
import type { Evidence, EvidencePage } from '@/lib/api'
import { cachedGet, classifyRun } from '@/lib/cases'
import { fmtClock, fmtDate, plural } from '@/lib/fmt'
import { thoughtNote, type Replay, type ReplayStep } from '@/lib/replay'
import { easeOut, palette } from '@/lib/theme'
import { useCase } from './CaseContext'

const SPEEDS = [1, 2, 4] as const
const STEP_MS = 1900
const END_MS = 1500
const STAGE_FULL_LIMIT = 400
const MAX_FOCUS_LANES = 10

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

// ---------- stage overlay: investigator cursor, scan lines, pulses, verdict lines ----------
function StageOverlay({ g, active, replay, rowsById, finished, pulse }: {
  g: StageGeometry; active: ReplayStep | null; replay: Replay; rowsById: Map<string, { x: number; y: number }>; finished: boolean; pulse: { id: string; n: number } | null
}) {
  const reduce = useReducedMotion()
  const laneRect = (svc: string) => { const y = g.laneY(svc); return y == null ? null : { y: y - g.laneH / 2, h: g.laneH } }
  const lanes = active ? (active.services === 'all' ? null : active.services.map(laneRect).filter((r): r is { y: number; h: number } => !!r)) : []
  const firstId = active?.readIds[0]
  const target = firstId ? rowsById.get(firstId) : undefined
  const svc0 = active && active.services !== 'all' ? active.services[0] : undefined
  const laneY0 = svc0 ? g.laneY(svc0) : null
  const cursor = !active ? { x: g.padL + 14, y: g.plotTop + g.laneH / 2 }
    : active.tool === 'get_evidence' && target ? target
    : active.services === 'all' ? { x: (g.width) / 2, y: g.plotTop - 6 }
    : target && laneY0 != null ? { x: target.x, y: laneY0 } : { x: g.padL + 30, y: laneY0 ?? g.plotTop }
  const sweepKey = active?.ordinal ?? 0
  const vx = g.width - 10, vy = (g.plotTop + g.plotBottom) / 2
  return <g pointerEvents="none">
    <defs><linearGradient id="scan-grad" x1="0" x2="1"><stop offset="0" stopColor={palette.proof} stopOpacity="0" /><stop offset="0.85" stopColor={palette.proof} stopOpacity="0.28" /><stop offset="1" stopColor={palette.proof} stopOpacity="0.9" /></linearGradient></defs>
    {/* lane highlight + scan-line for the active call */}
    {active && !finished && (lanes ?? [{ y: g.plotTop, h: g.plotBottom - g.plotTop }]).map((r, i) => <g key={`${sweepKey}-${i}`}>
      <motion.rect x={0} y={r.y} width={g.width} height={r.h} fill={palette.proof} initial={{ opacity: 0.1 }} animate={{ opacity: [0.1, 0.05] }} transition={{ duration: 1.4 }} />
      {!reduce && active.tool !== 'get_evidence' && <motion.rect y={r.y} width={90} height={r.h} fill="url(#scan-grad)" initial={{ x: g.padL - 90 }} animate={{ x: g.width - 20 }} transition={{ duration: 1.2, ease: 'easeInOut' }} />}
    </g>)}
    {/* get_evidence: zoom ring closes in on the row */}
    {active?.tool === 'get_evidence' && target && !reduce && <motion.circle key={`zoom-${sweepKey}`} cx={target.x} cy={target.y} fill="none" stroke={palette.proof} strokeWidth={2}
      initial={{ r: 46, opacity: 0 }} animate={{ r: 16, opacity: [0, 1, 0.9] }} transition={{ duration: 0.8, ease: easeOut }} />}
    {/* the components rank_metric_changes put on top: amber pulse on their peak reading */}
    {active?.ranked && !reduce && active.ranked.slice(0, 3).map((r, ri) => { const p = r.peakId ? rowsById.get(r.peakId) : undefined; return p ? <motion.circle key={`rk-${sweepKey}-${ri}`} cx={p.x} cy={p.y} fill="none" stroke={palette.judge} strokeWidth={2.5}
      initial={{ r: 12, opacity: 1 }} animate={{ r: 38, opacity: 0 }} transition={{ duration: 1.3, delay: 0.3, repeat: 1, ease: 'easeOut' }} /> : null })}
    {/* rows returned by the active call pulse */}
    {active && !reduce && active.readIds.map(id => { const p = rowsById.get(id); return p ? <motion.circle key={`${sweepKey}-${id}`} cx={p.x} cy={p.y} fill="none" stroke={palette.proof} strokeWidth={2}
      initial={{ r: 10, opacity: 0.9 }} animate={{ r: 30, opacity: 0 }} transition={{ duration: 1.1, delay: 0.5, ease: 'easeOut' }} /> : null })}
    {/* verdict lines */}
    {finished && replay.outcome === 'answered' && replay.cited.map((id, i) => { const p = rowsById.get(id); return p ? <DrawLine key={id} d={`M${p.x},${p.y} C${p.x + 60},${p.y} ${vx - 80},${vy} ${vx},${vy}`} stroke={palette.proof} strokeWidth={1.4} opacity={0.7} delay={0.15 * i} duration={0.9} /> : null })}
    {finished && replay.outcome === 'answered' && <motion.circle cx={vx} cy={vy} r={6} fill={palette.proof} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.5, type: 'spring' }} style={{ filter: 'drop-shadow(0 0 8px rgba(45,212,191,.8))' }} />}
    {/* pulse requested from the verdict chapter */}
    {pulse && rowsById.get(pulse.id) && <motion.circle key={`p-${pulse.n}`} cx={rowsById.get(pulse.id)!.x} cy={rowsById.get(pulse.id)!.y} fill="none" stroke={palette.claim} strokeWidth={3}
      initial={{ r: 12, opacity: 1 }} animate={{ r: 44, opacity: 0 }} transition={{ duration: 1.1, repeat: 2, ease: 'easeOut' }} />}
    {/* investigator cursor */}
    {!finished && <motion.g initial={false} animate={{ x: cursor.x, y: cursor.y }} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 120, damping: 20 }}>
      <circle r={14} fill={palette.claim} opacity={0.18} /><circle r={6} fill={palette.claim} style={{ filter: 'drop-shadow(0 0 8px rgba(167,139,250,.9))' }} /><circle r={2.4} fill={palette.fg} />
    </motion.g>}
  </g>
}

// ---------- notebook ----------
function Notebook({ replay, pos, finished }: { replay: Replay; pos: number; finished: boolean }) {
  const ref = useRef<HTMLOListElement>(null)
  useEffect(() => { const el = ref.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }) }, [pos, finished])
  const shown = replay.steps.slice(0, pos)
  return <ol ref={ref} className="m-0 max-h-[460px] list-none space-y-3 overflow-y-auto p-0 pr-1" aria-live="polite" aria-label="Investigator's notebook">
    {shown.length === 0 && <li className="text-[13px] text-fg-3">The notebook is empty. Press play to follow the investigation.</li>}
    {shown.map((s, i) => {
      const latest = i === shown.length - 1 && !finished
      const notes = s.readIds.map(id => ({ id, n: replay.footnoteOf.get(id), first: replay.firstRead.get(id) === s.index })).filter(x => x.n != null && x.first)
      return <motion.li key={s.ordinal} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.35, ease: easeOut }}
        className={'rounded-xl border px-3.5 py-2.5 ' + (s.error ? 'border-danger/40 bg-danger-soft' : latest ? 'border-claim/40 bg-claim-soft' : 'border-hairline bg-surface-2')}>
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 font-mono text-xs text-fg-3">{String(i + 1).padStart(2, '0')}</span>
          <div className="min-w-0 flex-1 text-[14px] leading-snug text-fg">
            {latest ? <Typewriter text={s.line} speed={14} /> : s.line}
            {notes.map(x => <Footnote key={x.id} n={x.n as number} delay={latest ? 0.9 : 0} />)}
            {s.thoughtMs != null && <div className="mt-0.5 text-xs text-fg-3">{thoughtNote(s.thoughtMs)}</div>}
            {s.tool === 'get_evidence' && s.rows[0]?.message && <div className="mt-1.5 rounded-md border border-hairline bg-surface-1 px-2 py-1 font-mono text-xs text-fg-2">{s.rows[0].message}</div>}
          </div>
        </div>
      </motion.li>
    })}
    {finished && <motion.li initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="rounded-xl border border-proof/40 bg-proof-soft px-3.5 py-2.5 text-[14px] text-fg">
      {replay.outcome === 'answered' ? 'Wrote the answer.' : replay.outcome === 'limit' ? 'Ran out of steps.' : 'The run ended without an answer.'}
      {replay.closing?.thoughtMs != null && <div className="mt-0.5 text-xs text-fg-3">{thoughtNote(replay.closing.thoughtMs)}</div>}</motion.li>}
  </ol>
}

// ---------- scrubber / controls ----------
function Controls({ p, total, onSkip, disabled }: { p: ReturnType<typeof usePlayer>; total: number; onSkip: () => void; disabled: boolean }) {
  const pct = total ? (p.finished ? 1 : p.pos / total) : 0
  const btn = 'grid size-9 place-items-center rounded-lg border border-hairline bg-surface-2 text-fg transition-colors hover:border-proof/50 disabled:opacity-40'
  return <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-hairline bg-surface-1 px-4 py-3 shadow-edge">
    <div className="flex items-center gap-1.5">
      <button type="button" className={btn} aria-label="Previous step" onClick={() => p.step(-1)} disabled={disabled || p.pos === 0}><SkipBack size={15} /></button>
      <button type="button" className={btn + ' !bg-proof !text-[#04201c] hover:shadow-glow-proof'} aria-label={p.playing ? 'Pause' : 'Play'} onClick={p.toggle} disabled={disabled}>{p.playing ? <Pause size={16} /> : <Play size={16} />}</button>
      <button type="button" className={btn} aria-label="Next step" onClick={() => p.step(1)} disabled={disabled || p.pos >= total}><SkipForward size={15} /></button>
    </div>
    <div className="relative min-w-[200px] flex-1" role="group" aria-label="Steps">
      <div className="absolute left-0 right-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-surface-3"><motion.div className="h-full rounded-full bg-proof" animate={{ width: `${pct * 100}%` }} transition={{ duration: 0.4, ease: easeOut }} /></div>
      <div className="relative flex justify-between py-2">{Array.from({ length: total }, (_, i) => <button key={i} type="button" aria-label={`Go to step ${i + 1}`} disabled={disabled} onClick={() => p.seek(i + 1)}
        className={'size-3 rounded-full border transition-all ' + (i < p.pos ? 'border-proof bg-proof' : 'border-hairline bg-surface-3 hover:border-proof/60') + (i === p.pos - 1 ? ' scale-125 shadow-glow-proof' : '')} />)}</div>
    </div>
    <div className="flex items-center gap-1" role="group" aria-label="Speed">{SPEEDS.map(s => <button key={s} type="button" onClick={() => p.setSpeed(s)} aria-pressed={p.speed === s}
      className={'rounded-md px-2 py-1 font-mono text-xs ' + (p.speed === s ? 'bg-proof-soft text-proof' : 'text-fg-3 hover:text-fg')}>{s}x</button>)}</div>
    <Button onClick={onSkip} disabled={disabled} icon={<FastForward size={14} />}>Skip to verdict</Button>
  </div>
}

// ---------- main ----------
export function InvestigationReplay() {
  const { incident, summary, runs, run, setRunId, steps, replay, playRequest, focus, evalByRun, unlock, skipRequest } = useCase()
  const reduce = useReducedMotion()
  const total = replay.steps.length
  const player = usePlayer(total, run?.id ?? 'none')
  const root = useRef<HTMLDivElement>(null)
  const inView = useInView(root, { amount: 0.4 })
  const startedFor = useRef<string | null>(null)
  const [stageEvidence, setStageEvidence] = useState<Evidence[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [pulse, setPulse] = useState<{ id: string; n: number } | null>(null)

  // Stage evidence: every row when the case is small, otherwise only the rows the investigator opened.
  useEffect(() => {
    let cancelled = false
    setStageEvidence(null)
    if (!run) return
    if (incident.event_count <= STAGE_FULL_LIMIT) {
      cachedGet<EvidencePage>(`/api/incidents/${encodeURIComponent(incident.id)}/evidence?limit=500&order=time`).then(r => { if (!cancelled) setStageEvidence(r.items) }).catch(() => { if (!cancelled) setStageEvidence([]) })
    } else setStageEvidence([])
    return () => { cancelled = true }
  }, [incident.id, incident.event_count, run])
  const partial = incident.event_count > STAGE_FULL_LIMIT
  // Large cases: the stage holds the rows the investigator opened. Metric tools return evidence ids without the rows, so fetch the ones that were read or cited.
  const [fetched, setFetched] = useState<Evidence[]>([])
  useEffect(() => {
    let cancelled = false
    setFetched([])
    if (!partial) return
    const have = new Set(replay.stageRows.map(r => r.id))
    const want = [...replay.cited, ...[...replay.firstRead.keys()]].filter((id, i, a) => !have.has(id) && a.indexOf(id) === i).slice(0, 90)
    Promise.all(want.map(id => cachedGet<Evidence>(`/api/evidence/${encodeURIComponent(id)}`).catch(() => null))).then(r => { if (!cancelled) setFetched(r.filter((x): x is Evidence => !!x)) })
    return () => { cancelled = true }
  }, [partial, replay])
  const rows = useMemo(() => {
    if (!partial && stageEvidence?.length) return stageEvidence
    const m = new Map<string, Evidence>()
    ;[...replay.stageRows, ...fetched, ...(summary.alertRow ? [summary.alertRow] : [])].forEach(r => m.set(r.id, r))
    return [...m.values()]
  }, [partial, stageEvidence, replay.stageRows, fetched, summary.alertRow])
  const model = useMemo(() => buildXRayModel(rows), [rows])

  // autoplay when the chapter scrolls into view (not under reduced motion), once per run
  useEffect(() => {
    if (!run || reduce || !inView || total === 0 || steps.status !== 'ready') return
    if (startedFor.current === run.id) return
    startedFor.current = run.id
    player.play()
  }, [inView, run, reduce, total, steps.status, player])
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
  useEffect(() => { if (player.finished) unlock() }, [player.finished, unlock])
  const lastSkip = useRef(skipRequest)
  useEffect(() => { if (skipRequest !== lastSkip.current) { lastSkip.current = skipRequest; player.skip() } }, [skipRequest, player])
  // pulse requested from the verdict chapter
  useEffect(() => { if (focus) { player.skip(); setPulse(focus); setSelected(focus.id) } }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps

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

  const active = player.pos > 0 && !player.finished ? replay.steps[player.pos - 1] : null
  const lastStepShown = player.pos > 0 ? replay.steps[player.pos - 1] : null
  const readSoFar = useMemo(() => { const s = new Set<string>(); replay.steps.slice(0, player.pos).forEach(st => st.readIds.forEach(id => s.add(id))); return s }, [replay, player.pos])
  const footnotes = useMemo(() => {
    const m = new Map<string, number>()
    replay.footnoteOf.forEach((n, id) => { const f = replay.firstRead.get(id); if (f != null && f < player.pos) m.set(id, n) })
    return m
  }, [replay, player.pos])
  const deadEnds = useMemo(() => (player.finished && replay.outcome === 'answered' ? new Set(replay.deadEnds) : new Set<string>()), [player.finished, replay])
  const collected = footnotes.size
  const required = replay.cited.length
  const selectedRow = selected ? rows.find(r => r.id === selected) : null
  // Focused stage for big cases: the symptom component plus the components the investigator has opened so far, in the order it opened them.
  const [showAll, setShowAll] = useState(false)
  const focusMode = model.lanes.length > 8
  const stage = useMemo(() => {
    if (!focusMode) return { lanes: model.lanes, events: model.events, untimed: model.untimed, hidden: 0 }
    const svcOf = new Map(rows.map(r => [r.id, r.service || 'unknown']))
    const touch = new Map<string, number>()
    replay.steps.forEach((st, i) => {
      if (Array.isArray(st.services)) st.services.forEach((svc, k) => { if (!touch.has(svc)) touch.set(svc, i * 1000 + k) })
      // a single-component call (get_evidence, search of one service) opens that component's lane; wide calls (rank_metric_changes, list_services) only open what they name
      if (st.tool === 'get_evidence') st.readIds.forEach(id => { const svc = svcOf.get(id); if (svc && !touch.has(svc)) touch.set(svc, i * 1000 + 500) })
    })
    replay.cited.forEach(id => { const svc = svcOf.get(id); if (svc && !touch.has(svc)) touch.set(svc, (replay.firstRead.get(id) ?? replay.steps.length) * 1000 + 998) })
    const limit = player.finished ? Infinity : player.pos * 1000
    const sym = summary.symptomNode
    const opened = model.lanes.filter(l => l.service === sym || (touch.get(l.service) ?? Infinity) < limit)
    const unopened = model.lanes.filter(l => !opened.slice(0, MAX_FOCUS_LANES).includes(l))
    const order = (a: string, b: string) => (a === sym ? -1 : b === sym ? 1 : (touch.get(a) ?? Infinity) - (touch.get(b) ?? Infinity))
    const lanes = [...opened].sort((a, b) => order(a.service, b.service)).slice(0, MAX_FOCUS_LANES).concat(showAll ? [...unopened].sort((a, b) => order(a.service, b.service)) : [])
    const set = new Set(lanes.map(l => l.service))
    const total = partial ? Math.max(summary.componentCount ?? 0, model.lanes.length) : model.lanes.length
    return { lanes, events: model.events.filter(e => set.has(e.service)), untimed: model.untimed.filter(e => set.has(e.service)), hidden: Math.max(0, total - lanes.length) }
  }, [focusMode, model, rows, replay.steps, player.pos, player.finished, showAll, summary.symptomNode, summary.componentCount, partial])

  if (!run) return <EmptyState icon={<Footprints size={22} />} title="No investigation has been saved for this case">When the investigator has run on this case, its steps replay here.</EmptyState>
  if (steps.status === 'loading') return <div className="space-y-3"><Skeleton className="h-6 w-2/3" /><Skeleton className="h-[320px] w-full" /></div>
  if (steps.status === 'error') return <EmptyState tone="danger" icon={<Footprints size={22} />} title="The saved steps could not be loaded">{steps.error}</EmptyState>
  if (total === 0) return <EmptyState icon={<Footprints size={22} />} title="This run made no tool calls">There is nothing to replay. {run.answer ? 'The answer is in the next chapter.' : ''}</EmptyState>

  const maxSteps = run.limits?.max_steps
  return <div ref={root} className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="m-0 text-[13px] text-fg-2"><Badge tone="claim" className="mr-2">Replay of a saved run</Badge>{fmtDate(run.created_at)} · {run.model_id} · investigator {run.agent_config_version}</p>
      {runs.length > 1 && <Select aria-label="Saved run" value={run.id} onChange={e => setRunId(e.target.value)} className="!w-auto min-w-[260px]">
        {runs.map(r => <option key={r.id} value={r.id}>{fmtDate(r.created_at)} · investigator {r.agent_config_version} · {classifyRun(r, evalByRun[r.id] ?? null).label}</option>)}</Select>}
    </div>

    <div className="grid grid-cols-[minmax(0,1fr)_340px] gap-5 max-[1180px]:grid-cols-1">
      <div className="min-w-0 space-y-3">
        <div data-tour="stage" className="overflow-hidden rounded-2xl border border-hairline bg-surface-2 shadow-edge">
          <XRayCanvas events={stage.events} lanes={stage.lanes} untimed={stage.untimed} domain={model.domain} selectedId={selected} onSelect={setSelected}
            litIds={readSoFar} dimIds={deadEnds} footnotes={footnotes} emptyText="The evidence this investigator read has no usable timestamps, so there is nothing to place on the stage."
            overlay={g => {
              const pos = new Map<string, { x: number; y: number }>()
              stage.events.forEach(ev => { const y = g.laneY(ev.service); if (y != null && ev.timeMs != null) pos.set(ev.id, { x: g.toX(ev.timeMs), y }) })
              replay.stageRows.forEach(r => { if (!pos.has(r.id)) { const t = parseTimeMs(r.ts_utc ?? r.timestamp), y = g.laneY(r.service); if (t != null && y != null) pos.set(r.id, { x: g.toX(t), y }) } })
              return <StageOverlay g={g} active={active} replay={replay} rowsById={pos} finished={player.finished} pulse={pulse} />
            }} />
        </div>
        {selectedRow && <FadeUp><div className="rounded-xl border border-hairline bg-surface-1 px-4 py-3 text-[13px]">
          <div className="mb-1 font-mono text-xs text-fg-3">{selectedRow.service} · {fmtClock(selectedRow.ts_utc ?? selectedRow.timestamp, true)} UTC</div>
          <div className="font-mono text-fg">{selectedRow.message}</div></div></FadeUp>}
        {stage.hidden > 0 && <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-hairline px-4 py-2 text-[13px] text-fg-3">
          <span>{stage.hidden} other {stage.hidden === 1 ? 'component' : 'components'} (not opened)</span>
          {!partial && <button type="button" onClick={() => setShowAll(a => !a)} className="text-proof hover:underline">{showAll ? 'Hide them' : 'Show them'}</button>}</div>}
        {partial && <p className="m-0 text-xs text-fg-3">This case is large, so the stage shows the symptom and the components the investigator opened.</p>}
        <div className="flex flex-wrap items-center gap-4 rounded-xl border border-hairline bg-surface-1 px-4 py-3">
          <span className="text-[13px] text-fg-2">Proof collected: <span className="font-mono text-fg"><CountUp value={collected} duration={0.4} /> of {required}</span></span>
          <div className="min-w-[160px] flex-1"><FillBar value={required ? collected / required : 0} tone="proof" /></div>
          {replay.citedUnread.length > 0 && player.finished && <span className="text-xs text-danger">{plural(replay.citedUnread.length, 'cited item')} {replay.citedUnread.length === 1 ? 'was' : 'were'} never opened in this run.</span>}
        </div>
      </div>
      <aside className="rounded-2xl border border-hairline bg-surface-1 p-4 shadow-edge">
        <h3 className="mb-3 font-display text-2xl font-normal">Investigator&apos;s notebook</h3>
        <Notebook replay={replay} pos={player.pos} finished={player.finished} />
      </aside>
    </div>

    <div className="z-10 max-[1020px]:sticky max-[1020px]:bottom-3"><Controls p={player} total={total} onSkip={player.skip} disabled={false} /></div>
    {lastStepShown == null && !player.playing && <p className="m-0 text-[13px] text-fg-3">Press space to play, and the arrow keys to step.</p>}

    <AnimatePresence>
      {player.finished && (replay.outcome === 'limit' || replay.outcome === 'failed') && <motion.div key="end" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: easeOut }}
        className="rounded-2xl border border-judge/40 bg-judge-soft p-6">
        <div className="flex items-center gap-3"><Flag size={18} className="text-judge" /><h3 className="m-0 font-display text-[28px] font-normal">{replay.outcome === 'limit' ? 'Ran out of steps before reaching an answer' : 'The run ended before it reached an answer'}</h3></div>
        <p className="mb-0 mt-2 text-[14px] text-fg-2">{replay.outcome === 'limit' ? `The investigator used ${plural(total, 'tool call')}${maxSteps ? ` within a limit of ${maxSteps} steps` : ''} and stopped without a diagnosis. Nothing was concluded, so there is nothing to verify.` : (run.failure_reason ?? 'The run did not finish.')}</p>
      </motion.div>}
      {player.finished && replay.outcome === 'answered' && run.answer && <motion.div key="verdict" initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, ease: easeOut, delay: 0.5 }}
        className="rounded-2xl border border-proof/40 bg-surface-1 p-6 shadow-glow-proof">
        <div className="mb-2 text-xs uppercase tracking-[.18em] text-proof">The investigator&apos;s answer</div>
        <p className="m-0 font-display text-[28px] leading-snug text-fg">{run.answer.status === 'diagnosed' ? run.answer.root_cause : 'There is not enough evidence to name a cause.'}</p>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px] text-fg-2">
          {replay.cited.map(id => <Footnote key={id} n={replay.footnoteOf.get(id) as number} delay={0.9} />)}
          <Button onClick={() => document.getElementById('chapter-verdict')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' })}>See the full verdict</Button>
        </div>
      </motion.div>}
    </AnimatePresence>
  </div>
}
