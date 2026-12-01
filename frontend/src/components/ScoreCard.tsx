'use client'

import type { Evaluation, Metric } from '@/lib/api'
import { ChipList } from './EvidenceChip'

export const METRIC_STATUS: Record<string, string> = { pass: 'Pass', fail: 'Fail', unverified: 'Unverified', not_applicable: 'Not applicable', withheld: 'Withheld' }

function MetricRow({ m }: { m: Metric }) {
  return <details className={'metric ' + m.status}>
    <summary><span className={'mstatus ' + m.status}>{METRIC_STATUS[m.status]}</span><b>{m.id.replace(/_/g, ' ')}</b>
      {m.value != null && <span className="mvalue">{Math.round(m.value * 100)}%</span>}</summary>
    <p className="criteria">{m.criteria}</p>
    <pre>{JSON.stringify(m.details, null, 2)}</pre>
    {m.refs.steps.length > 0 && <p><small className="muted">Trace steps: {m.refs.steps.map(s => '#' + s).join(', ')}</small></p>}
    {m.refs.evidence_ids.length > 0 && <ChipList ids={m.refs.evidence_ids} />}
  </details>
}

export function ScoreCard({ evaluation: e }: { evaluation: Evaluation }) {
  const verified = e.verification_status === 'verified'
  return <div className="scorecard">
    <div className="score-head">
      <span className={'vbadge ' + e.verification_status}>{verified ? (e.ground_truth?.kind === 'public-dataset' ? `Verified against ${e.ground_truth.dataset ?? 'public dataset'} label` : 'Verified against controlled label') : e.verification_status === 'partially_verified' ? 'Partially verified' : 'Unverified'}</span>
      <div className="overall">{e.overall_score != null ? <><strong>{e.overall_score.toFixed(1)}</strong><span>/ 100</span></> : <strong className="noscore">Not scored</strong>}</div>
    </div>
    <p className="score-note">{e.score.score_note}</p>
    {!verified && <p className="warn-box">The true root cause of this incident is unknown. This evaluation covers evidence and process quality only. It makes no statement about whether the diagnosis is correct.</p>}
    {e.failures.length > 0 && <section><h4>Failures</h4>{e.failures.map((f, i) => <div key={i} className={'failure ' + f.severity}><b>{f.code}</b> <small>{f.severity}</small><p>{f.message}</p>
      {f.refs.steps.length > 0 && <small className="muted">Steps: {f.refs.steps.map(s => '#' + s).join(', ')}</small>}
      {f.refs.evidence_ids.length > 0 && <ChipList ids={f.refs.evidence_ids} />}</div>)}</section>}
    {e.failures.length === 0 && e.overall_score != null && <p className="muted">No failures detected by the deterministic metrics.</p>}
    <section><h4>Metrics</h4>{e.metrics.map(m => <MetricRow key={m.id} m={m} />)}</section>
    {e.ground_truth && <section className="truth"><h4>Ground truth (revealed after the run)</h4>
      <p>Expected outcome: <b>{e.ground_truth.expected_outcome.replace('_', ' ')}</b>{e.ground_truth.root_cause && <> — {e.ground_truth.root_cause}</>}</p>
      {e.ground_truth.note && <small className="muted">{e.ground_truth.note}</small>}</section>}
    <small className="muted versions">Evaluator {e.evaluator_version} · <span title={`Scoring fingerprint ${e.scoring_config_hash}`}>scoring {e.scoring_config_version}</span> · investigator {e.agent_config_version} · evaluated {new Date(e.created_at).toLocaleString()}</small>
  </div>
}
