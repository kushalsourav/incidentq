'use client'

import type { Anomaly, CorrelationGroup } from '@/lib/api'
import { ChipList } from '../EvidenceChip'

const BASIS: Record<string, string> = { time_proximity: 'close in time', shared_trace_id: 'shared trace id', shared_request_id: 'shared request id' }

export function CorrelationPanel({ groups, anomalies }: { groups: CorrelationGroup[]; anomalies: Anomaly[] }) {
  const byId = Object.fromEntries(anomalies.map(a => [a.id, a]))
  if (!groups.length) return <p className="empty">No correlation across services. Correlation needs anomalies in at least two services that are close in time or share a trace or request id.</p>
  return <div className="flex flex-col gap-4 px-4 py-4">{groups.map(g => <section key={g.id} className="rounded-md border border-outline-variant bg-surface-container p-4" aria-label="Correlation group">
    <div className="mb-2 flex flex-wrap items-center gap-2 text-body-s">
      <b className="font-sans font-semibold text-body-m">{g.services.join(' → ')}</b>
      <span className="muted">({g.services.length} services, {g.anomaly_ids.length} anomalies, linked by {g.basis.map(b => BASIS[b] ?? b).join(', ')})</span>
      {g.window_start && <span className="muted ml-auto">{g.window_start.slice(11, 19)} to {g.window_end?.slice(11, 19)} UTC</span>}
    </div>
    <p className="mb-3 rounded-sm border border-warning bg-warning-container px-3 py-2 text-body-s text-warning" role="note">{g.statement} The arrow shows order of first appearance, not a causal chain.</p>
    <ol className="flex flex-col gap-2">{g.timeline.map(t => <li key={t.anomaly_id} className="flex flex-wrap items-center gap-2 border-b border-outline-variant pb-2 text-body-s">
      <code className="text-body-s text-on-surface-variant">{t.at ? t.at.slice(11, 19) : 'no time'}</code>
      <b>{t.service ?? 'incident-wide'}</b>
      <span>{t.summary}</span>
      {t.anomaly_id === g.earliest_signal_anomaly_id && <span className="rounded-xs bg-primary-container px-1 py-0 text-body-s text-primary">earliest observed signal</span>}
      {g.preceding_change_anomaly_ids.includes(t.anomaly_id) && <span className="rounded-xs bg-surface-container-high px-1 py-0 text-body-s text-info">change before the first signal</span>}
      {byId[t.anomaly_id]?.basis === 'baseline' && <span className="muted text-body-s">baseline</span>}
      <ChipList ids={t.evidence_ids.slice(0, 5)} />
    </li>)}</ol>
  </section>)}</div>
}
