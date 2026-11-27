'use client'

import type { Anomaly, CorrelationGroup } from '@/lib/api'
import { ChipList } from '../EvidenceChip'

const BASIS: Record<string, string> = { time_proximity: 'close in time', shared_trace_id: 'shared trace id', shared_request_id: 'shared request id' }

export function CorrelationPanel({ groups, anomalies }: { groups: CorrelationGroup[]; anomalies: Anomaly[] }) {
  const byId = Object.fromEntries(anomalies.map(a => [a.id, a]))
  if (!groups.length) return <p className="empty">No correlation across services. Correlation needs anomalies in at least two services that are close in time or share a trace or request id.</p>
  return <div className="flex flex-col gap-4 px-5 py-4">{groups.map(g => <section key={g.id} className="rounded-xl border border-[#2d4a52] bg-[#12252b] p-4" aria-label="Correlation group">
    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
      <b className="font-display text-sm">{g.services.join(' → ')}</b>
      <span className="muted">({g.services.length} services, {g.anomaly_ids.length} anomalies, linked by {g.basis.map(b => BASIS[b] ?? b).join(', ')})</span>
      {g.window_start && <span className="muted ml-auto">{g.window_start.slice(11, 19)} to {g.window_end?.slice(11, 19)} UTC</span>}
    </div>
    <p className="mb-3 rounded-md border border-[#6b5a33] bg-[#332d1e] px-3 py-2 text-[11.5px] text-[#f0d9a3]" role="note">{g.statement} The arrow shows order of first appearance, not a causal chain.</p>
    <ol className="flex flex-col gap-2">{g.timeline.map(t => <li key={t.anomaly_id} className="flex flex-wrap items-center gap-2 border-b border-[#223142] pb-2 text-[12px]">
      <code className="text-[11px] text-[#9bb0c0]">{t.at ? t.at.slice(11, 19) : 'no time'}</code>
      <b>{t.service ?? 'incident-wide'}</b>
      <span>{t.summary}</span>
      {t.anomaly_id === g.earliest_signal_anomaly_id && <span className="rounded bg-[#1f4235] px-1.5 py-0.5 text-[10px] text-[#8fe0bb]">earliest observed signal</span>}
      {g.preceding_change_anomaly_ids.includes(t.anomaly_id) && <span className="rounded bg-[#273a48] px-1.5 py-0.5 text-[10px] text-[#9accda]">change before the first signal</span>}
      {byId[t.anomaly_id]?.basis === 'baseline' && <span className="muted text-[10px]">baseline</span>}
      <ChipList ids={t.evidence_ids.slice(0, 5)} />
    </li>)}</ol>
  </section>)}</div>
}
