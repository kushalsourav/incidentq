'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { api, isActive, type Run } from '@/lib/api'
import { hrefFor } from '@/lib/nav'
import { METRIC_STATUS } from '../ScoreCard'
import { EventChips } from './EventChip'
import { parseTimeMs } from './xrayModel'
import { formatUtc } from './xrayView'

/**
 * The only fields of a saved evaluation this lens reads. Everything else in the response is ignored, so a field that should not be
 * shown (ground truth, expected outcome, label hash, metric details and criteria) can never reach the page.
 */
export type TrustEvaluation = {
  id: string; createdAt: string | null; evaluatorVersion: string | null; scoringVersion: string | null; scoringHash: string | null; agentVersion: string | null
  verificationStatus: string; overallScore: number | null; capApplied: boolean; scoreNote: string | null
  metrics: { id: string; status: string; value: number | null; steps: number[]; evidenceIds: string[] }[]
  failures: { code: string; severity: string; message: string; steps: number[]; evidenceIds: string[] }[]
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const nums = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [])

export function readEvaluation(raw: unknown): TrustEvaluation | null {
  if (!isObj(raw) || typeof raw.id !== 'string') return null
  const refs = (r: unknown) => (isObj(r) ? { steps: nums(r.steps), evidenceIds: strs(r.evidence_ids) } : { steps: [], evidenceIds: [] })
  const score = isObj(raw.score) ? raw.score : {}
  return {
    id: raw.id, createdAt: str(raw.created_at), evaluatorVersion: str(raw.evaluator_version), scoringVersion: str(raw.scoring_config_version), scoringHash: str(raw.scoring_config_hash),
    agentVersion: str(raw.agent_config_version), verificationStatus: str(raw.verification_status) ?? 'unknown',
    overallScore: typeof raw.overall_score === 'number' ? raw.overall_score : null, capApplied: raw.score_cap_applied === true, scoreNote: str(score.score_note),
    metrics: (Array.isArray(raw.metrics) ? raw.metrics : []).filter(isObj).map(m => ({ id: str(m.id) ?? 'unnamed', status: str(m.status) ?? 'unknown', value: typeof m.value === 'number' ? m.value : null, ...refs(m.refs) })),
    failures: (Array.isArray(raw.failures) ? raw.failures : []).filter(isObj).map(f => ({ code: str(f.code) ?? 'UNKNOWN', severity: str(f.severity) ?? '', message: str(f.message) ?? '', ...refs(f.refs) })),
  }
}

export type VerificationView = { label: string; detail: string; known: boolean; tone: 'ok' | 'neutral' | 'bad' }
/** Maps the served verification_status. Nothing is upgraded: an unrecognised value is shown verbatim and flagged. */
export function verificationView(status: string): VerificationView {
  switch (status) {
    case 'verified': return { label: 'Verified', detail: 'The saved evaluation compared this run with stored reference data. That data is not shown on this screen.', known: true, tone: 'ok' }
    case 'partially_verified': return { label: 'Partially verified', detail: 'Only part of this run could be checked against stored reference data.', known: true, tone: 'neutral' }
    case 'unverified': return { label: 'Unverified', detail: 'Root-cause accuracy unverified. This evaluation covers evidence and process quality only and says nothing about whether the diagnosis is correct.', known: true, tone: 'neutral' }
    case 'failed': return { label: 'Failed', detail: 'The evaluation reports that verification failed.', known: true, tone: 'bad' }
    case 'withheld': return { label: 'Withheld', detail: 'This result is withheld for this case and is not shown.', known: true, tone: 'neutral' }
    default: return { label: status, detail: 'Unknown status: this screen does not know how to read it, so it is shown exactly as served and nothing is concluded from it.', known: false, tone: 'neutral' }
  }
}

type State = { phase: 'idle' } | { phase: 'loading' } | { phase: 'error'; message: string } | { phase: 'ready'; items: TrustEvaluation[] }

type Props = {
  incidentId: string
  /** The run selected in the Investigation Lens, fully read (null when there is none yet). */
  run: Run | null
  loadedIds: ReadonlySet<string>
  capped: boolean
  selectedId: string | null
  onSelectEvent: (id: string) => void
  /** Evidence ids flagged by the evaluator (failures and failed metrics), or null. */
  onFlaggedChange: (ids: ReadonlySet<string> | null) => void
}

const TONE = { ok: 'border-primary bg-primary-container text-primary', neutral: 'border-tertiary bg-surface-container-high text-tertiary', bad: 'border-error bg-error-container text-error', warn: 'border-warning bg-warning-container text-warning' }

/**
 * Colour of the verification pill. Success green is only for a verified evaluation that has a score and was not capped: "Verified" beside "Not scored"
 * or beside a capped score reads as success when it is not, so those cases get the neutral or warning tone. The wording is not changed.
 */
