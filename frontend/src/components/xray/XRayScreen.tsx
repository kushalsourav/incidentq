'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { api, type Evidence, type EvidencePage, type Incident, type Run } from '@/lib/api'
import { hrefFor } from '@/lib/nav'
import { EventInspector } from './EventInspector'
import { FilterBar } from './FilterBar'
import { InvestigationLens } from './InvestigationLens'
import { TrustLens } from './TrustLens'
import { Glyph, XRayCanvas, type XRayCanvasHandle } from './XRayCanvas'
import { XRayPanel, type PanelTab, type SelectedSummary } from './XRayPanel'
import { SEVERITY_ORDER, buildXRayModel, filterEvents, type CitationLinks, type Severity } from './xrayModel'
import { DEFAULT_FILTERS, SEVERITY_STYLE, formatClock, formatDuration, formatUtc, resolveRange, toEventFilter, type FilterState } from './xrayView'
import { palette } from '@/lib/theme'

/** Page size of the evidence read and the most rows X-Ray will load. */
export const PAGE_SIZE = 500
export const MAX_EVENTS = 2000

type Load = { phase: 'loading' } | { phase: 'error'; message: string } | { phase: 'ready'; evidence: Evidence[]; total: number }

async function loadEvidence(incidentId: string, signal: AbortSignal): Promise<{ evidence: Evidence[]; total: number }> {
  const evidence: Evidence[] = []
  let total = 0
  for (;;) {
    const page = await api<EvidencePage>(`/api/incidents/${encodeURIComponent(incidentId)}/evidence?order=time&limit=${PAGE_SIZE}&offset=${evidence.length}`, { signal })
    evidence.push(...page.items)
    total = page.total
    if (!page.truncated || page.items.length === 0 || evidence.length >= MAX_EVENTS) break
  }
  return { evidence: evidence.slice(0, MAX_EVENTS), total }
}

type Props = {
  incidentId: string
  /** From `?evidence=<id>`: selected and focused once the evidence has loaded. */
  evidenceId?: string
  /** Citations that override the Investigation Lens's own (kept for tests). Cited ids are ringed on the canvas and the inspector shows their validity. */
  citations?: CitationLinks | null
  /** Extra panel under the inspector (Investigation Lens and Trust Lens). */
  sidePanel?: ReactNode
}

