'use client'
import { FastForward, Flag, Footprints, Icon, Pause, Play, SkipBack, SkipForward } from '@/components/ui/icons'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, CountUp, DrawLine, FadeUp, motion, Typewriter, useInView, useReducedMotion } from '@/components/motion'
import { Button, Card, Divider, EmptyState, Footnote, IconButton, LinearProgress, SegmentedButton, Select, Skeleton, Slider } from '@/components/ui'
import { XRayCanvas, type StageGeometry } from '@/components/xray/XRayCanvas'
import { buildXRayModel, parseTimeMs } from '@/components/xray/xrayModel'
import type { Evidence, EvidencePage } from '@/lib/api'
import { cachedGet, classifyRun } from '@/lib/cases'
import { fmtClock, fmtDate, plural } from '@/lib/fmt'
import { thoughtNote, type Replay, type ReplayStep } from '@/lib/replay'
import { dur, ease, easeOut, palette } from '@/lib/theme'
import { useCase } from './CaseContext'
import { AnsweredBy } from '@/components/AnsweredBy'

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
    {active?.ranked && !reduce && active.ranked.slice(0, 3).map((r, ri) => { const p = r.peakId ? rowsById.get(r.peakId) : undefined; return p ? <motion.circle key={`rk-${sweepKey}-${ri}`} cx={p.x} cy={p.y} fill="none" stroke={palette.danger} strokeWidth={2.5}
      initial={{ r: 12, opacity: 1 }} animate={{ r: 38, opacity: 0 }} transition={{ duration: 1.3, delay: 0.3, repeat: 1, ease: 'easeOut' }} /> : null })}
    {/* rows returned by the active call pulse */}
    {active && !reduce && active.readIds.map(id => { const p = rowsById.get(id); return p ? <motion.circle key={`${sweepKey}-${id}`} cx={p.x} cy={p.y} fill="none" stroke={palette.proof} strokeWidth={2}
      initial={{ r: 10, opacity: 0.9 }} animate={{ r: 30, opacity: 0 }} transition={{ duration: 1.1, delay: 0.5, ease: 'easeOut' }} /> : null })}
    {/* once the answer is written, the cited evidence is joined in footnote order; every segment starts and ends on a marker */}
    {finished && replay.outcome === 'answered' && replay.cited.slice(1).map((id, i) => { const a = rowsById.get(replay.cited[i]), b = rowsById.get(id); if (!a || !b) return null
      const mx = (a.x + b.x) / 2; return <DrawLine key={`${replay.cited[i]}-${id}`} d={`M${a.x},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x},${b.y}`} stroke={palette.proof} strokeWidth={2} opacity={0.7} delay={0.2 * i} duration={0.6} /> })}
    {/* pulse requested from the verdict chapter */}
    {pulse && rowsById.get(pulse.id) && <motion.circle key={`p-${pulse.n}`} cx={rowsById.get(pulse.id)!.x} cy={rowsById.get(pulse.id)!.y} fill="none" stroke={palette.claim} strokeWidth={3}
      initial={{ r: 12, opacity: 1 }} animate={{ r: 44, opacity: 0 }} transition={{ duration: 1.1, repeat: 2, ease: 'easeOut' }} />}
    {/* investigator cursor */}
    {!finished && <motion.g initial={false} animate={{ x: cursor.x, y: cursor.y }} transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 120, damping: 20 }}>
      <circle r={14} fill={palette.claim} opacity={0.2} /><circle r={6} fill={palette.claim} /><circle r={2.4} fill={palette.bg} />
    </motion.g>}
  </g>
}

