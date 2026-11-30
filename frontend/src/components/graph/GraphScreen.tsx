'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, type EvidenceGraph, type Epistemic, type Run, type Timeline, type TimelineItem } from '@/lib/api'
import { hrefFor } from '@/lib/nav'
import { ChipList } from '../EvidenceChip'
import { EDGE_STYLE, GraphCanvas } from './GraphCanvas'
import { claimSubgraph } from './layout'
import { NodePanel } from './NodePanel'

const LEGEND_LABEL: Record<Epistemic, string> = { observed: 'Observed', correlated: 'Correlated', inferred: 'AI-inferred', verified: 'Verified' }

export function GraphLegend({ legend }: { legend: EvidenceGraph['legend'] }) {
  return <ul className="flex flex-wrap gap-x-5 gap-y-1 px-5 py-3 text-[11px] text-[#9daebe]" aria-label="Legend">
    {(Object.keys(EDGE_STYLE) as Epistemic[]).map(k => <li key={k} className="flex items-center gap-2" title={legend[k]}>
      <svg width="34" height="8" aria-hidden><line x1="0" y1="4" x2="34" y2="4" stroke={EDGE_STYLE[k].stroke} strokeWidth={EDGE_STYLE[k].width + 0.6} strokeDasharray={EDGE_STYLE[k].dash} /></svg>
      <b>{LEGEND_LABEL[k]}</b><span className="hidden md:inline">{legend[k]}</span></li>)}
  </ul>
}

export function HypothesisExplorer({ graph, active, onToggle }: { graph: EvidenceGraph; active: string | null; onToggle: (id: string) => void }) {
  const claims = graph.nodes.filter(n => n.kind === 'diagnosis' || n.kind === 'hypothesis')
  if (!claims.length) return <p className="empty">No investigation claims in this graph. Run an investigation to add AI-inferred hypotheses.</p>
  return <ul className="flex flex-col gap-2 px-5 py-4" aria-label="Hypotheses">{claims.map(c => {
    const sup = graph.edges.filter(e => e.source === c.id && e.relation === 'supports').map(e => e.target.slice(3))
    const con = graph.edges.filter(e => e.source === c.id && e.relation === 'contradicts').map(e => e.target.slice(3))
    return <li key={c.id} className={'rounded-lg border p-3 text-xs ' + (active === c.id ? 'border-[#b59cf0] bg-[#2d2a3a]' : 'border-[#27384b]')}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={'stance ' + (c.kind === 'diagnosis' ? 'supported' : c.stance)}>{c.kind === 'diagnosis' ? 'diagnosis' : c.stance}</span>
        <span className="flex-1">{c.label}</span>
        {c.kind === 'diagnosis' && <span className={c.epistemic === 'verified' ? 'text-[#8fe0bb]' : 'text-[#c5bff0]'}>{c.epistemic === 'verified' ? 'verified against label' : c.assessment === 'contradicted_by_label' ? 'label did not match' : 'unverified'}</span>}
        <button type="button" className="ghost !px-2 !py-1" aria-pressed={active === c.id} onClick={() => onToggle(c.id)}>{active === c.id ? 'Clear highlight' : 'Highlight in graph'}</button>
      </div>
      <div className="mt-2"><span className="muted">Supporting: </span><ChipList ids={sup} /></div>
      {con.length > 0 && <div className="mt-1"><span className="muted">Contradicting: </span><ChipList ids={con} /></div>}
    </li>
  })}</ul>
}

