'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, type Run } from '@/lib/api'
import { hrefFor } from '@/lib/nav'
import { StatusBadge } from '../RunReport'
import { EventChips } from './EventChip'
import { linkCitations, parseTimeMs, type CitationLinks } from './xrayModel'
import { formatUtc } from './xrayView'
import { Select } from '@/components/ui'
import { AnsweredBy } from '@/components/AnsweredBy'

type ListState = { phase: 'loading' } | { phase: 'error'; message: string } | { phase: 'ready'; runs: Run[] }
type DetailState = { phase: 'idle' } | { phase: 'loading' } | { phase: 'error'; message: string } | { phase: 'ready'; run: Run }

type Props = {
  incidentId: string
  /** Ids of the loaded evidence rows (stable identity between renders). */
  loadedIds: ReadonlySet<string>
  /** True when the evidence list stopped at the row cap. */
  capped: boolean
  selectedId: string | null
  onSelectEvent: (id: string) => void
  /** The fully read selected run (null while loading, absent or failed to load). */
  onRunChange: (run: Run | null) => void
  /** Citation links of the selected run against the loaded evidence (null when there is no run). */
  onCitationsChange: (links: CitationLinks | null) => void
  onlyCited: boolean
  onOnlyCitedChange: (value: boolean) => void
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))
const when = (iso: string | null | undefined) => { const ms = parseTimeMs(iso); return ms === null ? (iso ?? 'unknown') : formatUtc(ms) }
const pct = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? `${Math.round(v * 100)}%` : null)
const STANCE_NOTE: Record<string, string> = { supported: 'Evidence cited as support', rejected: 'Evidence cited against', unresolved: 'Evidence cited (stance unresolved)' }

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="mt-3"><h4 className="mb-1 text-body-s text-on-surface-variant">{title}</h4>{children}</section>
}

