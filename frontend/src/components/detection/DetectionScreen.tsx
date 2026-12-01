'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Radar } from '@/components/ui/icons'
import { api, type DetectionRun, type DetectionRunSummary, type HistoryEvent, type IncidentDetail, type TimeSeries } from '@/lib/api'
import { hrefFor } from '@/lib/nav'
import { useApp } from '../AppProvider'
import { useReadOnly, writeGuard } from '../readOnly'
import { sourceBadge } from '../Provenance'
import { IdChip } from '@/components/ui'
import { CorrelationPanel } from './CorrelationPanel'
import { DetectionPanel } from './DetectionPanel'
import { IncidentManagement } from './IncidentManagement'
import { TimeSeriesChart } from './TimeSeriesChart'
import { Select } from '@/components/ui'

const BUCKETS = [10, 60, 300, 3600]

export function DetectionScreen({ incidentId }: { incidentId: string }) {
  const { incidents, reload } = useApp()
  const readOnly = useReadOnly()
  const [incident, setIncident] = useState<IncidentDetail | null>(null)
  const [runs, setRuns] = useState<DetectionRunSummary[]>([])
  const [run, setRun] = useState<DetectionRun | null>(null)
  const [series, setSeries] = useState<TimeSeries | null>(null)
  const [seriesError, setSeriesError] = useState('')
  const [history, setHistory] = useState<HistoryEvent[]>([])
  const [bucket, setBucket] = useState(60)
  const [includeMerged, setIncludeMerged] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const enc = encodeURIComponent(incidentId)
  const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

  const load = useCallback(async () => {
    try {
      const [inc, list, hist] = await Promise.all([
        api<IncidentDetail>(`/api/incidents/${enc}`), api<{ items: DetectionRunSummary[] }>(`/api/incidents/${enc}/detections`), api<{ items: HistoryEvent[] }>(`/api/incidents/${enc}/history`),
      ])
      setIncident(inc); setRuns(list.items); setHistory(hist.items); setError('')
      setRun(list.items[0] ? await api<DetectionRun>(`/api/detections/${encodeURIComponent(list.items[0].id)}`) : null)
    } catch (e) { setError(msg(e)) } finally { setLoaded(true) }
  }, [enc])
  useEffect(() => { void load() }, [load])
  useEffect(() => {
    api<TimeSeries>(`/api/incidents/${enc}/timeseries?bucket_seconds=${bucket}&include_merged=${includeMerged}`).then(s => { setSeries(s); setSeriesError('') }).catch(e => { setSeries(null); setSeriesError(msg(e)) })
  }, [enc, bucket, includeMerged, runs.length])

  const detect = async () => {
    setBusy(true); setError('')
    try { const created = await api<DetectionRun>(`/api/incidents/${enc}/detections`, { method: 'POST' }); setRun(created); await load(); await reload() } catch (e) { setError(msg(e)) } finally { setBusy(false) }
  }
  const selectRun = async (id: string) => { try { setRun(await api<DetectionRun>(`/api/detections/${encodeURIComponent(id)}`)) } catch (e) { setError(msg(e)) } }

  if (!loaded) return <p className="empty" role="status">Loading incident…</p>
  if (!incident) return <div className="error" role="alert">{error || 'Incident not found'}</div>
  const merged = incident.status === 'merged'

  return <section className="studio">
    <div className="panel">
      <div className="panel-title"><div><h2>Incident: {incident.title}</h2>
        <small><IdChip label="inspect" id={incident.id} /> · {sourceBadge(incident).toLowerCase()} · severity {incident.severity}{incident.affected_services.length ? ` · ${incident.affected_services.join(', ')}` : ''}</small></div>
        <div className="actions">
          {!merged && <Link className="ghost no-underline" href={hrefFor({ screen: 'investigate', incidentId: incident.id })}>Investigate</Link>}
          <Link className="ghost no-underline" href={hrefFor({ screen: 'graph', incidentId: incident.id })}>Graph</Link>
          <Link className="ghost no-underline" href={hrefFor({ screen: 'incidents', incidentId: incident.id })}>Evidence</Link>
        </div></div>
      <IncidentManagement incident={incident} others={incidents} history={history} onChanged={async () => { await load(); await reload() }} />
    </div>
    {error && <div className="error" role="alert">{error}</div>}
    <div className="panel">
      <div className="panel-title"><div><h2>Time series</h2><small>Counts and metric values from stored evidence only.</small></div>
        <div className="actions items-center text-body-s">
          <label className="flex items-center gap-1">Bucket<Select aria-label="Bucket size" value={String(bucket)} onChange={e => setBucket(Number(e.target.value))} className="w-auto min-w-32">
            {BUCKETS.map(b => <option key={b} value={String(b)}>{b < 60 ? `${b}s` : b < 3600 ? `${b / 60}m` : '1h'}</option>)}</Select></label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={includeMerged} onChange={e => setIncludeMerged(e.target.checked)} /> include merged</label>
        </div></div>
      {seriesError && <div className="error mx-4 mt-3" role="alert">{seriesError}</div>}
      {series ? <TimeSeriesChart key={`${bucket}-${includeMerged}`} series={series} anomalies={run?.result.anomalies ?? []} /> : !seriesError && <p className="empty">Loading series…</p>}
    </div>
    <div className="panel">
      <div className="panel-title"><div><h2>Detection</h2><small>Deterministic rules with versioned thresholds. No model is called.</small></div>
        <button type="button" className="primary" {...writeGuard(readOnly, busy || merged)} onClick={() => void detect()}><Radar size={14} />{busy ? 'Detecting…' : 'Run detection'}</button></div>
      {runs.length > 1 && <div className="history" aria-label="Detection runs">{runs.map((r, i) => <button type="button" key={r.id} className={'hist' + (r.id === run?.id ? ' active' : '')} onClick={() => void selectRun(r.id)}>
        {i === 0 ? 'Latest' : new Date(r.created_at).toLocaleTimeString()} · {r.anomaly_count}</button>)}</div>}
      {run ? <DetectionPanel run={run} /> : <p className="empty">No detection run yet.{merged || readOnly ? '' : ' Run detection to analyze this incident.'}</p>}
    </div>
    {run && <div className="panel">
      <div className="panel-title"><div><h2>Correlation</h2><small>Anomalies grouped across services by time proximity or shared identifiers.</small></div></div>
      <CorrelationPanel groups={run.result.correlations} anomalies={run.result.anomalies} />
    </div>}
  </section>
}
