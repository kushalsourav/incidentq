'use client'

import type { Anomaly, CorrelationGroup } from '@/lib/api'
import { ChipList } from '../EvidenceChip'

const BASIS: Record<string, string> = { time_proximity: 'close in time', shared_trace_id: 'shared trace id', shared_request_id: 'shared request id' }

export function CorrelationPanel({ groups, anomalies }: { groups: CorrelationGroup[]; anomalies: Anomaly[] }) {
  const byId = Object.fromEntries(anomalies.map(a => [a.id, a]))
  if (!groups.length) return <p className="empty">No correlation across services. Correlation needs anomalies in at least two services that are close in time or share a trace or request id.</p>
  return <div className="flex flex-col gap-4 px-5 py-4">{groups.map(g => <section key={g.id} className="rounded-xl border border-hairline bg-surface-2 p-4" aria-label="Correlation group">
    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
      <b className="font-sans font-semibold text-sm">{g.services.join(' → ')}</b>
      <span className="muted">({g.services.length} services, {g.anomaly_ids.length} anomalies, linked by {g.basis.map(b => BASIS[b] ?? b).join(', ')})</span>
      {g.window_start && <span className="muted ml-auto">{g.window_start.slice(11, 19)} to {g.window_end?.slice(11, 19)} UTC</span>}
    </div>
    <p className="mb-3 rounded-md border border-judge bg-judge-soft px-3 py-2 text-xs text-judge" role="note">{g.statement} The arrow shows order of first appearance, not a causal chain.</p>
    <ol className="flex flex-col gap-2">{g.timeline.map(t => <li key={t.anomaly_id} className="flex flex-wrap items-center gap-2 border-b border-hairline pb-2 text-[12px]">
      <code className="text-xs text-fg-2">{t.at ? t.at.slice(11, 19) : 'no time'}</code>
      <b>{t.service ?? 'incident-wide'}</b>
      <span>{t.summary}</span>
      {t.anomaly_id === g.earliest_signal_anomaly_id && <span className="rounded bg-proof-soft px-1.5 py-0.5 text-xs text-proof">earliest observed signal</span>}
      {g.preceding_change_anomaly_ids.includes(t.anomaly_id) && <span className="rounded bg-surface-3 px-1.5 py-0.5 text-xs text-info">change before the first signal</span>}
      {byId[t.anomaly_id]?.basis === 'baseline' && <span className="muted text-xs">baseline</span>}
      <ChipList ids={t.evidence_ids.slice(0, 5)} />
    </li>)}</ol>
  </section>)}</div>
}
