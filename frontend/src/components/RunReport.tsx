'use client'

import type { Run } from '@/lib/api'
import { ChipList, EvidenceChip } from './EvidenceChip'
import { AnsweredBy } from './AnsweredBy'

const STATUS_TEXT: Record<string, string> = {
  queued: 'Waiting to start', running: 'Running', succeeded: 'Succeeded', failed: 'Failed', timed_out: 'Timed out', limit_reached: 'Limit reached', cancelled: 'Cancelled',
}

export function StatusBadge({ status }: { status: string }) {
  return <span className={'status ' + status}>{STATUS_TEXT[status] ?? status}</span>
}

function seconds(run: Run): string {
  if (!run.started_at || !run.finished_at) return '—'
  return `${((Date.parse(run.finished_at) - Date.parse(run.started_at)) / 1000).toFixed(1)} s`
}

export function RunReport({ run }: { run: Run }) {
  const a = run.answer
  const invalid: Record<string, string> = {}
  run.citation_errors.forEach(e => { invalid[e.evidence_id] = e.reason })
  const active = run.status === 'queued' || run.status === 'running'
  return <div className="report">
    <div className="report-head">
      <StatusBadge status={run.status} />
      {run.failure_reason && <span className="reason">reason: {run.failure_reason.replace(/_/g, ' ')}</span>}
      <small className="muted">{run.provider} / {run.model_id} · <span title={`Setup fingerprint ${run.agent_config_hash}`}>investigator {run.agent_config_version}</span> · {seconds(run)}
        {run.tokens_in != null && <> · tokens {run.tokens_in}/{run.tokens_out}</>}</small>
      {run.served_models && run.served_models.length > 0 && <small className="muted" aria-label="Served model">
        served by {run.served_models.join(', ')}{run.upstream_providers && run.upstream_providers.length > 0 && <> via {run.upstream_providers.join(', ')}</>}
        {run.cost_total != null && <> · reported cost {run.cost_total}</>}</small>}
      {run.answered_by && run.answered_by.length > 0 && <small className="muted" aria-label="Answered by"><AnsweredBy items={run.answered_by} pinnedProvider={run.provider} /></small>}
      {!active && <small className="muted" aria-label="Saved run notice">Saved run of {run.model_id}, read from the stored record. This page does not call a model and is not a live investigation.</small>}
    </div>
    {!a && <p className="empty">{active ? 'Investigation in progress. Steps appear below as they are saved.' : 'This run produced no diagnosis. Nothing has been inferred in its place.'}</p>}
    {a && <>
      <div className="diagnosis">
        <span className="eyebrow">{a.status === 'diagnosed' ? 'PROBABLE ROOT CAUSE' : 'INSUFFICIENT EVIDENCE'}</span>
        <h3>{a.status === 'diagnosed' ? a.root_cause : 'The evidence does not establish a root cause.'}</h3>
        {a.status === 'diagnosed' && <div className="cites"><small className="muted">Cited:</small> <ChipList ids={a.root_cause_evidence_ids} invalid={invalid} /></div>}
        {a.summary && <p>{a.summary}</p>}
        <small className="muted">Model-estimated confidence {Math.round(a.confidence * 100)}%. This is the model's own estimate, not a verified probability.</small>
      </div>
      {a.hypotheses.length > 0 && <section><h4>Hypotheses</h4>{a.hypotheses.map((h, i) => <div key={i} className="row"><span className={'stance ' + h.stance}>{h.stance}</span><span>{h.statement}</span><ChipList ids={h.evidence_ids} invalid={invalid} /></div>)}</section>}
      {a.claims.length > 0 && <section><h4>Claims</h4>{a.claims.map((c, i) => <div key={i} className="row"><span>{c.text}</span><ChipList ids={c.evidence_ids} invalid={invalid} /></div>)}</section>}
      {a.next_checks.length > 0 && <section><h4>Suggested next checks</h4><ul>{a.next_checks.map((n, i) => <li key={i}>{n}</li>)}</ul></section>}
    </>}
    {run.citation_errors.length > 0 && <section className="warn-box" role="alert"><h4>Invalid citations ({run.citation_errors.length})</h4>
      <p>These citations were kept as the model wrote them and are not counted as support.</p>
      {run.citation_errors.map((e, i) => <div key={i} className="row"><code>{e.ref}</code><EvidenceChip id={e.evidence_id} invalidReason={e.reason} /></div>)}</section>}
    <details className="limits"><summary>Run limits and identifiers</summary>
      <pre>{JSON.stringify({ id: run.id, limits: run.limits, prompt_hash: run.prompt_hash, content_hash: run.content_hash }, null, 2)}</pre></details>
  </div>
}
