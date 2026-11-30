'use client'

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronDown, ChevronRight, X } from 'lucide-react'
import { clusterLanes, createTimeScale, type Cluster, type Domain, type Lane, type Severity, type XEvent } from './xrayModel'
import { SEVERITY_STYLE, eventLabel, formatClock, formatUtc, niceTicks } from './xrayView'

export type XRayCanvasHandle = {
  /** Moves keyboard focus to the canvas region itself (used after Escape). */
  focusCanvas: () => void
  /** Focuses the marker (or cluster marker, or untimed-list row) that holds this evidence id, scrolling it into view. Does nothing when it is not displayed. */
  focusEvent: (id: string) => void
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
  /** Shown instead of the plot when there is nothing to plot. */
  emptyText?: string
  onSelect: (id: string | null) => void
}

/** The global stylesheet sets `ul { list-style: disc; padding-left: 1.2rem }` outside any layer, which beats Tailwind utilities. */
const PLAIN_LIST = { listStyle: 'none', paddingLeft: 0 } as const
const LABEL_W = 170, PAD_R = 28, AXIS_H = 46, LANE_H = 46, MIN_W = 560, CLUSTER_PX = 30, BG = '#0f1824'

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

export const XRayCanvas = forwardRef<XRayCanvasHandle, Props>(function XRayCanvas({ events, lanes, untimed, domain, selectedId, highlightIds, invalidIds, flaggedIds, emptyText, onSelect }, ref) {
  const rootRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const nodes = useRef(new Map<string, Element>())
  const pending = useRef<string | null>(null)
  const [, force] = useState(0)
  const [measured, setMeasured] = useState(0)
  const [activeKey, setActiveKey] = useState<string | null>(null)
  const [openCluster, setOpenCluster] = useState<string | null>(null)
  const [untimedOpen, setUntimedOpen] = useState(false)

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const read = () => setMeasured(el.clientWidth)
    read()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [events.length > 0])

  const width = Math.max(MIN_W, measured)
  const scale = useMemo(() => createTimeScale(domain, LABEL_W + 22, width - PAD_R), [domain, width])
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
  const axis = niceTicks(domain, Math.max(2, Math.floor((width - LABEL_W - PAD_R) / 96)))
  const plotTop = AXIS_H, plotBottom = AXIS_H + laneItems.length * LANE_H
  const axisAt = (y: number) => <g aria-hidden>
    <line x1={LABEL_W} x2={width - PAD_R / 2} y1={y} y2={y} stroke="#3a4d61" />
    {axis.ticks.map(t => <g key={t.ms} transform={`translate(${scale.toX(t.ms)},${y})`}>
      <line y1={y === plotTop ? -5 : 0} y2={y === plotTop ? 0 : 5} stroke="#5b738a" />
      <text y={y === plotTop ? -17 : 18} textAnchor="middle" fontSize="10.5" fill="#b4c4d2">{t.label}</text>
      {t.date && <text y={y === plotTop ? -29 : 30} textAnchor="middle" fontSize="9.5" fill="#7d92a6">{t.date}</text>}
    </g>)}
  </g>

  return <div ref={rootRef} tabIndex={-1} role="region" aria-label="Incident evidence timeline" className="outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9fe3ff]"
    onKeyDown={e => { if (e.key === 'Escape') setOpenCluster(null) }}>
    {events.length === 0
      ? <p className="empty" role="status">{emptyText ?? 'No timed events to plot.'}</p>
      : <div ref={scrollRef} className="overflow-x-auto rounded-t-xl bg-[#0f1824]" data-testid="xray-scroll">
        <svg width={width} height={height} role="group" aria-label={`Evidence lanes by service on a UTC time axis, ${laneItems.length} lane${laneItems.length === 1 ? '' : 's'}`} className="block select-none" onKeyDown={onSvgKey}>
          <text x={14} y={plotTop - 14} fontSize="10.5" fill="#7d92a6" aria-hidden>TIME (UTC) →</text>
          {laneItems.map((l, i) => <g key={l.service} aria-hidden>
            <rect x={0} y={plotTop + i * LANE_H} width={width} height={LANE_H} fill={i % 2 ? '#111b28' : '#0f1824'} />
            <line x1={LABEL_W} x2={width - PAD_R / 2} y1={plotTop + i * LANE_H + LANE_H / 2} y2={plotTop + i * LANE_H + LANE_H / 2} stroke="#1f2e3f" />
          </g>)}
          {axis.ticks.map(t => <line key={t.ms} aria-hidden x1={scale.toX(t.ms)} x2={scale.toX(t.ms)} y1={plotTop} y2={plotBottom} stroke="#1c2a3a" />)}
          <line x1={LABEL_W} x2={LABEL_W} y1={plotTop} y2={plotBottom} stroke="#27384b" aria-hidden />
          {axisAt(plotTop)}{showBottomAxis && axisAt(plotBottom)}
          {laneItems.map((l, i) => {
            const cy = plotTop + i * LANE_H + LANE_H / 2
            const total = l.items.reduce((n, it) => n + it.ids.length, 0)
            return <g key={l.service} role="group" aria-label={`Lane ${l.service}, ${total} event${total === 1 ? '' : 's'}`}>
              <text x={14} y={cy - 2} fontSize="12" fontWeight="600" fill="#dce9f2" aria-hidden>{l.service.length > 21 ? l.service.slice(0, 20) + '…' : l.service}<title>{l.service}</title></text>
              <text x={14} y={cy + 12} fontSize="10" fill="#7d92a6" aria-hidden>{total} event{total === 1 ? '' : 's'}</text>
              {l.items.map(it => {
                const selected = selectedItem?.key === it.key
                const exact = selectedId !== null && it.ids.includes(selectedId)
                const cited = !!highlightIds && it.ids.some(id => highlightIds.has(id))
                const bad = !!invalidIds && it.ids.some(id => invalidIds.has(id))
                const flagged = !!flaggedIds && it.ids.some(id => flaggedIds.has(id))
                const st = SEVERITY_STYLE[it.severity]
                const base = it.kind === 'event' ? eventLabel(it.event as XEvent)
                  : `Cluster of ${it.ids.length} events in ${l.service}, ${formatClock((it.cluster as Cluster).start)} to ${formatClock((it.cluster as Cluster).end)} UTC, highest severity ${st.label}. Press Enter to list the members.`
                const notes = [cited ? (bad ? 'cited by the saved run, citation rejected' : 'cited by the saved run') : '', flagged ? 'flagged by the evaluator' : ''].filter(Boolean).join('; ')
                const label = notes ? `${base} (${notes})` : base
                return <g key={it.key} ref={ref$(it.key)} data-key={it.key} data-kind={it.kind} data-severity={it.severity} data-shape={st.shape} data-event-id={it.kind === 'event' ? it.ids[0] : undefined}
                  transform={`translate(${it.x},${cy})`} role="button" tabIndex={it.key === currentKey ? 0 : -1} aria-label={label}
                  aria-pressed={it.kind === 'event' ? exact : undefined} aria-expanded={it.kind === 'cluster' ? openCluster === it.key : undefined}
                  className="group cursor-pointer outline-none" onClick={() => { setActiveKey(it.key); activate(it) }} onFocus={() => setActiveKey(it.key)}>
                  <title>{label}</title>
                  {it.kind === 'cluster' && (it.cluster as Cluster).end > (it.cluster as Cluster).start &&
                    <line x1={0} x2={scale.toX((it.cluster as Cluster).end) - it.x} y1={0} y2={0} stroke={st.color} strokeOpacity={0.45} strokeWidth={4} strokeLinecap="round" />}
                  <circle r={14} fill="transparent" />
                  <circle r={it.kind === 'cluster' ? 15 : 12} fill="none" stroke="#9fe3ff" strokeWidth={2.5} className="opacity-0 group-focus-visible:opacity-100" />
                  {selected && <circle r={it.kind === 'cluster' ? 14 : 11} fill="none" stroke="#ffffff" strokeWidth={2} data-selected-ring />}
                  {cited && <circle r={16} fill="none" stroke={bad ? '#ff8a8a' : '#8fe0bb'} strokeWidth={1.8} strokeDasharray={bad ? '0.5 3.5' : '5 3'} strokeLinecap="round" data-cited-ring={bad ? 'invalid' : 'valid'} />}
                  {flagged && <rect x={-19} y={-19} width={38} height={38} rx={3} fill="none" stroke="#f0b45a" strokeWidth={2} data-flagged-ring />}
                  {it.kind === 'event' ? <Glyph severity={it.severity} /> : <>
                    <rect x={-13} y={-9} width={26} height={18} rx={9} fill="#162433" stroke={st.color} strokeWidth={1.8} />
                    <text textAnchor="middle" y={4} fontSize="10.5" fontWeight="700" fill="#e8f1f8">{it.ids.length > 99 ? '99+' : it.ids.length}</text></>}
                </g>
              })}
            </g>
          })}
        </svg>
      </div>}
    {open?.cluster && <section role="region" aria-label="Cluster members" className="border-t border-[#27384b] bg-[#101a27] px-4 py-3 text-xs">
      <div className="flex items-start justify-between gap-2">
        <p className="text-[#c9d6e4]"><b>{open.ids.length} events</b> in <b>{open.cluster.service}</b>, {formatUtc(open.cluster.start)} to {formatUtc(open.cluster.end)} UTC. They are close together on the time axis, so they are grouped. Every member is listed and selectable.</p>
        <button type="button" className="ghost !px-2 !py-1" aria-label="Close cluster member list" onClick={() => setOpenCluster(null)}><X size={14} aria-hidden /></button>
      </div>
      <ul role="list" style={PLAIN_LIST} className="m-0 mt-2 max-h-60 overflow-y-auto">{open.ids.map(id => {
        const e = byId.get(id) as XEvent
        return <li key={id}><button type="button" className={'flex w-full items-start gap-2 border-b border-[#1f2d3d] px-2 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#9fe3ff] ' + (selectedId === id ? 'bg-[#223548]' : 'hover:bg-[#162433]')}
          aria-pressed={selectedId === id} onClick={() => onSelect(id)}>
          <svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden className="mt-0.5 shrink-0"><Glyph severity={e.severity} r={5} /></svg>
          <span className="w-24 shrink-0 text-[#8ea2b4]">{SEVERITY_STYLE[e.severity].label}</span>
          <span className="w-24 shrink-0 font-mono text-[11px] text-[#9bb0c0]">{e.timeMs === null ? '' : formatClock(e.timeMs)}</span>
          <span className="min-w-0 flex-1 break-words text-[#dce9f2]">{e.message.length > 140 ? e.message.slice(0, 139) + '…' : e.message}</span></button></li>
      })}</ul>
    </section>}
    {untimed.length > 0 && <section aria-label="Untimed evidence" className="border-t border-[#27384b] px-4 py-3 text-xs">
      <button type="button" className="flex items-center gap-2 text-left text-[#c9d6e4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#9fe3ff]" aria-expanded={untimedOpen || events.length === 0}
        onClick={() => setUntimedOpen(o => !o)} disabled={events.length === 0}>
        {untimedOpen || events.length === 0 ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
        <b>Untimed evidence ({untimed.length})</b><span className="text-[#8ea2b4]">: no usable timestamp, so not placed on the time axis</span></button>
      {(untimedOpen || events.length === 0) && <ul role="list" style={PLAIN_LIST} className="m-0 mt-2 max-h-60 overflow-y-auto">{untimed.map(e => <li key={e.id}>
        <button type="button" ref={ref$(`un:${e.id}`)} aria-label={eventLabel(e)} aria-pressed={selectedId === e.id} onClick={() => onSelect(e.id)}
          className={'flex w-full items-start gap-2 border-b border-[#1f2d3d] px-2 py-1.5 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#9fe3ff] ' + (selectedId === e.id ? 'bg-[#223548]' : 'hover:bg-[#162433]')}>
          <svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden className="mt-0.5 shrink-0"><Glyph severity={e.severity} r={5} /></svg>
          <span className="w-24 shrink-0 text-[#8ea2b4]">{SEVERITY_STYLE[e.severity].label}</span>
          <span className="w-28 shrink-0 text-[#9bb0c0]">{e.service}</span>
          <span className="min-w-0 flex-1 break-words text-[#dce9f2]">{e.message.length > 140 ? e.message.slice(0, 139) + '…' : e.message}</span></button></li>)}</ul>}
    </section>}
  </div>
})
