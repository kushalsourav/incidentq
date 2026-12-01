'use client'

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, X } from '@/components/ui/icons'
import { clusterLanes, createTimeScale, type Cluster, type Domain, type Lane, type Severity, type XEvent } from './xrayModel'
import { SEVERITY_STYLE, eventLabel, formatClock, formatUtc, niceTicks } from './xrayView'
import { palette } from '@/lib/theme'
import { motion } from '@/components/motion'

export type XRayCanvasHandle = {
  /** Moves keyboard focus to the canvas region itself (used after Escape). */
  focusCanvas: () => void
  /** Focuses the marker (or cluster marker, or untimed-list row) that holds this evidence id, scrolling it into view. Does nothing when it is not displayed. */
  focusEvent: (id: string) => void
}

/** Plot-space geometry handed to the optional `overlay` so a replay can draw a cursor, scan lines and highlights in the same coordinate system. */
export type StageGeometry = {
  toX: (ms: number) => number
  /** Vertical centre of a service lane, or null when that service has no lane. */
  laneY: (service: string) => number | null
  laneIndex: (service: string) => number
  width: number; plotTop: number; plotBottom: number; laneH: number; padL: number; padR: number
}
type Props = {
  /** Timed events that pass the filters, canonical order. */
  events: readonly XEvent[]
  /** Lane order from the model (by first event time). Lanes with no event in `events` are not drawn. */
  lanes: readonly Lane[]
  /** Events with no usable time that pass the filters. Listed below the canvas, never plotted. */
  untimed: readonly XEvent[]
  /** Visible time span (the full span, or the From/To range). */
  domain: Domain | null
  selectedId: string | null
  /** Evidence ids to ring as cited (reserved for the Investigation Lens). */
  highlightIds?: ReadonlySet<string>
  /** Cited ids whose citation check failed (dotted ring instead of dashed). */
  invalidIds?: ReadonlySet<string>
  /** Evidence ids flagged by the evaluator (square outline). */
  flaggedIds?: ReadonlySet<string>
  /** Replay stage: evidence already read by the investigator (teal glow). */
  litIds?: ReadonlySet<string>
  /** Replay stage: evidence that was read but never cited; drawn at 35%. */
  dimIds?: ReadonlySet<string>
  /** Replay stage: numbered footnote pills attached to cited evidence. */
  footnotes?: ReadonlyMap<string, number>
  /** Replay stage: extra SVG drawn on top of the lanes. */
  overlay?: (g: StageGeometry) => ReactNode
  /** Shown instead of the plot when there is nothing to plot. */
  emptyText?: string
  onSelect: (id: string | null) => void
}

/** The global stylesheet sets `ul { list-style: disc; padding-left: 1.2rem }` outside any layer, which beats Tailwind utilities. */
const PLAIN_LIST = { listStyle: 'none', paddingLeft: 0 } as const
/** Lane labels live in a column outside the scrolling plot. Below NARROW_PX the column and the minimum plot width shrink so a phone still shows a usable plot. */
const NARROW_PX = 640, LABEL_W = 170, LABEL_W_NARROW = 96, MIN_PLOT = 390, MIN_PLOT_NARROW = 320
const PAD_L = 36, PAD_R = 28, AXIS_H = 46, LANE_H = 46, CLUSTER_PX = 30, BG = palette.surface2

/** One severity marker glyph centred on (0,0). Colour and shape both encode the severity. */
export function Glyph({ severity, r = 6 }: { severity: Severity; r?: number }) {
  const { color, shape } = SEVERITY_STYLE[severity]
  switch (shape) {
    case 'diamond': return <path d={`M0,${-r * 1.3} L${r * 1.3},0 L0,${r * 1.3} L${-r * 1.3},0 Z`} fill={color} stroke={BG} strokeWidth={1} />
    case 'circle': return <circle r={r} fill={color} stroke={BG} strokeWidth={1} />
    case 'triangle': return <path d={`M0,${-r * 1.25} L${r * 1.2},${r * 0.9} L${-r * 1.2},${r * 0.9} Z`} fill={color} stroke={BG} strokeWidth={1} />
    case 'ring': return <circle r={r * 0.9} fill={BG} stroke={color} strokeWidth={2} />
    default: return <rect x={-r * 0.7} y={-r * 0.7} width={r * 1.4} height={r * 1.4} fill={color} stroke={BG} strokeWidth={1} />
  }
}

