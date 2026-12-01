'use client'

import { useMemo, useState } from 'react'
import type { Anomaly, TimeSeries } from '@/lib/api'
import { EvidenceChip } from '../EvidenceChip'
import { motion, useReducedMotion } from '@/components/motion'
import { dur, ease, palette } from '@/lib/theme'
import { Select } from '@/components/ui'

const W = 760, H = 200, PAD = { l: 40, r: 12, t: 14, b: 28 }
const fin = (n: number, fallback = 0) => (Number.isFinite(n) ? n : fallback)
const nz = (n: number) => Math.max(0, fin(n))
const plotW = W - PAD.l - PAD.r, plotH = H - PAD.t - PAD.b
const x = (t: number, t0: number, t1: number) => PAD.l + fin((t - t0) / Math.max(1, t1 - t0)) * plotW
const y = (v: number, max: number) => PAD.t + plotH - fin(v / Math.max(1, max)) * plotH
const time = (iso: string) => new Date(iso).toISOString().slice(11, 19)
/** Integer y-axis ticks: at most 4 steps, always whole numbers. */
const intTicks = (max: number) => { const top = Math.max(1, Math.ceil(max)); const step = Math.max(1, Math.ceil(top / 4)); const out: number[] = []; for (let v = 0; v <= top; v += step) out.push(v); if (out[out.length - 1] !== top && top - out[out.length - 1] >= step / 2) out.push(top); return out }
export function TimeSeriesChart({ series, anomalies }: { series: TimeSeries; anomalies: Anomaly[] }) {
  const reduce = useReducedMotion()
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
    const metric = series.metrics.find(m => `${m.service}/${m.metric}` === metricKey)
  const mMax = metric ? Math.max(...metric.points.map(p => p.value), 1) : 1
  const chosen = timedAnomalies.find(a => a.id === selected)

  return <div className="px-4 pb-4">
    <div className="mb-2 flex flex-wrap items-center gap-4 text-body-s text-on-surface-variant">
      <span><span className="mr-1 inline-block size-2.5 rounded-xs bg-outline" />other events per {series.bucket_seconds}s</span>
      <span><span className="mr-1 inline-block size-2.5 rounded-xs bg-warning" />warnings</span>
      <span><span className="mr-1 inline-block size-2.5 rounded-xs bg-error" />errors</span>
      <span><span className="mr-1 inline-block size-2.5 rounded-xs bg-error-container" />anomaly window (click)</span>
      {series.metrics.length > 0 && <label className="ml-auto flex items-center gap-2">Metric
        <Select aria-label="Metric series" className="w-auto min-w-32" value={metricKey} onChange={e => setMetricKey(e.target.value)}>
          {series.metrics.map(m => <option key={`${m.service}/${m.metric}`} value={`${m.service}/${m.metric}`}>{m.service} / {m.metric}</option>)}
        </Select></label>}
    </div>
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Evidence over time from ${time(new Date(t0).toISOString())} to ${time(new Date(t1).toISOString())} UTC`}>
      {intTicks(maxCount).map(v => <g key={v}><line x1={PAD.l} x2={W - PAD.r} y1={y(v, maxCount)} y2={y(v, maxCount)} stroke={palette.hairline} strokeDasharray={v === 0 ? undefined : '3 4'} />
        <text x={PAD.l - 8} y={y(v, maxCount) + 4} textAnchor="end" className="fill-on-surface-variant text-label-s">{v}</text></g>)}
      {[0, 0.25, 0.5, 0.75, 1].map((f, i) => { const t = t0 + f * (t1 - t0); return <text key={f} x={x(t, t0, t1)} y={H - 8} textAnchor={i === 0 ? 'start' : i === 4 ? 'end' : 'middle'} className="fill-on-surface-variant text-label-s">{time(new Date(t).toISOString())}{i === 4 ? ' UTC' : ''}</text> })}
      {timedAnomalies.map(a => {
        const s = x(Date.parse(a.window_start!), t0, t1), e = x(Date.parse(a.window_end ?? a.window_start!), t0, t1)
        return <rect key={a.id} data-testid="anomaly-window" x={fin(s) - 2} y={PAD.t} width={Math.max(4, nz(e - s) + 4)} height={plotH}
          fill={palette.dangerContainer} fillOpacity={a.id === selected ? 0.8 : 0.4} className="cursor-pointer"
          tabIndex={0} role="button" aria-label={`Anomaly: ${a.summary}`} onClick={() => setSelected(a.id === selected ? null : a.id)}
          onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setSelected(a.id === selected ? null : a.id) } }} />
      })}
      {series.buckets.map((b, bi) => {
        const bx = x(Date.parse(b.start), t0, t1)
        const bw = Math.max(1, nz((series.bucket_seconds * 1000 / Math.max(1, t1 - t0)) * plotW - 2))
        const other = nz(b.total - b.errors - b.warnings)
        const parts = [{ v: other, fill: palette.outline, name: 'other' }, { v: nz(b.warnings), fill: palette.judge, name: 'warnings' }, { v: nz(b.errors), fill: palette.danger, name: 'errors' }]
        let base = H - PAD.b
        return <g key={b.start}><title>{`${b.start}: ${b.total} events, ${b.errors} errors, ${b.warnings} warnings`}</title>
          {parts.filter(p => p.v > 0).map(p => { const h = nz((p.v / Math.max(1, maxCount)) * plotH); base -= h
            return <motion.rect key={p.name} x={fin(bx)} width={bw} fill={p.fill} initial={reduce ? false : { y: H - PAD.b, height: 0 }} animate={{ y: base, height: h }} transition={{ duration: dur.long2, delay: Math.min(0.6, bi * 0.02), ease: ease.emphasized }} /> })}
        </g>
      })}
      {metric && <polyline fill="none" stroke={palette.proof} strokeWidth="2" points={metric.points.map(p => `${x(Date.parse(p.at), t0, t1)},${y(p.value, mMax)}`).join(' ')} />}
      {metric?.points.map(p => <circle key={p.evidence_id} cx={x(Date.parse(p.at), t0, t1)} cy={y(p.value, mMax)} r="3" fill={palette.proof}><title>{`${metric.metric}=${p.value}${metric.unit} at ${p.at}`}</title></circle>)}
    </svg>
    {metric && <p className="text-body-s text-on-surface-variant">Line: {metric.service} / {metric.metric}, scaled to its own maximum ({mMax}{metric.unit}).</p>}
    {(series.untimed_log_events + series.untimed_metric_points) > 0 && <p className="text-body-s text-warning">{series.untimed_log_events + series.untimed_metric_points} record(s) without timestamps are not shown on this chart.</p>}
    {chosen && <div className="mt-2 rounded-md bg-error-container p-3 text-body-s text-on-error-container" role="region" aria-label="Selected anomaly">
      <b>{chosen.summary}</b><div className="mt-1">{chosen.window_start} to {chosen.window_end} UTC</div>
      <span className="chips mt-2">{chosen.evidence_ids.map(id => <EvidenceChip key={id} id={id} />)}</span>
    </div>}
  </div>
}
