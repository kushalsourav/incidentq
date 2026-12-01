'use client'

import { useMemo, useState } from 'react'
import type { Anomaly, TimeSeries } from '@/lib/api'
import { EvidenceChip } from '../EvidenceChip'
import { palette } from '@/lib/theme'
import { Select } from '@/components/ui'

const W = 760, H = 180, PAD = { l: 36, r: 12, t: 12, b: 24 }
const x = (t: number, t0: number, t1: number) => PAD.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - PAD.l - PAD.r)
const y = (v: number, max: number) => H - PAD.b - (v / Math.max(1, max)) * (H - PAD.t - PAD.b)
const time = (iso: string) => new Date(iso).toISOString().slice(11, 19)

/** Event-rate bars and metric lines drawn only from the time-series API. Anomaly windows are highlighted and selectable. */
export function TimeSeriesChart({ series, anomalies }: { series: TimeSeries; anomalies: Anomaly[] }) {
  const [selected, setSelected] = useState<string | null>(null)
  const [metricKey, setMetricKey] = useState<string>(() => series.metrics[0] ? `${series.metrics[0].service}/${series.metrics[0].metric}` : '')
  const timedAnomalies = anomalies.filter(a => a.window_start)
  const bounds = useMemo(() => {
    const stamps = [...series.buckets.map(b => Date.parse(b.start)), ...series.metrics.flatMap(m => m.points.map(p => Date.parse(p.at)))]
    if (series.end) stamps.push(Date.parse(series.end))
    return stamps.length ? [Math.min(...stamps), Math.max(...stamps)] as const : null
  }, [series])

  if (!bounds) {
    return <p className="empty" role="status">No timestamped evidence to chart.{series.untimed_log_events + series.untimed_metric_points > 0 ? ` ${series.untimed_log_events + series.untimed_metric_points} record(s) have no timestamp and are not placed on a time axis.` : ''}</p>
  }
  const [t0, t1] = bounds
  const maxCount = Math.max(1, ...series.buckets.map(b => b.total))
  const barW = series.buckets.length ? Math.max(1, (W - PAD.l - PAD.r) / series.buckets.length - 2) : 0
  const metric = series.metrics.find(m => `${m.service}/${m.metric}` === metricKey)
  const mMax = metric ? Math.max(...metric.points.map(p => p.value), 1) : 1
  const chosen = timedAnomalies.find(a => a.id === selected)

  return <div className="px-4 pb-4">
    <div className="mb-2 flex flex-wrap items-center gap-4 text-body-s text-on-surface-variant">
      <span><span className="mr-1 inline-block size-2.5 rounded-xs bg-surface-container-high" />events per {series.bucket_seconds}s</span>
      <span><span className="mr-1 inline-block size-2.5 rounded-xs bg-error" />errors</span>
      <span><span className="mr-1 inline-block size-2.5 rounded-xs bg-warning/40" />anomaly window (click)</span>
      {series.metrics.length > 0 && <label className="ml-auto flex items-center gap-2">Metric
        <Select aria-label="Metric series" className="w-auto min-w-32" value={metricKey} onChange={e => setMetricKey(e.target.value)}>
          {series.metrics.map(m => <option key={`${m.service}/${m.metric}`} value={`${m.service}/${m.metric}`}>{m.service} / {m.metric}</option>)}
        </Select></label>}
    </div>
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Evidence over time from ${time(new Date(t0).toISOString())} to ${time(new Date(t1).toISOString())} UTC`}>
      <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke={palette.hairline} />
      <text x={4} y={PAD.t + 8} className="fill-on-surface-variant text-label-s">{maxCount}</text>
      <text x={PAD.l} y={H - 6} className="fill-on-surface-variant text-label-s">{time(new Date(t0).toISOString())}</text>
      <text x={W - PAD.r} y={H - 6} className="fill-on-surface-variant text-label-s" textAnchor="end">{time(new Date(t1).toISOString())} UTC</text>
      {timedAnomalies.map(a => {
        const s = x(Date.parse(a.window_start!), t0, t1), e = x(Date.parse(a.window_end ?? a.window_start!), t0, t1)
        return <rect key={a.id} data-testid="anomaly-window" x={s - 2} y={PAD.t} width={Math.max(4, e - s + 4)} height={Math.max(0, H - PAD.t - PAD.b)}
          fill={palette.dangerContainer} fillOpacity={a.id === selected ? 0.8 : 0.4} className="cursor-pointer"
          tabIndex={0} role="button" aria-label={`Anomaly: ${a.summary}`} onClick={() => setSelected(a.id === selected ? null : a.id)}
          onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setSelected(a.id === selected ? null : a.id) } }} />
      })}
      {series.buckets.map(b => {
        const bx = x(Date.parse(b.start), t0, t1)
        return <g key={b.start}>
          <rect x={bx} y={y(b.total, maxCount)} width={Math.max(0, barW)} height={Math.max(0, H - PAD.b - y(b.total, maxCount))} fill={palette.outline}><title>{`${b.start}: ${b.total} events, ${b.errors} errors`}</title></rect>
          {b.errors > 0 && <rect x={bx} y={y(b.errors, maxCount)} width={Math.max(0, barW)} height={Math.max(0, H - PAD.b - y(b.errors, maxCount))} fill={palette.danger} />}
        </g>
      })}
      {metric && <polyline fill="none" stroke={palette.proof} strokeWidth="2" points={metric.points.map(p => `${x(Date.parse(p.at), t0, t1)},${y(p.value, mMax)}`).join(' ')} />}
      {metric?.points.map(p => <circle key={p.evidence_id} cx={x(Date.parse(p.at), t0, t1)} cy={y(p.value, mMax)} r="3" fill={palette.proof}><title>{`${metric.metric}=${p.value}${metric.unit} at ${p.at}`}</title></circle>)}
    </svg>
    {metric && <p className="text-body-s text-on-surface-variant">Line: {metric.service} / {metric.metric}, scaled to its own maximum ({mMax}{metric.unit}).</p>}
    {(series.untimed_log_events + series.untimed_metric_points) > 0 && <p className="text-body-s text-warning">{series.untimed_log_events + series.untimed_metric_points} record(s) without timestamps are not shown on this chart.</p>}
    {chosen && <div className="mt-2 rounded-sm border border-warning bg-warning-container p-3 text-body-s" role="region" aria-label="Selected anomaly">
      <b>{chosen.summary}</b><div className="mt-1 text-warning">{chosen.window_start} to {chosen.window_end} UTC</div>
      <span className="chips mt-2">{chosen.evidence_ids.map(id => <EvidenceChip key={id} id={id} />)}</span>
    </div>}
  </div>
}