// ---------- notebook ----------
function Notebook({ replay, pos, finished }: { replay: Replay; pos: number; finished: boolean }) {
  const ref = useRef<HTMLOListElement>(null)
  useEffect(() => { const el = ref.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }) }, [pos, finished])
  const shown = replay.steps.slice(0, pos)
  return <ol ref={ref} className="m-0 max-h-[460px] list-none overflow-y-auto p-0" aria-live="polite" aria-label="Investigator's notebook">
    {shown.length === 0 && <li className="px-4 py-3 text-body-m text-on-surface-variant">The notebook is empty. Press play to follow the investigation.</li>}
    {shown.map((s, i) => {
      const latest = i === shown.length - 1 && !finished
      const notes = s.readIds.map(id => ({ id, n: replay.footnoteOf.get(id), first: replay.firstRead.get(id) === s.index })).filter(x => x.n != null && x.first)
      return <motion.li key={s.ordinal} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: dur.medium2, ease: ease.decelerate }}
        className={'flex gap-4 border-b border-outline-variant px-4 py-3 last:border-b-0 ' + (s.error ? 'bg-error-container text-on-error-container' : latest ? 'bg-secondary-container text-on-secondary-container' : 'text-on-surface')}>
        <span className="w-5 shrink-0 pt-0.5 font-mono text-label-m text-on-surface-variant">{String(i + 1).padStart(2, '0')}</span>
        <div className="min-w-0 flex-1 text-body-m">
          {latest ? <Typewriter text={s.line} speed={12} /> : s.line}
          {notes.map(x => <Footnote key={x.id} n={x.n as number} />)}
          {s.thoughtMs != null && <div className="text-body-s text-on-surface-variant">{thoughtNote(s.thoughtMs)}</div>}
          {s.tool === 'get_evidence' && s.rows[0]?.message && <div className="mt-2 rounded-xs bg-surface-container-highest px-2 py-1 font-mono text-body-s text-on-surface">{s.rows[0].message}</div>}
        </div>
      </motion.li>
    })}
    {finished && <motion.li initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex gap-4 bg-primary-container px-4 py-3 text-body-m text-on-primary-container">
      <Icon name={replay.outcome === 'answered' ? 'task_alt' : 'timer_off'} size={20} />
      <div>{replay.outcome === 'answered' ? 'Wrote the answer.' : replay.outcome === 'limit' ? 'Ran out of steps.' : 'The run ended without an answer.'}
        {replay.closing?.thoughtMs != null && <div className="text-body-s opacity-80">{thoughtNote(replay.closing.thoughtMs)}</div>}</div></motion.li>}
  </ol>
}