export function TimelineView({ timeline, onSelectEvidence }: { timeline: Timeline; onSelectEvidence: (id: string) => void }) {
  const row = (i: TimelineItem) => <li key={i.ref + (i.at ?? '')} className="flex flex-wrap items-center gap-2 border-b border-[#223142] py-1.5 text-[12px]">
    <code className="w-[70px] text-[11px] text-[#9bb0c0]">{i.at ? i.at.slice(11, 19) : '—'}</code>
    <span className="rounded px-1.5 py-0.5 text-[10px] uppercase" style={{ background: '#1a2431', color: EDGE_STYLE[i.epistemic].stroke }}>{i.type} · {i.epistemic}</span>
    {i.service && <b>{i.service}</b>}
    {i.type === 'evidence' && i.evidence_id
      ? <button type="button" className="text-left text-[#dce9f2] underline decoration-dotted" onClick={() => onSelectEvidence(i.evidence_id!)}>{i.label}</button>
      : <span>{i.label}</span>}
    {i.evidence_ids && <ChipList ids={i.evidence_ids.slice(0, 4)} />}
  </li>
  return <div className="px-5 py-3">
    <p className="mb-2 text-[11px] text-[#f0d9a3]">{timeline.note}</p>
    {timeline.items.length === 0 ? <p className="empty">No timestamped items.</p> : <ol aria-label="Incident timeline">{timeline.items.map(row)}</ol>}
    {timeline.total > timeline.items.length && <p className="muted mt-2">Showing {timeline.items.length} of {timeline.total}.</p>}
    {timeline.untimed.length > 0 && <details className="mt-2"><summary className="cursor-pointer text-[#8ea5b8]">{timeline.untimed_total} item(s) without timestamps</summary><ol>{timeline.untimed.map(row)}</ol></details>}
  </div>
}

