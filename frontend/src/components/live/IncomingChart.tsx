'use client'
import { useEffect, useState } from 'react'
import { PulseChart, type Pt } from '@/components/ui/Chart'
import { Chip } from '@/components/ui'
import { Icon } from '@/components/ui/icons'
import { api, type Incident, type TimeSeries } from '@/lib/api'
import { cachedGet, datasetInfo, fmtGap, prettyComponent, type DatasetInfo } from '@/lib/cases'

const isLatency = (m: string) => /^latency/i.test(m)
/** The incoming metric, filling in as points arrive. The anomaly band appears when a detector rule fires. */
export function IncomingChart({ incidentId, streaming, band, pausedAt, focus, note }: { note?: string | null; incidentId: string | null; streaming: boolean; band: { from: number; to: number } | null; pausedAt: number | null; focus?: { service: string; metric: string } | null }) {
  const [series, setSeries] = useState<{ label: string; points: Pt[] } | null>(null)
  const [logsOnly, setLogsOnly] = useState(false)
  const [info, setInfo] = useState<DatasetInfo | null>(null)
  useEffect(() => {  // where this incident's data comes from, read from its own record
    setInfo(null)
    if (!incidentId) return
    let cancelled = false
    cachedGet<Incident>(`/api/incidents/${encodeURIComponent(incidentId)}`).then(i => { if (!cancelled) setInfo(datasetInfo(i)) }).catch(() => undefined)
    return () => { cancelled = true }
  }, [incidentId])
  useEffect(() => {
    setSeries(null)
    if (!incidentId) return
    let cancelled = false
    const pull = () => api<TimeSeries>(`/api/incidents/${encodeURIComponent(incidentId)}/timeseries`).then(ts => {
      if (cancelled) return
      // No hint about the cause: the series the detector named, else the latency series that has moved the most against its own first reading.
      const change = (m: TimeSeries['metrics'][number]) => { const v = m.points.map(p => p.value); const b = v[0] || 1e-9; return v.length > 1 ? Math.max(...v.map(x => Math.max(x / b, b / Math.max(x, 1e-9)))) : 1 }
      const pick = (focus && ts.metrics.find(m => m.service === focus.service && m.metric === focus.metric))
        ?? [...ts.metrics].filter(m => /^latency/i.test(m.metric)).sort((a, b) => change(b) - change(a) || a.service.localeCompare(b.service))[0] ?? ts.metrics[0]
      if (!pick) { setLogsOnly(true); return }
      setLogsOnly(false)
      setSeries({ label: `${prettyComponent(pick.service.replace(/_AWS::.*$/, ''))} ${pick.metric.replace('.', ' ')}${isLatency(pick.metric) ? ' (ms)' : ''}`, points: pick.points.map(p => ({ t: Date.parse(p.at), v: isLatency(pick.metric) ? p.value * 1000 : p.value })).filter(p => Number.isFinite(p.t)).sort((a, b) => a.t - b.t) })
    }).catch(() => undefined)
    pull()
    if (!streaming) return () => { cancelled = true }
    const t = window.setInterval(pull, 1000)
    return () => { cancelled = true; window.clearInterval(t) }
  }, [incidentId, streaming, focus?.service, focus?.metric])
  if (!incidentId) return <div className="grid h-[220px] place-items-center rounded-md border border-dashed border-outline-variant text-body-m text-on-surface-variant">Start a replay and the metric fills in here.</div>
  if (logsOnly && !streaming) return <div className="grid h-[96px] place-items-center rounded-md border border-dashed border-outline-variant px-4 text-center text-body-m text-on-surface-variant">This incident is made of log records, not metrics, so there is no chart here. The investigator reads the log lines.</div>
  if (!series || series.points.length < 2) return <div className="grid h-[220px] place-items-center rounded-md border border-dashed border-outline-variant text-body-m text-on-surface-variant"><span className="inline-flex items-center gap-2"><Icon name="progress_activity" className="animate-spin motion-reduce:animate-none" />Waiting for the first points</span></div>
  const gaps = series.points.slice(1).map((p, i) => p.t - series.points[i].t).sort((a, b) => a - b)
  const gap = gaps.length && gaps[Math.floor(gaps.length / 2)] > 0 ? fmtGap(gaps[Math.floor(gaps.length / 2)]) : null
  const lastAt = series.points[series.points.length - 1].t
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center gap-2">{info && <Chip icon={<Icon name="sensors" size={16} />}>{info.chip}</Chip>}<span className="text-label-m text-on-surface-variant">Streamed from a saved file, not a live system.</span></div>
    <PulseChart main={series.points} band={band} height={230} mainLabel={series.label} dots pin={pausedAt ? { t: Math.min(Math.max(pausedAt, series.points[0].t), lastAt), label: 'The investigation starts here' } : null} />
    {gap ? <p className="m-0 text-label-m text-on-surface-variant">Each dot is one reading, {gap} apart.{pausedAt ? ' The investigator sees only what had arrived by then.' : ''}</p> : null}
    {note && <p className="m-0 text-label-m text-on-surface-variant">{note}</p>}
  </div>
}
