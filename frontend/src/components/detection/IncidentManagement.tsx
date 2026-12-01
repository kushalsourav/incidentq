'use client'

import { useState } from 'react'
import Link from 'next/link'
import { postJson, SEVERITIES, STATUS_TRANSITIONS, type HistoryEvent, type Incident, type IncidentDetail } from '@/lib/api'
import { hrefFor } from '@/lib/nav'
import { useReadOnly, writeGuard } from '../readOnly'

type Props = { incident: IncidentDetail; others: Incident[]; history: HistoryEvent[]; onChanged: () => Promise<void> | void }

function describe(e: HistoryEvent): string {
  const d = e.data as Record<string, unknown>
  switch (e.kind) {
    case 'created': return `Created (${d.source_kind}, ${d.event_count} records)`
    case 'status_changed': return `Status ${d.from} → ${d.to}${d.reason ? `: ${d.reason}` : ''}`
    case 'reopened': return `Reopened (${d.from} → ${d.to})${d.reason ? `: ${d.reason}` : ''}`
    case 'severity_changed': return `Severity ${d.from} → ${d.to}`
    case 'services_changed': return `Affected services: ${(d.to as string[]).join(', ') || 'none'}`
    case 'note': return `Note: ${d.text}`
    case 'detection_run': return `Detection run: ${d.anomalies} anomalies, ${d.correlations} correlation group(s)`
    case 'merged_into': return `Merged into ${d.target}`
    case 'merged_from': return `Merged duplicate ${d.source}`
    default: return e.kind
  }
}

export function IncidentManagement({ incident, others, history, onChanged }: Props) {
  const readOnly = useReadOnly()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const [services, setServices] = useState(incident.affected_services.join(', '))
  const [mergeSource, setMergeSource] = useState('')
  const merged = incident.status === 'merged'
  const next = STATUS_TRANSITIONS[incident.status] ?? []
  const base = `/api/incidents/${encodeURIComponent(incident.id)}`

  const act = async (path: string, body: unknown, after?: () => void) => {
    setBusy(true); setError('')
    try { await postJson(path, body); after?.(); await onChanged() } catch (e) { setError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  const mergeCandidates = others.filter(o => o.id !== incident.id && o.status !== 'merged')

  return <div className="grid gap-4 px-5 py-4 md:grid-cols-2">
    <div className="flex flex-col gap-3 text-xs">
      {error && <div className="error" role="alert">{error}</div>}
      {merged && <p className="warn-box">This incident was merged into <Link href={hrefFor({ screen: 'detection', incidentId: incident.merged_into! })}>{incident.merged_into}</Link>. It is read-only; its evidence is analyzed with the target.</p>}
      <div><span className="muted">Status</span> <b className="ml-1 uppercase tracking-wide">{incident.status}</b>
        {!merged && <div className="mt-2 flex flex-wrap items-center gap-2">
          <input aria-label="Reason for status change" placeholder="Reason (optional)" maxLength={500} {...writeGuard(readOnly)} value={reason} onChange={e => setReason(e.target.value)}
            className="min-w-40 flex-1 rounded-lg border border-hairline bg-surface-2 p-2 text-fg" />
          {next.length === 0 && <small className="muted">No transitions available.</small>}
          {next.map(s => <button type="button" key={s} {...writeGuard(readOnly, busy)} className="ghost" onClick={() => void act(`${base}/status`, { status: s, reason: reason || undefined }, () => setReason(''))}>
            {incident.status === 'resolved' ? 'Reopen as investigating' : `Mark ${s}`}</button>)}
        </div>}
        <small className="muted mt-1 block">Diagnosed is set by a person after reviewing an investigation. It does not mean resolved.</small>
      </div>
      <label className="flex items-center gap-2"><span className="muted w-24">Severity</span>{readOnly && <b className="uppercase tracking-wide">{incident.severity}</b>}
        <select aria-label="Severity" {...writeGuard(readOnly, busy || merged)} value={incident.severity} onChange={e => void act(`${base}/severity`, { severity: e.target.value })}
          className="rounded border border-hairline bg-surface-2 px-2 py-1.5 text-fg">{SEVERITIES.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
      <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); void act(`${base}/services`, { services: services.split(',').map(s => s.trim()).filter(Boolean) }) }}>
        <span className="muted w-24">Affected services</span>{readOnly && <b>{services || 'none recorded'}</b>}
        <input aria-label="Affected services" {...writeGuard(readOnly, merged)} value={services} onChange={e => setServices(e.target.value)} placeholder="comma separated"
          className="flex-1 rounded-lg border border-hairline bg-surface-2 p-2 text-fg" />
        <button className="ghost" type="submit" {...writeGuard(readOnly, busy || merged)}>Save</button>
      </form>
      {!readOnly && <form className="flex flex-col gap-2" onSubmit={e => { e.preventDefault(); void act(`${base}/notes`, { text: note }, () => setNote('')) }}>
        <textarea aria-label="Note" {...writeGuard(readOnly)} value={note} onChange={e => setNote(e.target.value)} maxLength={2000} rows={2} placeholder="Add an observation or external reference"
          className="rounded-lg border border-hairline bg-surface-2 p-2 text-fg" />
        <button className="ghost self-start" type="submit" {...writeGuard(readOnly, busy || !note.trim())}>Add note</button>
      </form>}
      {!merged && !readOnly && <form className="flex items-center gap-2" onSubmit={e => { e.preventDefault(); if (mergeSource) void act(`${base}/merge`, { source_incident_id: mergeSource }, () => setMergeSource('')) }}>
        <span className="muted w-24">Merge duplicate</span>
        <select aria-label="Duplicate incident to merge" {...writeGuard(readOnly)} value={mergeSource} onChange={e => setMergeSource(e.target.value)} className="flex-1 rounded border border-hairline bg-surface-2 px-2 py-1.5 text-fg">
          <option value="">Choose an incident…</option>{mergeCandidates.map(o => <option key={o.id} value={o.id}>{o.title} ({o.id})</option>)}
        </select>
        <button className="ghost" type="submit" {...writeGuard(readOnly, busy || !mergeSource)}>Merge into this</button>
      </form>}
    </div>
    <div>
      <h4 className="mb-2 font-sans font-semibold text-xs uppercase tracking-widest text-fg-2">History</h4>
      {history.length === 0 ? <p className="empty">No history yet.</p> : <ol className="max-h-72 overflow-y-auto text-[12px]" aria-label="Incident history">{history.map(e =>
        <li key={e.id} className="border-b border-hairline py-1.5"><span className="muted mr-2 text-xs">{new Date(e.at).toLocaleString()} · {e.actor}</span>{describe(e)}</li>)}</ol>}
      <small className="muted mt-2 block">Actor is “local-user” until authentication exists.</small>
    </div>
  </div>
}
