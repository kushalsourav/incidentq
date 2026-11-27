import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Activity, AlertTriangle, ArrowRight, Database, FileText, RefreshCw, Search, ShieldAlert, UploadCloud } from 'lucide-react'
import './style.css'

type Incident = { id: string; title: string; source_kind: string; status: string; severity: string; event_count: number; created_at: string }
type Evidence = { id: string; timestamp: string | null; service: string; level: string; message: string; source_file: string; source_line: number }
const API = import.meta.env.VITE_API_URL || 'http://localhost:8000'

function App() {
  const [incidents, setIncidents] = useState<Incident[]>([])
  const [activeId, setActiveId] = useState<string>('')
  const [evidence, setEvidence] = useState<Evidence[]>([])
  const [query, setQuery] = useState('')
  const [title, setTitle] = useState('My infrastructure incident')
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [connected, setConnected] = useState(false)

  const active = incidents.find(x => x.id === activeId)
  const loadIncidents = async () => {
    try {
      const res = await fetch(`${API}/api/incidents`)
      if (!res.ok) throw new Error(`API returned ${res.status}`)
      const data = await res.json() as {items: Incident[]}
      setIncidents(data.items); setConnected(true); setError('')
      setActiveId(old => data.items.some(i => i.id === old) ? old : data.items[0]?.id ?? '')
    } catch(e) { setConnected(false); setError(`Could not connect to the local API: ${String(e)}`) }
  }
  useEffect(() => { void loadIncidents() }, [])
  useEffect(() => {
    if (!activeId) { setEvidence([]); return }
    const controller = new AbortController()
    const params = new URLSearchParams(); if (query) params.set('query', query)
    fetch(`${API}/api/incidents/${encodeURIComponent(activeId)}/evidence?${params}`, { signal: controller.signal })
      .then(r => { if (!r.ok) throw new Error(`Evidence request failed (${r.status})`); return r.json() })
      .then(d => { setEvidence(d.items); setError('') })
      .catch(e => { if (e.name !== 'AbortError') setError(String(e)) })
    return () => controller.abort()
  }, [activeId, query])
  const upload = async (e: React.FormEvent) => {
    e.preventDefault(); if (!file) return
    setBusy(true); setError('')
    const form = new FormData(); form.append('file', file); form.append('title', title)
    try {
      const res = await fetch(`${API}/api/incidents/upload`, {method:'POST', body:form})
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || `Upload failed: ${res.status}`)
      await loadIncidents(); setActiveId(data.id); setFile(null)
      const element = document.getElementById('upload-file') as HTMLInputElement | null
      if (element) element.value = ''
    } catch(e) { setError(String(e)) } finally { setBusy(false) }
  }

  return <div className="shell">
    <aside className="side">
      <div className="brand"><div className="brand-icon"><Activity size={19}/></div><div><b>IncidentIQ</b><small>LOCAL STARTER • v0.1</small></div></div>
      <div className="section-label">WORKSPACE</div>
      <div className="nav selected"><Activity size={17}/> Incident Explorer</div>
      <div className="nav disabled"><ShieldAlert size={17}/> AI Investigation <span>SOON</span></div>
      <div className="nav disabled"><Database size={17}/> Evaluation Lab <span>SOON</span></div>
      <div className="side-bottom"><span className={connected?'dot on':'dot'}/>{connected?'Local API connected':'API disconnected'}<small>Unfinished Kiro integration — no AI scores yet.</small></div>
    </aside>
    <main className="main">
      <header><div><span className="eyebrow">INCIDENT COMMAND CENTER</span><h1>Observe the evidence.<br/><em>Find the truth.</em></h1><p>Upload system logs and inspect actual events. The investigation and evaluation engines will be implemented through the first Kiro spec.</p></div><button className="ghost" onClick={() => void loadIncidents()}><RefreshCw size={15}/> Refresh</button></header>
      {error && <div className="error"><AlertTriangle size={16}/>{error}</div>}
      <div className="stats"><div className="stat"><span>Incidents</span><strong>{incidents.length}</strong><small>From local SQLite</small></div><div className="stat"><span>Evidence events</span><strong>{incidents.reduce((a,x)=>a+x.event_count,0)}</strong><small>Imported and indexed</small></div><div className="stat"><span>Agent reliability</span><strong>—</strong><small>Not implemented, no fake score</small></div></div>
      <section className="content">
        <div className="panel incidents"><div className="panel-title"><h2>Incident queue</h2><small>{incidents.length} saved</small></div>
          {incidents.length === 0 && <p className="empty">No incidents yet. Start the backend to load the controlled sample, or upload your own logs.</p>}
          {incidents.map(i => <button key={i.id} className={'incident ' + (i.id===activeId?'active':'')} onClick={()=>setActiveId(i.id)}><span className="badgeline"><span className={i.severity==='high'?'severity high':'severity'}>{i.severity}</span><small>{i.source_kind==='controlled-synthetic'?'CONTROLLED SAMPLE':'USER UPLOAD'}</small></span><b>{i.title}</b><span className="incident-foot">{i.event_count} evidence events <ArrowRight size={15}/></span></button>)}
        </div>
        <div className="panel details"><div className="panel-title"><div><h2>Evidence explorer</h2><small>{active?.title || 'Select an incident'}</small></div><span className="pill">READ ONLY</span></div>
          {active && <><div className="search"><Search size={15}/><input aria-label="Search evidence" placeholder="Filter by message or service..." value={query} onChange={e=>setQuery(e.target.value)}/></div>
          <div className="events">{evidence.length ? evidence.map(ev => <div key={ev.id} className="event"><div className="event-top"><span className={'level '+ev.level.toLowerCase()}>{ev.level}</span><b>{ev.service}</b><small>{ev.timestamp || 'No timestamp'}</small></div><div className="event-message">{ev.message}</div><div className="event-meta">{ev.id} · {ev.source_file}:{ev.source_line}</div></div>) : <p className="empty">No evidence matches the filter.</p>}</div>
          </>}
          {!active && <p className="empty">Select an incident to inspect its original evidence.</p>}
        </div>
      </section>
      <section className="panel upload"><div className="panel-title"><div><h2><UploadCloud size={18}/> Import an incident</h2><small>Supports UTF-8 JSONL, JSON, LOG and TXT • 2 MiB maximum</small></div><span className="pill">LOCAL DEVELOPMENT</span></div><form onSubmit={e=>void upload(e)} className="upload-form"><label>Incident title<input value={title} onChange={e=>setTitle(e.target.value)} maxLength={200} required/></label><label>Evidence file<input id="upload-file" type="file" accept=".json,.jsonl,.log,.txt" onChange={e=>setFile(e.target.files?.[0]||null)} required/></label><button disabled={!file||busy} className="primary" type="submit"><FileText size={15}/>{busy?'Importing...':'Import evidence'}</button></form><p className="hint">This starter uses basic redaction only. Do not upload confidential production logs until auth, permissions and robust redaction are complete.</p></section>
      <footer>Kiroween 2026 • Initial starter • Sample evidence is controlled synthetic data, not AWS production telemetry.</footer>
    </main>
  </div>
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><App/></React.StrictMode>)
