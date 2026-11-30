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
import { SEVERITY_ORDER, buildXRayModel, filterEvents, type CitationLinks, type Severity } from './xrayModel'
import { DEFAULT_FILTERS, SEVERITY_STYLE, formatDuration, formatUtc, resolveRange, toEventFilter, type FilterState } from './xrayView'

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
  const tile = 'flex flex-col gap-0.5 rounded-lg border border-[#27384b] bg-[#101a27] px-3 py-2'

  return <section className="studio" aria-label="Incident X-Ray" onKeyDown={onKeyDown}>
    <div className="panel">
      <div className="panel-title"><div><h2>Incident X-Ray</h2><small>{title ?? incidentId}. Stored evidence on a UTC time axis, one lane per service. Read-only: nothing here calls a model.</small></div>
        <div className="actions text-xs"><Link className="ghost no-underline" href={hrefFor({ screen: 'graph', incidentId })}>Evidence graph</Link><Link className="ghost no-underline" href={hrefFor({ screen: 'detection', incidentId })}>Detection</Link><Link className="ghost no-underline" href={hrefFor({ screen: 'investigate', incidentId })}>Investigate</Link></div></div>

      {load.phase === 'loading' && <p className="empty motion-safe:animate-pulse" role="status">Loading evidence…</p>}
      {load.phase === 'error' && <div className="m-4"><div className="error" role="alert">Could not load evidence: {load.message}</div>
        <button type="button" className="ghost" onClick={() => setAttempt(a => a + 1)}>Try again</button></div>}
      {load.phase === 'ready' && total === 0 && <p className="empty">This incident has no evidence rows, so there is nothing to plot.</p>}

      {load.phase === 'ready' && total > 0 && <>
        <dl className="m-0 grid grid-cols-2 gap-2 px-5 py-3 text-xs min-[900px]:grid-cols-4" aria-label="Summary">
          <div className={tile}><dt className="text-[#7d92a6]">Evidence loaded</dt><dd className="m-0 font-display text-base">{loaded} of {total}</dd></div>
          <div className={tile}><dt className="text-[#7d92a6]">Time span (UTC)</dt><dd className="m-0 text-[12px]">{span ? <>{formatUtc(span.start)}<br />to {formatUtc(span.end)} ({formatDuration(span.end - span.start)})</> : 'no timed events'}</dd></div>
          <div className={tile}><dt className="text-[#7d92a6]">Lanes (services)</dt><dd className="m-0 font-display text-base">{model.lanes.length}</dd></div>
          <div className={tile}><dt className="text-[#7d92a6]">Untimed events</dt><dd className="m-0 font-display text-base">{model.untimed.length}</dd></div>
        </dl>
        {capped && <p className="warn-box mx-5 mb-3" role="note">Showing {loaded} of {total} evidence rows. X-Ray loads at most {MAX_EVENTS} rows in time order. Lanes, counts and filters cover the loaded rows only.</p>}
        {missingId && <p className="warn-box mx-5 mb-3" role="status">Evidence <code>{missingId}</code> was not found in the loaded evidence ({loaded} of {total} rows).{capped ? ` It may be among the ${total - loaded} rows that were not loaded.` : ' It does not belong to this incident.'}</p>}
        <FilterBar state={filters} onChange={setFilters} services={model.services} severities={presentSeverities} kinds={model.kinds} rangeError={rangeError} shown={timed.length + untimed.length} total={loaded} />
        <div className="grid gap-3 p-3 min-[900px]:grid-cols-[minmax(0,1fr)_380px]">
          <div className="panel min-w-0 min-[900px]:self-start">
            <XRayCanvas ref={canvas} events={timed} lanes={model.lanes} untimed={untimed} domain={viewDomain} selectedId={selectedId} highlightIds={citedIds} invalidIds={invalidIds} flaggedIds={flagged ?? undefined}
              emptyText={emptyText} onSelect={setSelectedId} />
            <div className="border-t border-[#27384b] px-4 py-3 text-[11px] text-[#9daebe]">
              <ul style={{ listStyle: 'none', paddingLeft: 0 }} className="m-0 flex flex-wrap gap-x-4 gap-y-1" aria-label="Marker legend">
                {SEVERITY_ORDER.map(s => <li key={s} className="flex items-center gap-1.5"><svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden><Glyph severity={s} r={5} /></svg>{SEVERITY_STYLE[s].label}<span className="text-[#6f8296]">({SEVERITY_STYLE[s].shapeName})</span></li>)}
                {citedIds && citedIds.size > 0 && <li className="flex items-center gap-1.5"><svg width="20" height="20" viewBox="-10 -10 20 20" aria-hidden><circle r={8} fill="none" stroke="#8fe0bb" strokeWidth={1.8} strokeDasharray="5 3" strokeLinecap="round" /></svg>Cited by the saved run<span className="text-[#6f8296]">(dashed ring)</span></li>}
                {invalidIds && invalidIds.size > 0 && <li className="flex items-center gap-1.5"><svg width="20" height="20" viewBox="-10 -10 20 20" aria-hidden><circle r={8} fill="none" stroke="#ff8a8a" strokeWidth={1.8} strokeDasharray="0.5 3.5" strokeLinecap="round" /></svg>Cited, citation rejected<span className="text-[#6f8296]">(dotted ring)</span></li>}
                {flagged && flagged.size > 0 && <li className="flex items-center gap-1.5"><svg width="20" height="20" viewBox="-10 -10 20 20" aria-hidden><rect x={-8} y={-8} width={16} height={16} rx={2} fill="none" stroke="#f0b45a" strokeWidth={2} /></svg>Flagged by evaluator<span className="text-[#6f8296]">(square outline)</span></li>}
                <li className="flex items-center gap-1.5"><svg width="30" height="16" viewBox="-15 -8 30 16" aria-hidden><rect x={-13} y={-8} width={26} height={16} rx={8} fill="#162433" stroke="#9daebe" strokeWidth={1.6} /><text textAnchor="middle" y={4} fontSize="10" fontWeight="700" fill="#e8f1f8">3</text></svg>Cluster of nearby events</li>
              </ul>
              <p className="mt-2 text-[#f0d9a3]" role="note">Position shows when evidence was recorded; proximity is not causation.</p>
              <p className="mt-1 text-[#6f8296]">Keys: ← → move along a lane, ↑ ↓ change lane, Home and End jump to the ends, Enter or Space select (or open a cluster), Esc clears the selection.</p>
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-3 min-[900px]:sticky min-[900px]:top-3 min-[900px]:self-start">
            <EventInspector evidence={selected} incidentId={incidentId} citation={selectedId ? cit?.byId[selectedId] ?? null : null}
              hiddenByFilters={!!selected && !visibleIds.has(selected.id)} onClear={clearSelection} />
            {sidePanel}
          </div>
        </div>
        <div className="grid items-start gap-3 px-3 pb-3 min-[900px]:grid-cols-2">
          <InvestigationLens incidentId={incidentId} loadedIds={loadedIds} capped={capped} selectedId={selectedId} onSelectEvent={selectEvent}
            onRunChange={setLensRun} onCitationsChange={setLensCitations} onlyCited={onlyCited} onOnlyCitedChange={setOnlyCited} />
          <TrustLens incidentId={incidentId} run={lensRun} loadedIds={loadedIds} capped={capped} selectedId={selectedId} onSelectEvent={selectEvent} onFlaggedChange={setFlagged} />
        </div>
      </>}
    </div>
  </section>
}
