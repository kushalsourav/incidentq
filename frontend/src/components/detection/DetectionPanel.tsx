'use client'

import type { Anomaly, DetectionRun } from '@/lib/api'
import { ChipList } from '../EvidenceChip'

const SEV = { high: 'bg-error-container text-error', medium: 'bg-warning-container text-warning', low: 'bg-surface-container-high text-info' } as const
const REASONS: Record<string, string> = {
  insufficient_history: 'not enough history for a baseline', no_timestamps: 'no timestamped evidence', no_timed_severe_events: 'no timestamped error events', span_too_long: 'time span too long for this bucket size',
}

export function AnomalyItem({ a }: { a: Anomaly }) {
  return <details className="border-b border-outline-variant py-2 text-body-s" data-testid="anomaly">
    <summary className="flex cursor-pointer flex-wrap items-center gap-2">
      <span className={`rounded-xs px-1 py-0 text-body-s  ${SEV[a.severity]}`}>{a.severity}</span>
      <code className="text-body-s text-info">{a.rule_id}</code>
      <span>{a.summary}</span>
      <small className="muted ml-auto">{a.basis}{a.window_start ? ` · ${a.window_start.slice(11, 19)} UTC` : ' · no timestamp'}</small>
    </summary>
    <div className="mt-2 flex flex-col gap-2 pl-1">
      {a.category === 'change' && <p className="text-body-s text-warning">A change event. Listed for context; it is not evidence of a failure by itself.</p>}
      <pre className="overflow-auto rounded-sm bg-surface-container p-2 text-body-s text-on-surface-variant">{JSON.stringify(a.details, null, 2)}</pre>
      <div><small className="muted">Evidence{a.evidence_total > a.evidence_ids.length ? ` (first ${a.evidence_ids.length} of ${a.evidence_total})` : ''}:</small> <ChipList ids={a.evidence_ids} /></div>
    </div>
  </details>
}

export function DetectionPanel({ run }: { run: DetectionRun }) {
  const r = run.result
  return <div className="px-4 py-4" aria-label="Detection result">
    <p className="mb-3 text-body-s text-on-surface-variant">{r.note}</p>
    <div className="mb-3 flex flex-wrap gap-4 text-body-s text-on-surface-variant">
      <span>{r.counts.evidence} evidence record(s)</span><span>{r.counts.metrics} metric point(s)</span><span>{r.counts.untimed} without timestamp</span>
      <span>{r.anomalies.length} anomal{r.anomalies.length === 1 ? 'y' : 'ies'}</span>
      <span className="muted"><span title={`Setup fingerprint ${run.config_hash}`}>detector {run.detector_version}</span> · {new Date(run.created_at).toLocaleString()}</span>
      {run.included_incident_ids.length > 1 && <span className="text-warning">includes {run.included_incident_ids.length - 1} merged incident(s)</span>}
    </div>
    {r.anomalies.length === 0 ? <p className="empty">No rule matched this evidence. That is not proof the system is healthy; it means none of the configured rules fired.</p>
      : r.anomalies.map(a => <AnomalyItem key={a.id} a={a} />)}
    {r.skipped.length > 0 && <div className="mt-3 text-body-s text-on-surface-variant"><b>Skipped rules:</b><ul className="mt-1">{r.skipped.map((s, i) =>
      <li key={i}><code>{s.rule_id}</code>{s.scope ? ` (${s.scope})` : ''}: {REASONS[s.reason] ?? s.reason}, {s.observed} of {s.required}{s.unit ? ` ${s.unit}` : ''} needed</li>)}</ul></div>}
  </div>
}
