'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { api, type Evidence, type EvidenceGraph, type GraphNode } from '@/lib/api'
import { hrefFor } from '@/lib/nav'
import { ChipList } from '../EvidenceChip'

const ASSESS: Record<string, string> = {
  matched_label: 'A saved evaluation matched this diagnosis to the controlled label.',
  contradicted_by_label: 'A saved evaluation found this diagnosis does not match the label.',
  unverified: 'Not verified: no labeled evaluation has confirmed this claim.',
}

function EvidenceRecord({ id }: { id: string }) {
  const [row, setRow] = useState<(Evidence & { attributes?: string; kind?: string }) | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    setRow(null); setError('')
    api<Evidence & { attributes?: string }>(`/api/evidence/${encodeURIComponent(id)}`).then(setRow).catch(e => setError(e instanceof Error ? e.message : String(e)))
  }, [id])
  if (error) return <div className="error" role="alert">Could not load the original record: {error}</div>
  if (!row) return <p className="muted">Loading original record…</p>
  let attrs: Record<string, unknown> = {}
  try { attrs = JSON.parse(row.attributes ?? '{}') } catch { /* ignore */ }
  return <div className="flex flex-col gap-2" aria-label="Original evidence record">
    <div className="flex items-center gap-2"><span className={'level ' + row.level.toLowerCase()}>{row.level}</span><b>{row.service}</b><small className="muted">{row.ts_utc ?? row.timestamp ?? 'no timestamp'}</small></div>
    <p className="whitespace-pre-wrap break-words text-body-s text-on-surface">{row.message}</p>
    <code className="text-body-s text-on-surface-variant">{row.id} · {row.source_file}:{row.source_line}</code>
    {Object.keys(attrs).length > 0 && <pre className="overflow-auto rounded-sm bg-surface-container p-2 text-body-s text-on-surface-variant">{JSON.stringify(attrs, null, 2)}</pre>}
  </div>
}

export function NodePanel({ node, graph, incidentId, onClose }: { node: GraphNode; graph: EvidenceGraph; incidentId: string; onClose: () => void }) {
  const out = graph.edges.filter(e => e.source === node.id)
  const inc = graph.edges.filter(e => e.target === node.id)
  const runId = node.ref.startsWith('run:') ? node.ref.slice(4).split('/')[0] : null
  return <aside className="panel flex flex-col gap-3 p-4 text-body-s" aria-label="Selected node">
    <div className="flex items-start justify-between gap-2"><div>
      <span className="eyebrow">{node.kind.toUpperCase()}{node.epistemic ? ` · ${node.epistemic.toUpperCase()}` : ''}</span>
      <h3 className="mt-1 font-sans font-semibold text-body-m">{node.label}</h3>
      <code className="text-body-s text-on-surface-variant">{node.ref}</code></div>
      <button type="button" className="ghost !px-2 !py-1" onClick={onClose} aria-label="Close node details">×</button></div>
    {node.kind === 'evidence' && <><EvidenceRecord id={node.id.slice(3)} /><Link className="w-fit" href={hrefFor({ screen: 'xray', incidentId, evidenceId: node.id.slice(3) })}>Open in X-Ray</Link></>}
    {(node.kind === 'anomaly' || node.kind === 'change') && <>
      <p><code>{node.rule_id}</code> · {node.basis} · severity {node.severity}{node.at ? ` · ${node.at}` : ''}</p>
      {node.kind === 'change' && <p className="text-warning">A change event, shown for context. It is not evidence of a failure by itself.</p>}
      <pre className="overflow-auto rounded-sm bg-surface-container p-2 text-body-s text-on-surface-variant">{JSON.stringify(node.details, null, 2)}</pre>
      <div><span className="muted">Cited evidence: </span><ChipList ids={out.filter(e => e.relation === 'cites').map(e => e.target.slice(3))} /></div>
      <Link href={hrefFor({ screen: 'detection', incidentId })}>Open detection run</Link></>}
    {node.kind === 'correlation' && <>
      <p className="warn-box" role="note">{node.statement}</p>
      <p>Services: {node.services?.join(', ')} · linked by {Array.isArray(node.basis) ? node.basis.join(', ') : node.basis}</p></>}
    {(node.kind === 'hypothesis' || node.kind === 'diagnosis') && <>
      <p className="rounded-sm border border-tertiary bg-surface-container-high px-3 py-2 text-tertiary">AI claim from model {node.model_id ?? 'unknown'}, stored with a saved run.{node.kind === 'diagnosis' && node.confidence != null ? ` Model-estimated confidence ${Math.round(node.confidence * 100)}%.` : ''}</p>
      {node.kind === 'hypothesis' && <p>Stance: <b>{node.stance}</b></p>}
      {node.kind === 'diagnosis' && node.assessment && <p className={node.assessment === 'matched_label' ? 'text-primary' : node.assessment === 'contradicted_by_label' ? 'text-error' : 'text-tertiary'}>{ASSESS[node.assessment]}</p>}
      <div><span className="muted">Cited as support: </span><ChipList ids={out.filter(e => e.relation === 'supports').map(e => e.target.slice(3))} /></div>
      {out.some(e => e.relation === 'contradicts') && <div><span className="muted">Cited against: </span><ChipList ids={out.filter(e => e.relation === 'contradicts').map(e => e.target.slice(3))} /></div>}
      {runId && <div className="flex gap-3"><Link href={hrefFor({ screen: 'investigate', incidentId, runId })}>Open run and trace</Link><Link href={hrefFor({ screen: 'evaluation', incidentId, runId })}>Open evaluation</Link></div>}</>}
    {node.kind === 'service' && <p>{inc.filter(e => e.relation === 'emitted_by').length} evidence row(s) shown. {out.filter(e => e.relation === 'calls').length + inc.filter(e => e.relation === 'calls').length} observed call link(s) from trace spans.</p>}
    {(out.length + inc.length) > 0 && <details><summary className="cursor-pointer text-on-surface-variant">Links ({out.length + inc.length})</summary><ul className="mt-1">
      {[...out, ...inc].map(e => <li key={e.id}><code>{e.relation}</code> · {e.epistemic} · {e.label} <span className="muted">(from {e.provenance.source}{e.provenance.id ? ` ${e.provenance.id}` : ''})</span></li>)}</ul></details>}
  </aside>
}
