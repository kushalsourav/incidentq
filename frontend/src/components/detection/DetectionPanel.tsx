'use client'

import type { Anomaly, DetectionRun } from '@/lib/api'
import { ChipList } from '../EvidenceChip'

const SEV = { high: 'bg-[#422b31] text-[#ef9c99]', medium: 'bg-[#433a27] text-[#f3c682]', low: 'bg-[#273a48] text-[#9accda]' } as const
const REASONS: Record<string, string> = {
  insufficient_history: 'not enough history for a baseline', no_timestamps: 'no timestamped evidence', no_timed_severe_events: 'no timestamped error events', span_too_long: 'time span too long for this bucket size',
}

export function AnomalyItem({ a }: { a: Anomaly }) {
  return <details className="border-b border-[#243344] py-2 text-[12.5px]" data-testid="anomaly">
    <summary className="flex cursor-pointer flex-wrap items-center gap-2">
      <span className={`rounded px-1.5 py-0.5 text-[10px] uppercase ${SEV[a.severity]}`}>{a.severity}</span>
      <code className="text-[11px] text-[#9fe3ff]">{a.rule_id}</code>
      <span>{a.summary}</span>
      <small className="muted ml-auto">{a.basis}{a.window_start ? ` · ${a.window_start.slice(11, 19)} UTC` : ' · no timestamp'}</small>
    </summary>
    <div className="mt-2 flex flex-col gap-2 pl-1">
      {a.category === 'change' && <p className="text-[11px] text-[#c9b98f]">A change event. Listed for context; it is not evidence of a failure by itself.</p>}
      <pre className="overflow-auto rounded-lg bg-[#0f1824] p-2 text-[11px] text-[#b7c8d6]">{JSON.stringify(a.details, null, 2)}</pre>
      <div><small className="muted">Evidence{a.evidence_total > a.evidence_ids.length ? ` (first ${a.evidence_ids.length} of ${a.evidence_total})` : ''}:</small> <ChipList ids={a.evidence_ids} /></div>
    </div>
  </details>
}

export function DetectionPanel({ run }: { run: DetectionRun }) {
  const r = run.result
  return <div className="px-5 py-4" aria-label="Detection result">
    <p className="mb-3 text-xs text-[#9daebe]">{r.note}</p>
    <div className="mb-3 flex flex-wrap gap-4 text-xs text-[#9daebe]">
      <span>{r.counts.evidence} evidence record(s)</span><span>{r.counts.metrics} metric point(s)</span><span>{r.counts.untimed} without timestamp</span>
      <span>{r.anomalies.length} anomal{r.anomalies.length === 1 ? 'y' : 'ies'}</span>
      <span className="muted">detector {run.detector_version} · config {run.config_version} ({run.config_hash.slice(0, 8)}) · {new Date(run.created_at).toLocaleString()}</span>
      {run.included_incident_ids.length > 1 && <span className="text-[#f0d9a3]">includes {run.included_incident_ids.length - 1} merged incident(s)</span>}
    </div>
    {r.anomalies.length === 0 ? <p className="empty">No rule matched this evidence. That is not proof the system is healthy; it means none of the configured rules fired.</p>
      : r.anomalies.map(a => <AnomalyItem key={a.id} a={a} />)}
    {r.skipped.length > 0 && <div className="mt-3 text-[11px] text-[#8ea2b4]"><b>Skipped rules:</b><ul className="mt-1">{r.skipped.map((s, i) =>
      <li key={i}><code>{s.rule_id}</code>{s.scope ? ` (${s.scope})` : ''}: {REASONS[s.reason] ?? s.reason}, {s.observed} of {s.required}{s.unit ? ` ${s.unit}` : ''} needed</li>)}</ul></div>}
  </div>
}
