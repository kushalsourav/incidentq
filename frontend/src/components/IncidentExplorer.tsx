'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ArrowRight, FileText, ScanSearch, Search, UploadCloud } from '@/components/ui/icons'
import { API, api, type Evidence, type Incident } from '@/lib/api'
import { hrefFor } from '@/lib/nav'
import { ProvenanceDetails, sourceBadge } from './Provenance'
import { useReadOnly, writeGuard } from './readOnly'

type Props = { incidents: Incident[]; activeId: string; onError: (message: string) => void; onUploaded: (id: string) => Promise<void> }

export function IncidentExplorer({ incidents, activeId, onError, onUploaded }: Props) {
  const readOnly = useReadOnly()
  const [evidence, setEvidence] = useState<Evidence[]>([])
  const [query, setQuery] = useState('')
  const [title, setTitle] = useState('My infrastructure incident')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const active = incidents.find(x => x.id === activeId)

  useEffect(() => {
    if (!activeId) { setEvidence([]); return }
    const controller = new AbortController()
    const params = new URLSearchParams(); if (query) params.set('query', query)
    fetch(`${API}/api/incidents/${encodeURIComponent(activeId)}/evidence?${params}`, { signal: controller.signal })
      .then(r => { if (!r.ok) throw new Error(`Evidence request failed (${r.status})`); return r.json() })
      .then(d => { setEvidence(d.items); onError('') })
      .catch(e => { if (e.name !== 'AbortError') onError(String(e)) })
    return () => controller.abort()
  }, [activeId, query]) // eslint-disable-line react-hooks/exhaustive-deps

  const upload = async (e: React.FormEvent) => {
    e.preventDefault(); if (!file) return
    setBusy(true); onError('')
    const form = new FormData(); form.append('file', file); form.append('title', title)
    try {
      const data = await api<{ id: string }>('/api/incidents/upload', { method: 'POST', body: form })
      await onUploaded(data.id); setFile(null)
      const element = document.getElementById('upload-file') as HTMLInputElement | null
      if (element) element.value = ''
    } catch (err) { onError(err instanceof Error ? err.message : String(err)) } finally { setBusy(false) }
  }

  return <>
    <section className="content">
      <div className="panel incidents"><div className="panel-title"><h2>Incident queue</h2><small>{incidents.length} saved</small></div>
        {incidents.length === 0 && <p className="empty">No incidents yet. Start the backend to load the controlled samples, or upload your own logs.</p>}
        {incidents.map(i => <Link key={i.id} href={hrefFor({ screen: 'incidents', incidentId: i.id })} className={'incident ' + (i.id === activeId ? 'active' : '')}>
          <span className="badgeline"><span className={i.severity === 'high' || i.severity === 'critical' ? 'severity high' : 'severity'}>{i.severity} · {i.status}</span><small>{sourceBadge(i)}</small></span>
          <b>{i.title}</b><span className="incident-foot">{i.event_count} evidence events <ArrowRight size={15} /></span></Link>)}
      </div>
      <div className="panel details"><div className="panel-title"><div><h2>Evidence explorer</h2><small>{active?.title || 'Select an incident'}</small></div>
        {active ? <span className="actions"><Link className="ghost no-underline inline-flex items-center gap-1" href={hrefFor({ screen: 'xray', incidentId: active.id })}><ScanSearch size={14} aria-hidden />X-Ray</Link><Link className="ghost no-underline" href={hrefFor({ screen: 'detection', incidentId: active.id })}>Detection</Link><Link className="primary linkbtn" href={hrefFor({ screen: 'investigate', incidentId: active.id })}>Investigate →</Link></span> : <span className="pill">READ ONLY</span>}</div>
        {active && <><div className="px-4 pt-3"><span className="pill">{sourceBadge(active)}</span><div className="mt-2"><ProvenanceDetails incident={active} /></div></div><div className="search"><Search size={15} /><input aria-label="Search evidence" placeholder="Filter by message or service..." value={query} onChange={e => setQuery(e.target.value)} /></div>
          <div className="events">{evidence.length ? evidence.map(ev => <div key={ev.id} className="event"><div className="event-top"><span className={'level ' + ev.level.toLowerCase()}>{ev.level}</span><b>{ev.service}</b><small>{ev.timestamp || 'No timestamp'}</small></div><div className="event-message">{ev.message}</div><div className="event-meta">{ev.id} · {ev.source_file}:{ev.source_line}</div></div>) : <p className="empty">No evidence matches the filter.</p>}</div></>}
        {!active && <p className="empty">Select an incident to inspect its original evidence.</p>}
      </div>
    </section>
    <section className="panel upload"><div className="panel-title"><div><h2><UploadCloud size={18} /> Import an incident</h2><small>Supports UTF-8 JSONL, JSON, LOG, TXT and CSV • OTLP/JSON traces and metrics • logs and metric records ({'{"metric", "value"}'}) • 2 MiB maximum • detection runs automatically</small></div><span className="pill">LOCAL DEVELOPMENT</span></div>
      <form onSubmit={e => void upload(e)} className="upload-form"><label>Incident title<input {...writeGuard(readOnly)} value={title} onChange={e => setTitle(e.target.value)} maxLength={200} required /></label>
        <label>Evidence file<input id="upload-file" {...writeGuard(readOnly)} type="file" accept=".json,.jsonl,.log,.txt,.csv" onChange={e => setFile(e.target.files?.[0] || null)} required /></label>
        <button {...writeGuard(readOnly, !file || busy)} className="primary" type="submit"><FileText size={15} />{busy ? 'Importing...' : 'Import evidence'}</button></form>
      {readOnly && <p className="hint" role="note">Uploads are disabled in this read-only demo.</p>}
      <p className="hint">Basic redaction only. Uploaded incidents have no ground truth, so their evaluations are always unverified. Do not upload confidential production logs.</p></section>
  </>
}