export function pillTone(view: VerificationView, overallScore: number | null, capApplied: boolean): 'ok' | 'neutral' | 'bad' | 'warn' {
  if (view.tone === 'bad') return 'bad'
  if (capApplied) return 'warn'
  if (view.tone === 'ok' && overallScore === null) return 'neutral'
  return view.tone
}

export function TrustLens({ incidentId, run, loadedIds, capped, selectedId, onSelectEvent, onFlaggedChange }: Props) {
  const [state, setState] = useState<State>({ phase: 'idle' })
  const [attempt, setAttempt] = useState(0)
  const runId = run?.id ?? null
  const finished = run ? !isActive(run.status) : false

  useEffect(() => {
    if (!runId || !finished) { setState({ phase: 'idle' }); return }
    const controller = new AbortController()
    setState({ phase: 'loading' })
    api<{ items: unknown[] }>(`/api/investigations/${encodeURIComponent(runId)}/evaluations`, { signal: controller.signal })
      .then(r => { if (!controller.signal.aborted) setState({ phase: 'ready', items: (r.items ?? []).map(readEvaluation).filter((e): e is TrustEvaluation => e !== null) }) })
      .catch(e => { if (!controller.signal.aborted) setState({ phase: 'error', message: e instanceof Error ? e.message : String(e) }) })
    return () => controller.abort()
  }, [runId, finished, attempt])

  const latest = state.phase === 'ready' ? state.items[0] ?? null : null
  const flagged = useMemo(() => {
    if (!latest) return null
    const ids = new Set<string>()
    for (const f of latest.failures) f.evidenceIds.forEach(i => ids.add(i))
    for (const m of latest.metrics) if (m.status === 'fail') m.evidenceIds.forEach(i => ids.add(i))
    return ids.size ? ids : null
  }, [latest])
  useEffect(() => { onFlaggedChange(flagged) }, [flagged]) // eslint-disable-line react-hooks/exhaustive-deps

  const chips = (ids: readonly string[]) => <EventChips ids={ids} loadedIds={loadedIds} selectedId={selectedId} capped={capped} onSelect={onSelectEvent} />
  const confidence = run?.answer && typeof run.answer.confidence === 'number' && Number.isFinite(run.answer.confidence) ? `${Math.round(run.answer.confidence * 100)}%` : null
  const view = latest ? verificationView(latest.verificationStatus) : null
  const tone = latest && view ? pillTone(view, latest.overallScore, latest.capApplied) : 'neutral'
  const noDiagnosis = !run?.answer || run.answer.status !== 'diagnosed'
  const withheld = latest?.metrics.filter(m => m.status === 'withheld').length ?? 0
  const placeholders = latest?.metrics.filter(m => (m.id === 'investigation_coverage' || m.id === 'hypothesis_quality') && m.status === 'not_applicable').map(m => m.id.replace(/_/g, ' ')) ?? []

  return <section className="panel flex min-w-0 flex-col p-4 text-body-s" aria-label="Trust Lens">
    <h3 className="font-sans font-semibold text-body-m text-on-surface">Trust Lens</h3>
    <p className="mt-1 text-body-s text-on-surface-variant">The latest saved evaluation of the selected run, read from the stored record. Deterministic checks of evidence and process; no model is called here.</p>
    {confidence && <p className="mt-2 rounded-sm border border-warning bg-warning-container px-3 py-2 text-body-s text-warning" data-testid="trust-confidence">
      Model confidence {confidence} is self-reported by the model, not independently verified. It is not a verification result.</p>}

    {!run && <p className="empty" role="status">No saved run is selected, so there is no evaluation to show.</p>}
    {run && !finished && <p className="warn-box mt-3" role="status">This run has not finished ({run.status}). Evaluation is a separate step that happens after a run finishes.</p>}
    {state.phase === 'loading' && <p className="empty motion-safe:animate-pulse" role="status">Loading saved evaluations…</p>}
    {state.phase === 'error' && <div className="mt-3"><div className="error" role="alert">Could not load evaluations: {state.message}</div><button type="button" className="ghost" onClick={() => setAttempt(n => n + 1)}>Try again</button></div>}
    {state.phase === 'ready' && !latest && <div className="mt-3 rounded-sm border border-outline-variant bg-surface-container p-3" role="status">
      <b>No evaluation yet.</b>
      <p className="mt-1 text-on-surface-variant">This saved run has not been evaluated. Evaluation is a separate step, and this screen cannot start it. Nothing here is scored or verified until it is done.</p></div>}

    {latest && view && <>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <span className={'rounded-full border px-3 py-1 text-body-s ' + TONE[tone]} data-testid="trust-status" data-status={latest.verificationStatus} data-tone={tone}>Verification: {view.label}</span>
        <div data-testid="trust-score">{latest.overallScore !== null
          ? <><strong className="font-sans text-headline-s">{latest.overallScore.toFixed(1)}</strong>{' '}<span className="text-on-surface-variant">/ 100</span>{latest.capApplied && <span className="ml-1 text-body-s text-warning">(capped)</span>}</>
          : <><strong className="font-sans font-semibold text-body-l text-on-surface-variant">Not scored</strong><span className="text-body-s text-on-surface-variant"> — {noDiagnosis ? 'no answer to score' : 'no overall score was stored'}</span></>}</div>
      </div>
      <p className="mt-2 text-body-s text-on-surface">{view.detail}</p>
      {!view.known && <p className="warn-box mt-2" role="note">Unknown status “{latest.verificationStatus}”. Shown as served; it is not treated as verified.</p>}
      {latest.capApplied && <p className="mt-2 rounded-sm border-2 border-warning bg-warning-container px-3 py-2 text-body-s font-semibold text-warning" role="note" data-testid="trust-cap">Score cap applied: a critical failure limited this score.</p>}
      {latest.scoreNote && <p className="mt-2 text-body-s text-on-surface-variant" data-testid="trust-score-note">{latest.scoreNote}</p>}
      {state.phase === 'ready' && state.items.length > 1 && <p className="mt-1 text-body-s text-on-surface-variant">{state.items.length} evaluations are saved for this run; the latest is shown.</p>}
      {withheld > 0 && <p className="warn-box mt-2" role="note">{withheld} metric{withheld === 1 ? ' is' : 's are'} withheld for this case. No value is available for {withheld === 1 ? 'it' : 'them'}, and nothing is inferred about {withheld === 1 ? 'it' : 'them'}.</p>}

      <section className="mt-3" aria-label="Evaluation failures"><h4 className="mb-1 text-body-s text-on-surface-variant">Failures ({latest.failures.length})</h4>
        {latest.failures.length === 0 ? <p className="text-on-surface-variant">{latest.overallScore !== null ? 'No failures were recorded by the deterministic metrics.' : 'No failures were recorded. This run was not scored.'}</p>
          : <ul style={{ listStyle: 'none', paddingLeft: 0 }} className="m-0">{latest.failures.map((f, i) => <li key={i} className="border-b border-outline-variant py-2">
            <div className="flex flex-wrap items-center gap-2"><code className="text-error">{f.code}</code>{f.severity && <small className="text-on-surface-variant">{f.severity}</small>}</div>
            {f.message && <p className="mt-0 text-on-surface">{f.message}</p>}
            {f.steps.length > 0 && <small className="text-on-surface-variant">Trace steps: {f.steps.map(s => '#' + s).join(', ')}</small>}
            {f.evidenceIds.length > 0 && <div className="mt-1 flex flex-wrap items-center gap-2"><span className="text-warning">Flagged by evaluator:</span>{chips(f.evidenceIds)}</div>}</li>)}</ul>}
      </section>

      <section className="mt-3" aria-label="Evaluation metrics"><h4 className="mb-1 text-body-s text-on-surface-variant">Metrics ({latest.metrics.length})</h4>
        {latest.metrics.length === 0 ? <p className="text-on-surface-variant">No metrics were stored.</p>
          : <ul style={{ listStyle: 'none', paddingLeft: 0 }} className="m-0">{latest.metrics.map(m => <li key={m.id} className="border-b border-outline-variant py-1" data-metric={m.id}>
            <div className="flex flex-wrap items-center gap-2"><span className={'mstatus ' + m.status}>{METRIC_STATUS[m.status] ?? `${m.status} (unrecognised)`}</span><b className="text-on-surface">{m.id.replace(/_/g, ' ')}</b>
              {m.value !== null && m.status !== 'withheld' && <span className="ml-auto text-on-surface-variant">{Math.round(m.value * 100)}%</span>}</div>
            {m.evidenceIds.length > 0 && <div className="mt-1 flex flex-wrap items-center gap-2"><span className="text-on-surface-variant">{m.status === 'fail' ? 'Flagged by evaluator:' : 'Evidence referenced:'}</span>{chips(m.evidenceIds)}</div>}</li>)}</ul>}
        {placeholders.length > 0 && <p className="mt-1 text-body-s text-on-surface-variant">The {placeholders.join(' and ')} metric{placeholders.length === 1 ? ' is' : 's are'} not computed by this evaluator version. No value is shown.</p>}
      </section>

      <p className="mt-3 text-body-s text-on-surface-variant">Evaluator {latest.evaluatorVersion ?? 'unknown'} · scoring {latest.scoringVersion ?? 'unknown'}{latest.scoringHash ? ` (${latest.scoringHash.slice(0, 8)})` : ''} · agent config {latest.agentVersion ?? 'unknown'}
        {latest.createdAt && (() => { const ms = parseTimeMs(latest.createdAt); return ` · evaluated ${ms === null ? latest.createdAt : formatUtc(ms)} UTC` })()}</p>
    </>}

    {run && <Link className="mt-3 w-fit text-body-s" href={hrefFor({ screen: 'evaluation', incidentId, runId: run.id })}>Open the Evaluation Lab for the full scorecard</Link>}
  </section>
}