export function GraphScreen({ incidentId, evidenceId }: { incidentId: string; evidenceId?: string }) {
  const [graph, setGraph] = useState<EvidenceGraph | null>(null)
  const [timeline, setTimeline] = useState<Timeline | null>(null)
  const [runs, setRuns] = useState<Run[]>([])
  const [runId, setRunId] = useState('')
  const [service, setService] = useState('')
  const [minLevel, setMinLevel] = useState('')
  const [showInferred, setShowInferred] = useState(true)
  const [selected, setSelected] = useState<string | null>(null)
  const [claim, setClaim] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState('')
  const appliedFor = useRef<string | undefined>(undefined)
  const enc = encodeURIComponent(incidentId)

  const load = useCallback(async () => {
    setLoading(true)
    const q = new URLSearchParams()
    if (runId) q.set('run_id', runId)
    if (service) q.set('service', service)
    if (minLevel) q.set('min_level', minLevel)
    try {
      const [g, t, r] = await Promise.all([api<EvidenceGraph>(`/api/incidents/${enc}/graph?${q}`), api<Timeline>(`/api/incidents/${enc}/timeline`), api<{ items: Run[] }>(`/api/incidents/${enc}/investigations`)])
      setGraph(g); setTimeline(t); setRuns(r.items.filter(x => x.answer)); setError('')
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setGraph(null) } finally { setLoading(false) }
  }, [enc, runId, service, minLevel])
  useEffect(() => { void load() }, [load])

  // `?evidence=<id>` (from X-Ray): select that evidence node once, the first time a graph is available for this id.
  useEffect(() => {
    if (!evidenceId) { appliedFor.current = undefined; setNotice(''); return }
    if (!graph || appliedFor.current === evidenceId) return
    appliedFor.current = evidenceId
    if (graph.nodes.some(n => n.id === `ev:${evidenceId}`)) { setSelected(`ev:${evidenceId}`); setNotice('') }
    else setNotice(`Evidence ${evidenceId} is not drawn in this graph. It may be hidden by the filters or beyond the graph's evidence limit (${graph.counts.evidence_shown} of ${graph.counts.evidence_total} rows shown).`)
  }, [evidenceId, graph])

  const visible = useMemo<EvidenceGraph | null>(() => {
    if (!graph) return null
    if (showInferred) return graph
    const drop = new Set(graph.nodes.filter(n => n.kind === 'hypothesis' || n.kind === 'diagnosis').map(n => n.id))
    return { ...graph, nodes: graph.nodes.filter(n => !drop.has(n.id)), edges: graph.edges.filter(e => !drop.has(e.source) && !drop.has(e.target)) }
  }, [graph, showInferred])
  const node = visible?.nodes.find(n => n.id === selected) ?? null
  const highlight = visible && claim ? claimSubgraph(visible.edges, claim) : null

  return <section className="studio">
    <div className="panel">
      <div className="panel-title"><div><h2>Evidence graph</h2><small>Built on request from stored evidence, detection runs, investigation citations and evaluations.</small></div>
        <div className="actions"><Link className="ghost no-underline" href={hrefFor({ screen: 'xray', incidentId })}>X-Ray</Link><Link className="ghost no-underline" href={hrefFor({ screen: 'detection', incidentId })}>Detection</Link><Link className="ghost no-underline" href={hrefFor({ screen: 'investigate', incidentId })}>Investigate</Link></div></div>
      <div className="flex flex-wrap items-center gap-3 border-b border-[#27384b] px-5 py-3 text-xs">
        <label className="flex items-center gap-1">Service<select aria-label="Filter by service" value={service} onChange={e => setService(e.target.value)} className="rounded border border-[#34495d] bg-[#0f1824] px-2 py-1 text-[#d6e6f2]">
          <option value="">all</option>{graph?.services.map(s => <option key={s} value={s}>{s}</option>)}</select></label>
        <label className="flex items-center gap-1">Level<select aria-label="Minimum level" value={minLevel} onChange={e => setMinLevel(e.target.value)} className="rounded border border-[#34495d] bg-[#0f1824] px-2 py-1 text-[#d6e6f2]">
          <option value="">all</option><option value="WARN">warn and above</option><option value="ERROR">errors only</option></select></label>
        <label className="flex items-center gap-1">Investigation<select aria-label="Investigation run" value={runId} onChange={e => { setRunId(e.target.value); setClaim(null) }} className="rounded border border-[#34495d] bg-[#0f1824] px-2 py-1 text-[#d6e6f2]">
          <option value="">latest with an answer</option>{runs.map(r => <option key={r.id} value={r.id}>{new Date(r.created_at).toLocaleString()} · {r.model_id}</option>)}</select></label>
        <label className="flex items-center gap-1"><input type="checkbox" checked={showInferred} onChange={e => { setShowInferred(e.target.checked); setClaim(null) }} /> show AI-inferred links</label>
        {graph && <span className="muted ml-auto">{graph.counts.evidence_shown} of {graph.counts.evidence_total} evidence rows · {graph.counts.nodes} nodes · {graph.counts.edges} links</span>}
      </div>
      {graph && <p className="mx-5 mt-3 rounded-md border border-[#6b5a33] bg-[#332d1e] px-3 py-2 text-[11.5px] text-[#f0d9a3]" role="note">{graph.banner}</p>}
      {graph && <GraphLegend legend={graph.legend} />}
      {graph?.notes.map((n, i) => <p key={i} className="mx-5 text-[11px] text-[#8ea2b4]">{n}</p>)}
      {notice && <p className="warn-box mx-5 mt-3" role="status">{notice}</p>}
      {error && <div className="error mx-5 mt-3" role="alert">{error}</div>}
      {loading && !graph && <p className="empty" role="status">Building graph…</p>}
      {visible && (visible.nodes.length === 0 ? <p className="empty">Nothing matches these filters.</p>
        : <div className="grid gap-3 p-3 lg:grid-cols-[1fr_340px]">
          <GraphCanvas graph={visible} selected={selected} highlight={highlight} onSelect={setSelected} />
          {node ? <NodePanel node={node} graph={visible} incidentId={incidentId} onClose={() => setSelected(null)} /> : <aside className="panel p-4 text-xs text-[#8399ad]">Select a node to open its stored record. Drag to pan, use the wheel or buttons to zoom, Tab and Enter to select.</aside>}
        </div>)}
    </div>
    {graph && <div className="panel"><div className="panel-title"><div><h2>Hypothesis explorer</h2><small>AI claims and the evidence they cite. Only citations validated in the run are drawn.</small></div></div>
      <HypothesisExplorer graph={graph} active={claim} onToggle={id => { setShowInferred(true); setClaim(c => (c === id ? null : id)); setSelected(id) }} /></div>}
    {timeline && <div className="panel"><div className="panel-title"><div><h2>Timeline</h2><small>Evidence, detection, investigations and evaluations in time order.</small></div></div>
      <TimelineView timeline={timeline} onSelectEvidence={id => setSelected(`ev:${id}`)} /></div>}
  </section>
}