// ---------- toolbar: play controls, slider with one tick per tool call, speed ----------
function Controls({ p, total, onSkip }: { p: ReturnType<typeof usePlayer>; total: number; onSkip: () => void }) {
  return <div role="toolbar" aria-label="Replay controls" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md bg-surface-container-high px-4 py-1">
    <div className="flex items-center">
      <IconButton icon={<SkipBack size={24} />} label="Previous step" onClick={() => p.step(-1)} disabled={p.pos === 0} />
      <IconButton icon={p.playing ? <Pause size={24} /> : <Play size={24} />} label={p.playing ? 'Pause' : 'Play'} variant="filled" onClick={p.toggle} />
      <IconButton icon={<SkipForward size={24} />} label="Next step" onClick={() => p.step(1)} disabled={p.pos >= total} />
    </div>
    <div className="min-w-[160px] flex-1"><Slider label="Step" min={0} max={total} value={p.finished ? total : p.pos} onChange={v => p.seek(v)} /></div>
    <SegmentedButton ariaLabel="Speed" value={String(p.speed) as '1' | '2' | '4'} onChange={v => p.setSpeed(Number(v))} options={SPEEDS.map(s => ({ value: String(s) as '1' | '2' | '4', label: `${s}x` }))} />
    <Button variant="text" onClick={onSkip} icon={<FastForward size={20} />}>Skip to verdict</Button>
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
  return <div ref={root} className="space-y-4">
    <Card variant="filled" className="!p-0">
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3">
        <div className="min-w-0"><div className="text-title-m text-on-surface">Replay of a saved run</div>
          <div className="text-body-s text-on-surface-variant">{fmtDate(run.created_at)} · {run.model_id} · investigator {run.agent_config_version}</div>
          {run.answered_by && run.answered_by.length > 0 && <div className="mt-1 text-body-s text-on-surface-variant"><AnsweredBy items={run.answered_by} pinnedProvider={run.provider} /></div>}</div>
        {runs.length > 1 && <Select aria-label="Saved run" value={run.id} onChange={e => setRunId(e.target.value)} className="w-[320px] max-w-full">
          {runs.map(r => <option key={r.id} value={r.id}>{fmtDate(r.created_at)} · {r.agent_config_version} · {classifyRun(r, evalByRun[r.id] ?? null).label}</option>)}</Select>}
      </div>
      <div data-tour="stage" className="overflow-hidden border-t border-outline-variant bg-surface-container-low">
        <XRayCanvas events={stage.events} lanes={stage.lanes} untimed={stage.untimed} domain={model.domain} selectedId={selected} onSelect={setSelected}
          litIds={readSoFar} dimIds={deadEnds} footnotes={footnotes} emptyText="The evidence this investigator read has no usable timestamps, so there is nothing to place on the stage."
          overlay={g => {
            const pos = new Map<string, { x: number; y: number }>()
            stage.events.forEach(ev => { const y = g.laneY(ev.service); if (y != null && ev.timeMs != null) pos.set(ev.id, { x: g.toX(ev.timeMs), y }) })
            replay.stageRows.forEach(r => { if (!pos.has(r.id)) { const t = parseTimeMs(r.ts_utc ?? r.timestamp), y = g.laneY(r.service); if (t != null && y != null) pos.set(r.id, { x: g.toX(t), y }) } })
            return <StageOverlay g={g} active={active} replay={replay} rowsById={pos} finished={player.finished} pulse={pulse} />
          }} />
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-outline-variant px-4 py-3">
        <span className="text-label-l text-on-surface">Proof collected: <span className="tabular-nums"><CountUp value={collected} duration={0.4} /> of {required}</span></span>
        <div className="min-w-[160px] flex-1"><LinearProgress value={required ? collected / required : 0} label="Proof collected" /></div>
        {replay.citedUnread.length > 0 && player.finished && <span className="text-body-s text-error">{plural(replay.citedUnread.length, 'cited item')} {replay.citedUnread.length === 1 ? 'was' : 'were'} never opened in this run.</span>}
      </div>
      {(stage.hidden > 0 || selectedRow) && <div className="space-y-2 border-t border-outline-variant px-4 py-3">
        {stage.hidden > 0 && <div className="flex flex-wrap items-center gap-3 text-body-m text-on-surface-variant"><Icon name="visibility_off" size={20} />
          <span>{stage.hidden} other {stage.hidden === 1 ? 'component' : 'components'} (not opened)</span>
          {!partial && <Button variant="text" onClick={() => setShowAll(a => !a)}>{showAll ? 'Hide them' : 'Show them'}</Button>}</div>}
        {selectedRow && <FadeUp><div className="rounded-sm bg-surface-container-highest px-3 py-2 text-body-m">
          <div className="font-mono text-body-s text-on-surface-variant">{selectedRow.service} · {fmtClock(selectedRow.ts_utc ?? selectedRow.timestamp, true)} UTC</div>
          <div className="font-mono text-on-surface">{selectedRow.message}</div></div></FadeUp>}
      </div>}
    </Card>

    <div className="z-10 max-[1020px]:sticky max-[1020px]:bottom-20"><Controls p={player} total={total} onSkip={player.skip} /></div>
    {lastStepShown == null && !player.playing && <p className="m-0 text-body-s text-on-surface-variant">Press space to play, and the arrow keys to step.{partial ? ' This case is large, so the stage shows the symptom and the components the investigator opened.' : ''}</p>}

    <Card variant="outlined" className="!p-0"><div className="px-4 py-3 text-title-m text-on-surface">Investigator&apos;s notebook</div><Divider /><Notebook replay={replay} pos={player.pos} finished={player.finished} /></Card>

    <AnimatePresence>
      {player.finished && (replay.outcome === 'limit' || replay.outcome === 'failed') && <motion.div key="end" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.medium4, ease: ease.decelerate }}>
        <Card variant="filled" large className="!bg-warning-container text-on-warning-container">
          <div className="flex items-center gap-3"><Flag size={24} /><h3 className="m-0 text-title-l">{replay.outcome === 'limit' ? 'Ran out of steps before reaching an answer' : 'The run ended before it reached an answer'}</h3></div>
          <p className="mb-0 mt-2 text-body-m">{replay.outcome === 'limit' ? `The investigator used ${plural(total, 'tool call')}${maxSteps ? ` within a limit of ${maxSteps} steps` : ''} and stopped without a diagnosis. Nothing was concluded, so there is nothing to verify.` : (run.failure_reason ?? 'The run did not finish.')}</p></Card></motion.div>}
      {player.finished && replay.outcome === 'answered' && run.answer && <motion.div key="verdict" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: dur.medium4, ease: ease.decelerate, delay: 0.3 }}>
        <Card variant="elevated" large>
          <div className="text-label-m text-primary">The investigator&apos;s answer</div>
          <p className="m-0 mt-1 text-headline-s text-on-surface">{run.answer.status === 'diagnosed' ? run.answer.root_cause : 'There is not enough evidence to name a cause.'}</p>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-body-m text-on-surface-variant">
            {replay.cited.map(id => <Footnote key={id} n={replay.footnoteOf.get(id) as number} />)}
            <Button variant="tonal" onClick={() => document.getElementById('chapter-verdict')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' })}>See the full verdict</Button>
          </div></Card></motion.div>}
    </AnimatePresence>
  </div>
}