export function InvestigationLens({ incidentId, loadedIds, capped, selectedId, onSelectEvent, onRunChange, onCitationsChange, onlyCited, onOnlyCitedChange }: Props) {
  const [list, setList] = useState<ListState>({ phase: 'loading' })
  const [detail, setDetail] = useState<DetailState>({ phase: 'idle' })
  const [chosen, setChosen] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setList({ phase: 'loading' })
    api<{ items: Run[] }>(`/api/incidents/${encodeURIComponent(incidentId)}/investigations`, { signal: controller.signal })
      .then(r => { if (!controller.signal.aborted) setList({ phase: 'ready', runs: [...(r.items ?? [])].sort((x, y) => (parseTimeMs(y.created_at) ?? 0) - (parseTimeMs(x.created_at) ?? 0)) }) })
      .catch(e => { if (!controller.signal.aborted) setList({ phase: 'error', message: message(e) }) })
    return () => controller.abort()
  }, [incidentId, attempt])

  const runs = list.phase === 'ready' ? list.runs : []
  const activeId = (chosen && runs.some(r => r.id === chosen) ? chosen : runs[0]?.id) ?? null

  useEffect(() => {
    if (!activeId) { setDetail({ phase: 'idle' }); return }
    const controller = new AbortController()
    setDetail({ phase: 'loading' })
    api<Run>(`/api/investigations/${encodeURIComponent(activeId)}`, { signal: controller.signal })
      .then(run => { if (!controller.signal.aborted) setDetail({ phase: 'ready', run }) })
      .catch(e => { if (!controller.signal.aborted) setDetail({ phase: 'error', message: message(e) }) })
    return () => controller.abort()
  }, [activeId, attempt])

  const run = detail.phase === 'ready' ? detail.run : null
  const links = useMemo(() => (run ? linkCitations(run, loadedIds) : null), [run, loadedIds])
  useEffect(() => { onRunChange(run) }, [run]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onCitationsChange(links) }, [links]) // eslint-disable-line react-hooks/exhaustive-deps

  const a = run?.answer ?? null
  const retry = () => setAttempt(n => n + 1)
  const chips = (ids: readonly string[]) => <EventChips ids={ids} links={links?.byId} loadedIds={loadedIds} selectedId={selectedId} capped={capped} onSelect={onSelectEvent} />
  const invalid = links?.links.filter(l => l.invalid) ?? []
  const missing = links?.links.filter(l => l.missing && !l.invalid) ?? []
  const confidence = a ? pct(a.confidence) : null
  const shownDiagnosed = runs.find(r => r.id === activeId)?.answer?.status === 'diagnosed'
  const otherDiagnosed = runs.filter(r => r.id !== activeId && r.answer?.status === 'diagnosed').length

  return <section className="panel flex min-w-0 flex-col p-4 text-body-s" aria-label="Investigation Lens">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h3 className="font-sans font-semibold text-body-m text-on-surface">Investigation Lens</h3>
        <p className="mt-1 text-body-s text-on-surface-variant">What a saved investigation run claimed, linked to the stored evidence.</p></div>
      {runs.length > 1 && <label className="flex min-w-0 max-w-full flex-col gap-1 text-body-s text-on-surface-variant">Saved run
        <Select className="w-auto min-w-32" aria-label="Saved run" value={activeId ?? ''} onChange={e => setChosen(e.target.value)}>
          {runs.map((r, i) => <option key={r.id} value={r.id}>{i === 0 ? 'Latest: ' : ''}{when(r.created_at)} · {r.status.replace(/_/g, ' ')} · {r.model_id}</option>)}
        </Select></label>}
    </div>

    {!shownDiagnosed && otherDiagnosed > 0 && <p className="mt-2 rounded-sm border border-outline-variant bg-info-container px-3 py-1 text-body-s text-on-surface" role="note" data-testid="lens-other-runs">
      {otherDiagnosed} other saved run{otherDiagnosed === 1 ? ' has' : 's have'} a diagnosis — choose in the run selector.</p>}
    {list.phase === 'loading' && <p className="empty motion-safe:animate-pulse" role="status">Loading saved runs…</p>}
    {list.phase === 'error' && <div className="mt-3"><div className="error" role="alert">Could not load saved runs: {list.message}</div><button type="button" className="ghost" onClick={retry}>Try again</button></div>}
    {list.phase === 'ready' && runs.length === 0 && <p className="empty" role="status">No saved investigation run exists for this incident. X-Ray never starts one.{' '}
      <Link href={hrefFor({ screen: 'investigate', incidentId })}>Open Investigate</Link> to run one.</p>}
    {list.phase === 'ready' && runs.length > 0 && detail.phase === 'loading' && <p className="empty motion-safe:animate-pulse" role="status">Loading run {activeId}…</p>}
    {detail.phase === 'error' && <div className="mt-3"><div className="error" role="alert">Could not load run {activeId}: {detail.message}</div><button type="button" className="ghost" onClick={retry}>Try again</button></div>}

    {run && links && <>
      <div className="mt-3 flex flex-wrap items-center gap-2" aria-label="Run status">
        <StatusBadge status={run.status} />
        <span className="text-body-s text-on-surface-variant">Saved run, not live. Read from the stored record; this screen calls no model and starts no investigation.</span>
      </div>

      {links.state === 'run_active' && <p className="warn-box mt-3" role="status">This run is {run.status} in the stored record. It has no answer yet, and this snapshot does not update while you watch. <button type="button" className="underline" onClick={retry}>Reload the saved run</button>.</p>}
      {links.state === 'run_failed' && <div className="mt-3 rounded-sm border border-error bg-error-container p-3 text-error" role="status">
        <b>{run.status === 'failed' ? 'Run failed' : run.status === 'timed_out' ? 'Run timed out' : run.status === 'limit_reached' ? 'Run stopped at a limit' : run.status === 'cancelled' ? 'Run cancelled' : `Run ended: ${run.status}`}</b>
        {links.reason && links.reason !== run.status ? <> (reason: {links.reason.replace(/_/g, ' ')})</> : null}
        <p className="mt-1">No diagnosis was produced. Nothing has been inferred in its place.</p></div>}
      {links.state === 'no_answer' && <p className="warn-box mt-3" role="status">The run finished without a stored answer. No diagnosis was produced.</p>}
      {links.state === 'insufficient_evidence' && <div className="mt-3 rounded-sm border border-warning bg-warning-container p-3 text-warning" role="status">
        <b>Insufficient evidence: no diagnosis.</b> The model reported that the evidence does not establish a root cause.
        {a?.summary && <p className="mt-1 text-on-surface">{a.summary}</p>}</div>}
      {links.state === 'diagnosed' && a && <div className="mt-3 rounded-sm border border-outline-variant bg-surface-container p-3">
        <span className="eyebrow">PROBABLE ROOT CAUSE (AI-INFERRED, NOT VERIFIED HERE)</span>
        <p className="mt-1 text-body-m font-semibold text-on-surface">{a.root_cause || 'The run is marked diagnosed but stored no root cause text.'}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2"><span className="text-on-surface-variant">Cited:</span>{chips(a.root_cause_evidence_ids ?? [])}</div>
        {a.summary && <p className="mt-2 text-on-surface">{a.summary}</p>}</div>}

      {a && confidence && <p className="mt-2 text-body-s text-on-surface-variant" data-testid="lens-confidence">
        Model confidence {confidence} is self-reported by the model, not independently verified.</p>}

      {links.links.length > 0 && <div className="mt-3 flex flex-wrap items-center gap-3 text-body-s text-on-surface">
        <span>{links.links.length} cited id{links.links.length === 1 ? '' : 's'}: {links.links.length - invalid.length - missing.length} accepted and loaded, {invalid.length} rejected, {missing.length} not in loaded evidence.</span>
        <label className="flex items-center gap-1"><input type="checkbox" checked={onlyCited} onChange={e => onOnlyCitedChange(e.target.checked)} />Show only cited events</label></div>}

      {invalid.length > 0 && <section className="mt-3 rounded-sm border border-error bg-error-container p-3 text-error" aria-label="Invalid citations">
        <h4 className="mb-1 text-body-s">Invalid citations ({invalid.length})</h4>
        <p className="mb-2">The citation check rejected these ids. They are shown as the model wrote them and are not counted as support.</p>
        <ul style={{ listStyle: 'none', paddingLeft: 0 }} className="m-0 flex flex-col gap-1">{invalid.map(l => <li key={l.id} className="flex flex-wrap items-start gap-2">
          {chips([l.id])}</li>)}</ul></section>}
      {missing.length > 0 && <p className="warn-box mt-3" role="note">{missing.length} cited id{missing.length === 1 ? ' is' : 's are'} not in the loaded evidence ({missing.map(l => l.id).join(', ')}).
        {capped ? ' Only part of this incident\'s evidence is loaded, so they may be among the rows that were not loaded.' : ' They do not match a stored row of this incident.'}</p>}

      {(a?.hypotheses?.length ?? 0) > 0 && <Section title="Hypotheses (as stored)">
        <ul style={{ listStyle: 'none', paddingLeft: 0 }} className="m-0">{a?.hypotheses.map((h, i) => <li key={i} className="border-b border-outline-variant py-2">
          <div className="flex flex-wrap items-center gap-2"><span className={'stance ' + h.stance}>{h.stance}</span><span className="text-on-surface">{h.statement}</span></div>
          <div className="mt-1 flex flex-wrap items-center gap-2"><span className="text-on-surface-variant">{STANCE_NOTE[h.stance] ?? 'Evidence cited'}:</span>{chips(h.evidence_ids ?? [])}</div></li>)}</ul></Section>}
      {(a?.claims?.length ?? 0) > 0 && <Section title="Claims">
        <ul style={{ listStyle: 'none', paddingLeft: 0 }} className="m-0">{a?.claims.map((c, i) => <li key={i} className="border-b border-outline-variant py-2">
          <p className="text-on-surface">{c.text}</p><div className="mt-1 flex flex-wrap items-center gap-2"><span className="text-on-surface-variant">Cited:</span>{chips(c.evidence_ids ?? [])}</div></li>)}</ul></Section>}
      {(a?.next_checks?.length ?? 0) > 0 && <Section title="Next checks (suggested by the model)"><ul className="m-0 text-on-surface">{a?.next_checks.map((n, i) => <li key={i}>{n}</li>)}</ul></Section>}

      <Section title="Saved-run provenance">
        <dl className="m-0 grid grid-cols-[110px_minmax(0,1fr)] gap-x-2 gap-y-1 text-body-s">
          <dt className="text-on-surface-variant">Run</dt><dd className="m-0"><span title={run.id}>Saved run</span></dd>
          <dt className="text-on-surface-variant">Model</dt><dd className="m-0">{run.provider} / {run.model_id}</dd>
          {run.served_models && run.served_models.length > 0 && <><dt className="text-on-surface-variant">Served model</dt>
            <dd className="m-0">{run.served_models.join(', ')}{run.upstream_providers && run.upstream_providers.length > 0 ? ` via ${run.upstream_providers.join(', ')}` : ''}</dd></>}
          {run.answered_by && run.answered_by.length > 0 && <><dt className="text-on-surface-variant">Answered by</dt>
            <dd className="m-0"><AnsweredBy items={run.answered_by} pinnedProvider={run.provider} /></dd></>}
          <dt className="text-on-surface-variant">Agent version</dt><dd className="m-0">{run.agent_config_version} <span className="text-on-surface-variant" title={`Setup fingerprint ${run.agent_config_hash}`}>(hover for fingerprint)</span></dd>
          <dt className="text-on-surface-variant">Saved</dt><dd className="m-0">{when(run.created_at)} UTC</dd>
          <dt className="text-on-surface-variant">Tokens</dt><dd className="m-0">{run.tokens_in != null || run.tokens_out != null ? `${run.tokens_in ?? '?'} in, ${run.tokens_out ?? '?'} out` : 'not recorded'}</dd>
        </dl></Section>
      <p className="mt-3 text-body-s text-on-surface-variant">Stored fields only. No dependency or propagation edges are drawn here, and X-Ray never infers links between events from their timing.
        The Evidence Graph shows service-call edges that come from trace spans, labelled observed.</p>
    </>}
  </section>
}
