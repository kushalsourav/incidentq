'use client'

import type { Step } from '@/lib/api'
import { ChipList } from './EvidenceChip'

function summarize(step: Step): string {
  if (step.error) return `Error: ${step.error}`
  if (!step.result_json) return '—'
  try {
    const r = JSON.parse(step.result_json)
    if (typeof r.count === 'number') return `${r.count} row(s) returned`
    if (r.services) return `${r.services.length} service(s)`
    if (r.rows) return `${r.rows.length} row(s)`
    if (r.service) return `Summary of ${r.service}: ${r.events} events`
    if (r.tool !== undefined || r.content !== undefined) return r.tool ? `Requested tool ${r.tool}` : 'Final answer text'
  } catch { /* fall through */ }
  return 'result stored'
}

export function TraceView({ steps }: { steps: Step[] }) {
  if (!steps.length) return <p className="empty">No steps recorded yet.</p>
  return <ol className="trace">{steps.map(s => {
    const ms = s.finished_at ? Date.parse(s.finished_at) - Date.parse(s.started_at) : null
    return <li key={s.ordinal} className={s.error ? 'trace-err' : ''}>
      <div className="trace-top"><b>#{s.ordinal}</b><span className="kind">{s.kind.replace('_', ' ')}</span>{s.tool_name && <code>{s.tool_name}</code>}{ms != null && <small className="muted">{ms} ms</small>}</div>
      {s.arguments_json && <code className="args">{s.arguments_json}</code>}
      <div className="trace-sum">{summarize(s)}{s.result_truncated ? ' (truncated)' : ''}</div>
      {s.returned_evidence_ids.length > 0 && <ChipList ids={s.returned_evidence_ids} />}
    </li>
  })}</ol>
}
