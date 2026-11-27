import { useCallback, useEffect, useState } from 'react'
import { Activity, AlertTriangle, ClipboardCheck, RefreshCw, ShieldAlert } from 'lucide-react'
import { api, type Health, type Incident, type Run } from './api'
import { EvaluationLab } from './EvaluationLab'
import { IncidentExplorer } from './IncidentExplorer'
import { InvestigationStudio } from './InvestigationStudio'
import { hrefFor, useRoute } from './router'

type Reliability = { evaluated: number; verified: number; mean: number | null }

export function App() {
  const route = useRoute()
  const [incidents, setIncidents] = useState<Incident[]>([])
  const [health, setHealth] = useState<Health | null>(null)
  const [connected, setConnected] = useState(false)
  const [error, setError] = useState('')
  const [reliability, setReliability] = useState<Reliability | null>(null)
  const [tick, setTick] = useState(0)

  const loadAll = useCallback(async () => {
    try {
      const [h, list] = await Promise.all([api<Health>('/health'), api<{ items: Incident[] }>('/api/incidents')])
      setHealth(h); setIncidents(list.items); setConnected(true); setError('')
    } catch (e) { setConnected(false); setHealth(null); setError(`Could not connect to the local API: ${e instanceof Error ? e.message : String(e)}`) }
  }, [])
  useEffect(() => { void loadAll() }, [loadAll])

  // "Reliability" is derived only from stored evaluations: the latest evaluation of each run that has a score.
  useEffect(() => {
    if (!incidents.length) { setReliability(null); return }
    let cancelled = false
    Promise.all(incidents.map(i => api<{ items: Run[] }>(`/api/incidents/${encodeURIComponent(i.id)}/investigations`).then(r => r.items)))
      .then(groups => {
        if (cancelled) return
        const latest = groups.flat().map(r => r.latest_evaluation).filter((e): e is NonNullable<Run['latest_evaluation']> => !!e && e.overall_score != null)
        setReliability({ evaluated: latest.length, verified: latest.filter(e => e.verification_status === 'verified').length,
          mean: latest.length ? latest.reduce((a, e) => a + (e.overall_score as number), 0) / latest.length : null })
      }).catch(() => { if (!cancelled) setReliability(null) })
    return () => { cancelled = true }
  }, [incidents, tick])

  const activeId = (route.incidentId && incidents.some(i => i.id === route.incidentId) ? route.incidentId : incidents[0]?.id) ?? ''
  const refreshStats = useCallback(() => setTick(t => t + 1), [])
  const nav = [
    { screen: 'incidents', label: 'Incident Explorer', icon: <Activity size={17} />, href: hrefFor({ screen: 'incidents', incidentId: activeId || undefined }) },
    { screen: 'investigate', label: 'AI Investigation', icon: <ShieldAlert size={17} />, href: activeId ? hrefFor({ screen: 'investigate', incidentId: activeId }) : '#/incidents' },
    { screen: 'evaluation', label: 'Evaluation Lab', icon: <ClipboardCheck size={17} />, href: activeId ? hrefFor({ screen: 'evaluation', incidentId: activeId }) : '#/incidents' },
  ]

  return <div className="shell">
    <aside className="side">
      <div className="brand"><div className="brand-icon"><Activity size={19} /></div><div><b>IncidentIQ</b><small>LOCAL M1 • v0.2</small></div></div>
      <div className="section-label">WORKSPACE</div>
      {nav.map(n => <a key={n.screen} href={n.href} className={'nav' + (route.screen === n.screen ? ' selected' : '')}>{n.icon} {n.label}</a>)}
      <div className="side-bottom"><span className={connected ? 'dot on' : 'dot'} />{connected ? 'Local API connected' : 'API disconnected'}
        <small>{health ? (health.ai_investigator_available ? 'Model configured on the backend.' : health.ai_investigator_reason) : 'Unknown'}</small>
        {health && <small>Evaluator {health.evaluator_version}</small>}</div>
    </aside>
    <main className="main">
      <header><div><span className="eyebrow">INCIDENT COMMAND CENTER</span><h1>Observe the evidence.<br /><em>Test the diagnosis.</em></h1>
        <p>Investigations call the configured model through read-only tools. Evaluations are computed separately from saved runs. Local development only; the API is unauthenticated.</p></div>
        <button className="ghost" onClick={() => { void loadAll(); refreshStats() }}><RefreshCw size={15} /> Refresh</button></header>
      {error && <div className="error" role="alert"><AlertTriangle size={16} />{error}</div>}
      <div className="stats">
        <div className="stat"><span>Incidents</span><strong>{incidents.length}</strong><small>From local SQLite</small></div>
        <div className="stat"><span>Evidence events</span><strong>{incidents.reduce((a, x) => a + x.event_count, 0)}</strong><small>Imported and indexed</small></div>
        <div className="stat"><span>Mean evaluation score</span><strong>{reliability?.mean != null ? reliability.mean.toFixed(1) : '—'}</strong>
          <small>{reliability?.mean != null ? `${reliability.evaluated} scored run(s), ${reliability.verified} verified against controlled labels` : 'No saved evaluations yet'}</small></div>
      </div>
      {route.screen === 'incidents' && <IncidentExplorer incidents={incidents} activeId={activeId} onError={setError} onUploaded={async id => { await loadAll(); window.location.hash = hrefFor({ screen: 'incidents', incidentId: id }) }} />}
      {route.screen === 'investigate' && <InvestigationStudio key={route.incidentId} incidentId={route.incidentId} runId={route.runId} health={health} onChanged={refreshStats} />}
      {route.screen === 'evaluation' && <EvaluationLab key={route.incidentId} incidentId={route.incidentId} runId={route.runId} onChanged={refreshStats} />}
      <footer>Kiroween 2026 • Controlled samples are synthetic, not AWS or production telemetry. Scores come from stored evaluations only.</footer>
    </main>
  </div>
}