type Item = { key: string; kind: 'event' | 'cluster'; x: number; lane: number; ids: string[]; severity: Severity; event?: XEvent; cluster?: Cluster }

export const XRayCanvas = forwardRef<XRayCanvasHandle, Props>(function XRayCanvas({ events, lanes, untimed, domain, selectedId, highlightIds, invalidIds, flaggedIds, litIds, dimIds, footnotes, overlay, emptyText, onSelect }, ref) {
  const rootRef = useRef<HTMLDivElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const nodes = useRef(new Map<string, Element>())
  const pending = useRef<string | null>(null)
  const [, force] = useState(0)
  const [measured, setMeasured] = useState(0)
  const [scrollInfo, setScrollInfo] = useState({ can: false, atStart: true, atEnd: true })
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [openCluster, setOpenCluster] = useState<string | null>(null)
  const [untimedOpen, setUntimedOpen] = useState(false)

  const readScroll = () => {
    const el = scrollRef.current
    if (!el) return
    const next = { can: el.scrollWidth > el.clientWidth + 1, atStart: el.scrollLeft <= 1, atEnd: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 }
    setScrollInfo(o => (o.can === next.can && o.atStart === next.atStart && o.atEnd === next.atEnd ? o : next))
  }
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const read = () => { setMeasured(el.clientWidth); readScroll() }
    read()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [events.length > 0]) // eslint-disable-line react-hooks/exhaustive-deps

  const narrow = measured > 0 && measured < NARROW_PX
  const labelW = narrow ? LABEL_W_NARROW : LABEL_W
  const width = Math.max(narrow ? MIN_PLOT_NARROW : MIN_PLOT, measured - labelW)
  useEffect(() => { readScroll() }, [width, events]) // eslint-disable-line react-hooks/exhaustive-deps
  const scale = useMemo(() => createTimeScale(domain, PAD_L, width - PAD_R), [domain, width])
  const byId = useMemo(() => new Map([...events, ...untimed].map(e => [e.id, e])), [events, untimed])
  const laneItems = useMemo<{ service: string; items: Item[] }[]>(() => clusterLanes(events, lanes, scale.toX, CLUSTER_PX).map((l, lane) => ({
    service: l.service,
    items: l.clusters.map((c): Item => c.count === 1
      ? { key: `ev:${c.ids[0]}`, kind: 'event', x: scale.toX(c.start), lane, ids: c.ids, severity: c.maxSeverity, event: byId.get(c.ids[0]) }
      : { key: `cl:${c.key}`, kind: 'cluster', x: scale.toX(c.start), lane, ids: c.ids, severity: c.maxSeverity, cluster: c }),
  })), [events, lanes, scale, byId])
  const all = useMemo(() => laneItems.flatMap(l => l.items), [laneItems])
  const itemOf = (id: string | null) => (id ? all.find(i => i.ids.includes(id)) : undefined)
  const selectedItem = itemOf(selectedId)
  const currentKey = all.some(i => i.key === activeKey) ? activeKey : (selectedItem?.key ?? all[0]?.key ?? null)

  // A selected event that sits inside a cluster opens that cluster's member list, so the selection is visible and reachable.
  useEffect(() => { if (selectedItem?.kind === 'cluster') setOpenCluster(selectedItem.key) }, [selectedItem?.key]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (openCluster && !all.some(i => i.key === openCluster)) setOpenCluster(null) }, [all, openCluster])

  useImperativeHandle(ref, () => ({
    focusCanvas: () => rootRef.current?.focus(),
    focusEvent: (id: string) => { pending.current = id; force(n => n + 1) },
  }), [])

  useEffect(() => {
    const id = pending.current
    if (!id) return
    const item = itemOf(id)
    const key = item ? item.key : untimed.some(e => e.id === id) ? `un:${id}` : null
    if (!key) { pending.current = null; return }
    if (key.startsWith('un:') && !untimedOpen) { setUntimedOpen(true); return }
    const el = nodes.current.get(key) as (HTMLElement | SVGElement) | undefined
    if (!el) return
    pending.current = null
    setActiveKey(key)
    el.focus({ preventScroll: true })
    el.scrollIntoView?.({ block: 'nearest', inline: 'center' })
  })

  const ref$ = (key: string) => (el: Element | null) => { if (el) nodes.current.set(key, el); else nodes.current.delete(key) }
  const focusItem = (it: Item) => { setActiveKey(it.key); (nodes.current.get(it.key) as SVGElement | undefined)?.focus() }
  const activate = (it: Item) => { if (it.kind === 'event') onSelect(it.ids[0]); else setOpenCluster(k => (k === it.key ? null : it.key)) }

  const onSvgKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const key = (e.target as Element).closest?.('[data-key]')?.getAttribute('data-key')
    const cur = all.find(i => i.key === key)
    if (!cur) return
    const row = laneItems[cur.lane].items
    const at = row.indexOf(cur)
    let next: Item | undefined
    switch (e.key) {
      case 'ArrowRight': next = row[at + 1]; break
      case 'ArrowLeft': next = row[at - 1]; break
      case 'Home': next = row[0]; break
      case 'End': next = row[row.length - 1]; break
      case 'ArrowDown': case 'ArrowUp': {
        const other = laneItems[cur.lane + (e.key === 'ArrowDown' ? 1 : -1)]?.items
        next = other?.reduce<Item | undefined>((best, it) => (!best || Math.abs(it.x - cur.x) < Math.abs(best.x - cur.x) ? it : best), undefined)
        break
      }
      case 'Enter': case ' ': e.preventDefault(); activate(cur); return
      default: return
    }
    e.preventDefault()
    if (next) focusItem(next)
  }

  const open = all.find(i => i.key === openCluster && i.kind === 'cluster')
  const showBottomAxis = laneItems.length > 6
  const height = AXIS_H + laneItems.length * LANE_H + (showBottomAxis ? AXIS_H - 10 : 10)
  const axis = niceTicks(domain, Math.max(2, Math.floor((width - PAD_L - PAD_R) / 96)))
  const plotTop = AXIS_H, plotBottom = AXIS_H + laneItems.length * LANE_H
  const axisAt = (y: number) => <g aria-hidden>
    <line x1={0} x2={width - PAD_R / 2} y1={y} y2={y} stroke={palette.fg3} />
    {axis.ticks.map(t => <g key={t.ms} transform={`translate(${scale.toX(t.ms)},${y})`}>
      <line y1={y === plotTop ? -5 : 0} y2={y === plotTop ? 0 : 5} stroke={palette.fg3} />
      <text y={y === plotTop ? -17 : 18} textAnchor="middle" fontSize="12" fill={palette.fg2}>{t.label}</text>
      {t.date && <text y={y === plotTop ? -29 : 30} textAnchor="middle" fontSize="12" fill={palette.fg2}>{t.date}</text>}
    </g>)}
  </g>

  return <div ref={rootRef} tabIndex={-1} role="region" aria-label="Incident evidence timeline" className="outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-info"
    onKeyDown={e => { if (e.key === 'Escape') setOpenCluster(null) }}>
    {events.length === 0
      ? <p className="empty" role="status">{emptyText ?? 'No timed events to plot.'}</p>
      : <><div ref={wrapRef} className="flex rounded-t-md bg-surface-container">
        <div data-testid="xray-lane-labels" aria-hidden className="relative shrink-0 border-r border-outline-variant" style={{ width: labelW, height }}>
          <span className="absolute text-body-s text-on-surface-variant" style={{ left: narrow ? 8 : 14, top: plotTop - 24 }}>TIME (UTC) →</span>
          {laneItems.map((l, i) => {
            const total = l.items.reduce((n, it) => n + it.ids.length, 0)
            return <div key={l.service} className="absolute inset-x-0 flex flex-col justify-center" title={l.service === 'unknown' ? 'unknown: the source row had no service name' : l.service}
              style={{ top: plotTop + i * LANE_H, height: LANE_H, paddingLeft: narrow ? 8 : 14, paddingRight: 6, background: i % 2 ? palette.surface2 : palette.surface2 }}>
              <div className="truncate text-body-s font-semibold text-on-surface">{l.service}</div>
              <div className="text-body-s text-on-surface-variant">{total} event{total === 1 ? '' : 's'}</div>
            </div>
          })}
        </div>
        <div className="relative min-w-0 flex-1">
          <div ref={scrollRef} data-testid="xray-scroll" tabIndex={0} role="group" aria-label="Timeline plot, scrolls horizontally" onScroll={readScroll}
            className="overflow-x-auto outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-info">
        <svg width={width} height={height} role="group" aria-label={`Evidence lanes by service on a UTC time axis, ${laneItems.length} lane${laneItems.length === 1 ? '' : 's'}`} className="block select-none" onKeyDown={onSvgKey}>
          {laneItems.map((l, i) => <g key={l.service} aria-hidden>
            <rect x={0} y={plotTop + i * LANE_H} width={width} height={LANE_H} fill={i % 2 ? palette.surface2 : palette.surface2} />
            <line x1={0} x2={width - PAD_R / 2} y1={plotTop + i * LANE_H + LANE_H / 2} y2={plotTop + i * LANE_H + LANE_H / 2} stroke={palette.surface3} />
          </g>)}
          {axis.ticks.map(t => <line key={t.ms} aria-hidden x1={scale.toX(t.ms)} x2={scale.toX(t.ms)} y1={plotTop} y2={plotBottom} stroke={palette.surface3} />)}
          {axisAt(plotTop)}{showBottomAxis && axisAt(plotBottom)}
          {laneItems.map((l, i) => {
            const cy = plotTop + i * LANE_H + LANE_H / 2
            const total = l.items.reduce((n, it) => n + it.ids.length, 0)
            return <g key={l.service} role="group" aria-label={`Lane ${l.service}, ${total} event${total === 1 ? '' : 's'}`}>
              {l.items.map(it => {
                const selected = selectedItem?.key === it.key
                const exact = selectedId !== null && it.ids.includes(selectedId)
                const cited = !!highlightIds && it.ids.some(id => highlightIds.has(id))
                const bad = !!invalidIds && it.ids.some(id => invalidIds.has(id))
                const flagged = !!flaggedIds && it.ids.some(id => flaggedIds.has(id))
                const lit = !!litIds && it.ids.some(id => litIds.has(id))
                const dim = !!dimIds && it.ids.length > 0 && it.ids.every(id => dimIds.has(id))
                const note = footnotes ? it.ids.map(id => footnotes.get(id)).find(n => n != null) : undefined
                const st = SEVERITY_STYLE[it.severity]
                const base = it.kind === 'event' ? eventLabel(it.event as XEvent)
                  : `Cluster of ${it.ids.length} events in ${l.service}, ${formatClock((it.cluster as Cluster).start)} to ${formatClock((it.cluster as Cluster).end)} UTC, highest severity ${st.label}. Includes: ${it.ids.slice(0, 3).map(id => byId.get(id)?.message).filter(Boolean).join('; ')}${it.ids.length > 3 ? '…' : ''}. Press Enter to list the members.`
                const notes = [cited ? (bad ? 'cited by the saved run, citation rejected' : 'cited by the saved run') : '', flagged ? 'flagged by the evaluator' : ''].filter(Boolean).join('; ')
                const label = notes ? `${base} (${notes})` : base
                return <g key={it.key} ref={ref$(it.key)} data-key={it.key} data-kind={it.kind} data-severity={it.severity} data-shape={st.shape} data-event-id={it.kind === 'event' ? it.ids[0] : undefined}
                  transform={`translate(${it.x},${cy})`} role="button" tabIndex={it.key === currentKey ? 0 : -1} aria-label={label}
                  aria-pressed={it.kind === 'event' ? exact : undefined} aria-expanded={it.kind === 'cluster' ? openCluster === it.key : undefined}
                  className="group cursor-pointer outline-none" style={{ opacity: dim ? 0.35 : 1, transition: 'opacity .6s ease' }} onClick={() => { setActiveKey(it.key); activate(it) }} onFocus={() => setActiveKey(it.key)}>
                  <title>{label}</title>
                  {it.kind === 'cluster' && (it.cluster as Cluster).end > (it.cluster as Cluster).start &&
                    <line x1={0} x2={scale.toX((it.cluster as Cluster).end) - it.x} y1={0} y2={0} stroke={st.color} strokeOpacity={0.45} strokeWidth={4} strokeLinecap="round" />}
                  <circle r={14} fill="transparent" />
                  <circle r={it.kind === 'cluster' ? 15 : 12} fill="none" stroke={palette.info} strokeWidth={2.5} className="opacity-0 group-focus-visible:opacity-100" />
                  {selected && <circle r={it.kind === 'cluster' ? 14 : 11} fill="none" stroke={palette.fg} strokeWidth={2} data-selected-ring />}
                  {lit && <motion.circle r={17} fill={palette.proof} fillOpacity={0.12} stroke={palette.proof} strokeWidth={1.5} data-lit-ring initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 16 }} />}
                  {cited && <circle r={16} fill="none" stroke={bad ? palette.danger : palette.proof} strokeWidth={1.8} strokeDasharray={bad ? '0.5 3.5' : '5 3'} strokeLinecap="round" data-cited-ring={bad ? 'invalid' : 'valid'} />}
                  {flagged && <rect x={-19} y={-19} width={38} height={38} rx={3} fill="none" stroke={palette.judge} strokeWidth={2} data-flagged-ring />}
                  {it.kind === 'event' ? <Glyph severity={it.severity} /> : <>
                    <rect x={-13} y={-9} width={26} height={18} rx={9} fill={palette.surface3} stroke={st.color} strokeWidth={1.8} />
                    <text textAnchor="middle" y={4} fontSize="12" fontWeight="700" fill={palette.fg}>{it.ids.length > 99 ? '99+' : it.ids.length}</text></>}
                  {note != null && <motion.g data-footnote={note} initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 14 }} style={{ transformOrigin: '12px -14px' }}>
                    <circle cx={12} cy={-14} r={9} fill={palette.proof} /><text x={12} y={-10} textAnchor="middle" fontSize="12" fontWeight="700" fill={palette.bg}>{note}</text></motion.g>}
                </g>
              })}
            </g>
          })}
          {overlay?.({ toX: scale.toX, laneY: (svc: string) => { const i = laneItems.findIndex(l => l.service === svc); return i < 0 ? null : plotTop + i * LANE_H + LANE_H / 2 },
            laneIndex: (svc: string) => laneItems.findIndex(l => l.service === svc), width, plotTop, plotBottom, laneH: LANE_H, padL: PAD_L, padR: PAD_R })}
        </svg>
          </div>
          {scrollInfo.can && !scrollInfo.atStart && <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 w-8 bg-gradient-to-r from-surface-container to-transparent" data-testid="xray-fade-left" />}
          {scrollInfo.can && !scrollInfo.atEnd && <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-l from-surface-container to-transparent" data-testid="xray-fade-right" />}
        </div>
      </div>
      {scrollInfo.can && <p className="border-t border-outline-variant bg-surface-container px-3 py-1 text-body-s text-on-surface-variant">Scroll to see more of the timeline</p>}</>}
    {open?.cluster && <section role="region" aria-label="Cluster members" className="border-t border-outline-variant bg-surface-container px-4 py-3 text-body-s">
      <div className="flex items-start justify-between gap-2">
        <p className="text-on-surface"><b>{open.ids.length} events</b> in <b>{open.cluster.service}</b>, {formatUtc(open.cluster.start)} to {formatUtc(open.cluster.end)} UTC. They are close together on the time axis, so they are grouped. Every member is listed and selectable.</p>
        <button type="button" className="ghost !px-2 !py-1" aria-label="Close cluster member list" onClick={() => setOpenCluster(null)}><X size={14} aria-hidden /></button>
      </div>
      <ul role="list" style={PLAIN_LIST} className="m-0 mt-2 max-h-60 overflow-y-auto">{open.ids.map(id => {
        const e = byId.get(id) as XEvent
        return <li key={id}><button type="button" className={'flex w-full flex-wrap items-start gap-x-2 gap-y-0 border-b border-outline-variant px-2 py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-info sm:flex-nowrap ' + (selectedId === id ? 'bg-surface-container-high' : 'hover:bg-surface-container-high')}
          aria-pressed={selectedId === id} onClick={() => onSelect(id)}>
          <svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden className="mt-0 shrink-0"><Glyph severity={e.severity} r={5} /></svg>
          <span className="shrink-0 text-on-surface-variant sm:w-24">{SEVERITY_STYLE[e.severity].label}</span>
          <span className="shrink-0 font-mono text-body-s text-on-surface-variant sm:w-24">{e.timeMs === null ? '' : formatClock(e.timeMs)}</span>
          <span className="min-w-0 basis-full break-words text-on-surface sm:basis-0 sm:flex-1">{e.message.length > 140 ? e.message.slice(0, 139) + '…' : e.message}</span></button></li>
      })}</ul>
    </section>}
    {untimed.length > 0 && <section aria-label="Untimed evidence" className="border-t border-outline-variant px-4 py-3 text-body-s">
      <button type="button" className="flex items-center gap-2 text-left text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-info" aria-expanded={untimedOpen || events.length === 0}
        onClick={() => setUntimedOpen(o => !o)} disabled={events.length === 0}>
        {untimedOpen || events.length === 0 ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
        <b>Untimed evidence ({untimed.length})</b><span className="text-on-surface-variant">: no usable timestamp, so not placed on the time axis</span></button>
      {(untimedOpen || events.length === 0) && <ul role="list" style={PLAIN_LIST} className="m-0 mt-2 max-h-60 overflow-y-auto">{untimed.map(e => <li key={e.id}>
        <button type="button" ref={ref$(`un:${e.id}`)} aria-label={eventLabel(e)} aria-pressed={selectedId === e.id} onClick={() => onSelect(e.id)}
          className={'flex w-full flex-wrap items-start gap-x-2 gap-y-0 border-b border-outline-variant px-2 py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-info sm:flex-nowrap ' + (selectedId === e.id ? 'bg-surface-container-high' : 'hover:bg-surface-container-high')}>
          <svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden className="mt-0 shrink-0"><Glyph severity={e.severity} r={5} /></svg>
          <span className="shrink-0 text-on-surface-variant sm:w-24">{SEVERITY_STYLE[e.severity].label}</span>
          <span className="min-w-0 shrink-0 break-words text-on-surface-variant sm:w-28">{e.service}</span>
          <span className="min-w-0 basis-full break-words text-on-surface sm:basis-0 sm:flex-1">{e.message.length > 140 ? e.message.slice(0, 139) + '…' : e.message}</span></button></li>)}</ul>}
    </section>}
  </div>
})