export function XRayScreen({ incidentId, evidenceId, citations, sidePanel }: Props) {
  const [load, setLoad] = useState<Load>({ phase: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [title, setTitle] = useState<string | null>(null)
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [missingId, setMissingId] = useState<string | null>(null)
  const [lensRun, setLensRun] = useState<Run | null>(null)
  const [lensCitations, setLensCitations] = useState<CitationLinks | null>(null)
  const [flagged, setFlagged] = useState<ReadonlySet<string> | null>(null)
  const [onlyCited, setOnlyCited] = useState(false)
  const [tab, setTab] = useState<PanelTab>('event')
  // Filters start open on a wide screen and collapsed on a narrow one. The choice is kept here, so it survives filter changes and reloads of the evidence.
  const [filtersOpen, setFiltersOpen] = useState(() => (typeof window === 'undefined' || typeof window.matchMedia !== 'function' ? true : window.matchMedia('(min-width: 640px)').matches))
  const canvas = useRef<XRayCanvasHandle>(null)

  useEffect(() => {
    const controller = new AbortController()
    setLoad({ phase: 'loading' }); setSelectedId(null); setMissingId(null); setFilters(DEFAULT_FILTERS); setOnlyCited(false)
    loadEvidence(incidentId, controller.signal)
      .then(r => { if (!controller.signal.aborted) setLoad({ phase: 'ready', ...r }) })
      .catch(e => { if (!controller.signal.aborted) setLoad({ phase: 'error', message: e instanceof Error ? e.message : String(e) }) })
    api<Incident>(`/api/incidents/${encodeURIComponent(incidentId)}`, { signal: controller.signal }).then(i => { if (!controller.signal.aborted) setTitle(i.title) }).catch(() => undefined)
    return () => controller.abort()
  }, [incidentId, attempt])

  const evidence = load.phase === 'ready' ? load.evidence : null
  const model = useMemo(() => buildXRayModel(evidence ?? []), [evidence])
  const rawById = useMemo(() => new Map((evidence ?? []).map(e => [e.id, e])), [evidence])
  const presentSeverities = useMemo<Severity[]>(() => {
    const present = new Set([...model.events, ...model.untimed].map(e => e.severity))
    return SEVERITY_ORDER.filter(s => present.has(s))
  }, [model])

  const { range, error: rangeError } = resolveRange(filters, model.domain)
  const eventFilter = toEventFilter(filters, range, model.services, presentSeverities)
  const filteredTimed = useMemo(() => filterEvents(model.events, eventFilter), [model, filters, range?.start, range?.end]) // eslint-disable-line react-hooks/exhaustive-deps
  const filteredUntimed = useMemo(() => filterEvents(model.untimed, eventFilter), [model, filters, range?.start, range?.end]) // eslint-disable-line react-hooks/exhaustive-deps
  const loadedIds = useMemo(() => new Set(rawById.keys()), [rawById])
  const cit = citations ?? lensCitations
  const citedIds = useMemo(() => (cit ? new Set(cit.links.map(l => l.id)) : undefined), [cit])
  const invalidIds = useMemo(() => (cit ? new Set(cit.invalidIds) : undefined), [cit])
  const onlyCitedActive = onlyCited && !!citedIds && citedIds.size > 0
  const timed = useMemo(() => (onlyCitedActive ? filteredTimed.filter(e => citedIds?.has(e.id)) : filteredTimed), [filteredTimed, onlyCitedActive, citedIds])
  const untimed = useMemo(() => (onlyCitedActive ? filteredUntimed.filter(e => citedIds?.has(e.id)) : filteredUntimed), [filteredUntimed, onlyCitedActive, citedIds])
  const viewDomain = range ?? model.domain

  // Select (and focus) the evidence named in the URL once it has loaded; say so when it is not among the loaded rows.
  useEffect(() => {
    if (load.phase !== 'ready' || !evidenceId) { setMissingId(null); return }
    if (rawById.has(evidenceId)) { setMissingId(null); setSelectedId(evidenceId); canvas.current?.focusEvent(evidenceId) } else setMissingId(evidenceId)
  }, [load.phase, evidenceId, rawById])

  const clearSelection = useCallback(() => { setSelectedId(null); canvas.current?.focusCanvas() }, [])
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'Escape') return
    const tag = (e.target as HTMLElement).tagName
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return
    clearSelection()
  }

  const total = load.phase === 'ready' ? load.total : 0
  const loaded = load.phase === 'ready' ? load.evidence.length : 0
  const capped = load.phase === 'ready' && loaded < total
  const selected = selectedId ? rawById.get(selectedId) ?? null : null
  const visibleIds = useMemo(() => new Set([...timed, ...untimed].map(e => e.id)), [timed, untimed])
  const selectEvent = useCallback((id: string) => { setSelectedId(id); canvas.current?.focusEvent(id) }, [])
  const emptyText = model.events.length === 0
    ? `None of the ${model.total} loaded evidence rows has a usable timestamp, so there is no time axis to draw. They are listed below as untimed.`
    : onlyCitedActive ? 'No cited event is timed and passes the current filters. Turn off "Show only cited events" to see all events.' : 'No timed events match the current filters.'
  const span = model.domain
  const summary = useMemo<SelectedSummary | null>(() => {
    const e = selectedId ? [...model.events, ...model.untimed].find(x => x.id === selectedId) : undefined
    if (!e) return null
    return { id: e.id, severity: SEVERITY_STYLE[e.severity].label, service: e.service, time: e.timeMs === null ? 'no timestamp' : `${formatClock(e.timeMs)} UTC`, message: e.message.replace(/\s+/g, ' ').slice(0, 90) + (e.message.length > 90 ? '…' : '') }
  }, [selectedId, model])
  const stat = 'flex items-baseline gap-1'
  const citedCount = citedIds?.size ?? 0
  const rejectedCount = invalidIds?.size ?? 0
  const suffix = {
    investigation: citedCount > 0 ? `${citedCount} cited${rejectedCount > 0 ? `, ${rejectedCount} rejected` : ''}` : undefined,
    trust: flagged && flagged.size > 0 ? `${flagged.size} flagged` : undefined,
  }

  return <section className="studio" aria-label="Incident X-Ray" onKeyDown={onKeyDown}>
    <div className="panel overflow-clip">
      <div className="panel-title !px-4 !py-2 max-[639px]:flex-col max-[639px]:!px-3 [&_h2]:!mb-0"><div><h2>Incident X-Ray</h2><small>{title ?? incidentId}. Stored evidence on a UTC time axis, one lane per service. Read-only: nothing here calls a model.</small></div>
        <div className="actions text-body-s"><Link className="ghost no-underline" href={hrefFor({ screen: 'graph', incidentId })}>Evidence graph</Link><Link className="ghost no-underline" href={hrefFor({ screen: 'detection', incidentId })}>Detection</Link><Link className="ghost no-underline" href={hrefFor({ screen: 'investigate', incidentId })}>Investigate</Link></div></div>

      {load.phase === 'loading' && <p className="empty motion-safe:animate-pulse" role="status">Loading evidence…</p>}
      {load.phase === 'error' && <div className="m-4"><div className="error" role="alert">Could not load evidence: {load.message}</div>
        <button type="button" className="ghost" onClick={() => setAttempt(a => a + 1)}>Try again</button></div>}
      {load.phase === 'ready' && total === 0 && <p className="empty">This incident has no evidence rows, so there is nothing to plot.</p>}

      {load.phase === 'ready' && total > 0 && <>
        <dl className="m-0 flex flex-wrap gap-x-4 gap-y-1 border-b border-outline-variant bg-surface-container px-4 py-2 text-body-s max-[639px]:px-3" aria-label="Summary">
          <div className={stat}><dt className="text-on-surface-variant">Evidence loaded</dt><dd className="m-0 font-sans font-semibold text-body-m">{loaded} of {total}</dd></div>
          <div className={stat}><dt className="text-on-surface-variant">Time span (UTC)</dt><dd className="m-0 text-body-s">{span ? <>{formatUtc(span.start)} to {formatUtc(span.end)} ({formatDuration(span.end - span.start)})</> : 'no timed events'}</dd></div>
          <div className={stat}><dt className="text-on-surface-variant">Lanes (services)</dt><dd className="m-0 font-sans font-semibold text-body-m">{model.lanes.length}</dd></div>
          <div className={stat}><dt className="text-on-surface-variant">Untimed events</dt><dd className="m-0 font-sans font-semibold text-body-m">{model.untimed.length}</dd></div>
        </dl>
        {capped && <p className="warn-box mx-4 mt-2 max-[639px]:mx-3" role="note">Showing {loaded} of {total} evidence rows. X-Ray loads at most {MAX_EVENTS} rows in time order. Lanes, counts and filters cover the loaded rows only.</p>}
        {missingId && <p className="warn-box mx-4 mt-2 max-[639px]:mx-3" role="status">Evidence <code>{missingId}</code> was not found in the loaded evidence ({loaded} of {total} rows).{capped ? ` It may be among the ${total - loaded} rows that were not loaded.` : ' It does not belong to this incident.'}</p>}
        <FilterBar state={filters} onChange={setFilters} services={model.services} severities={presentSeverities} kinds={model.kinds} rangeError={rangeError} shown={timed.length + untimed.length} total={loaded}
          open={filtersOpen} onOpenChange={setFiltersOpen} />
        <div className="grid gap-3 p-3 max-[639px]:p-2 min-[1100px]:grid-cols-[minmax(0,1fr)_minmax(340px,400px)] min-[1100px]:grid-rows-[auto_1fr] min-[1100px]:items-start">
          <div className="panel min-w-0 min-[1100px]:col-start-1 min-[1100px]:row-start-1">
            <XRayCanvas ref={canvas} events={timed} lanes={model.lanes} untimed={untimed} domain={viewDomain} selectedId={selectedId} highlightIds={citedIds} invalidIds={invalidIds} flaggedIds={flagged ?? undefined}
              emptyText={emptyText} onSelect={setSelectedId} />
            <p className="border-t border-outline-variant px-4 py-2 text-body-s text-warning" role="note">Position shows when evidence was recorded; proximity is not causation.</p>
          </div>
          <div className="min-w-0 min-[1100px]:sticky min-[1100px]:top-3 min-[1100px]:col-start-2 min-[1100px]:row-span-2 min-[1100px]:row-start-1">
            <XRayPanel tab={tab} onTab={setTab} suffix={suffix} summary={summary}
              event={<>
                <EventInspector evidence={selected} incidentId={incidentId} citation={selectedId ? cit?.byId[selectedId] ?? null : null}
                  hiddenByFilters={!!selected && !visibleIds.has(selected.id)} onClear={clearSelection} />
                {sidePanel}
              </>}
              investigation={<InvestigationLens incidentId={incidentId} loadedIds={loadedIds} capped={capped} selectedId={selectedId} onSelectEvent={selectEvent}
                onRunChange={setLensRun} onCitationsChange={setLensCitations} onlyCited={onlyCited} onOnlyCitedChange={setOnlyCited} />}
              trust={<TrustLens incidentId={incidentId} run={lensRun} loadedIds={loadedIds} capped={capped} selectedId={selectedId} onSelectEvent={selectEvent} onFlaggedChange={setFlagged} />} />
          </div>
          <div className="panel min-w-0 min-[1100px]:col-start-1 min-[1100px]:row-start-2">
            <div className="px-4 py-3 text-body-s text-on-surface-variant">
              <ul style={{ listStyle: 'none', paddingLeft: 0 }} className="m-0 flex flex-wrap gap-x-4 gap-y-1" aria-label="Marker legend">
                {SEVERITY_ORDER.map(s => <li key={s} className="flex items-center gap-1"><svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden><Glyph severity={s} r={5} /></svg>{SEVERITY_STYLE[s].label}<span className="text-on-surface-variant">({SEVERITY_STYLE[s].shapeName})</span></li>)}
                {citedIds && citedIds.size > 0 && <li className="flex items-center gap-1"><svg width="20" height="20" viewBox="-10 -10 20 20" aria-hidden><circle r={8} fill="none" stroke={palette.proof} strokeWidth={1.8} strokeDasharray="5 3" strokeLinecap="round" /></svg>Cited by the saved run<span className="text-on-surface-variant">(dashed ring)</span></li>}
                {invalidIds && invalidIds.size > 0 && <li className="flex items-center gap-1"><svg width="20" height="20" viewBox="-10 -10 20 20" aria-hidden><circle r={8} fill="none" stroke={palette.danger} strokeWidth={1.8} strokeDasharray="0.5 3.5" strokeLinecap="round" /></svg>Cited, citation rejected<span className="text-on-surface-variant">(dotted ring)</span></li>}
                {flagged && flagged.size > 0 && <li className="flex items-center gap-1"><svg width="20" height="20" viewBox="-10 -10 20 20" aria-hidden><rect x={-8} y={-8} width={16} height={16} rx={2} fill="none" stroke={palette.judge} strokeWidth={2} /></svg>Flagged by evaluator<span className="text-on-surface-variant">(square outline)</span></li>}
                <li className="flex items-center gap-1"><svg width="30" height="16" viewBox="-15 -8 30 16" aria-hidden><rect x={-13} y={-8} width={26} height={16} rx={8} fill={palette.surface3} stroke={palette.fg2} strokeWidth={1.6} /><text textAnchor="middle" y={4} fontSize="12" fontWeight="700" fill={palette.fg}>3</text></svg>Cluster of nearby events</li>
              </ul>
              <p className="mt-2 text-on-surface-variant">Keys: ← → move along a lane, ↑ ↓ change lane, Home and End jump to the ends, Enter or Space select (or open a cluster), Esc clears the selection.</p>
            </div>
          </div>
        </div>
      </>}
    </div>
  </section>
}
