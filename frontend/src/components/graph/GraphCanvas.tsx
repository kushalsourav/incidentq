'use client'

import { useMemo, useRef, useState } from 'react'
import type { EvidenceGraph, Epistemic, GraphNode } from '@/lib/api'
import { layoutGraph, neighborhood } from './layout'
import { palette, withAlpha } from '@/lib/theme'

export const EDGE_STYLE: Record<Epistemic, { stroke: string; dash?: string; width: number }> = {
  observed: { stroke: palette.fg2, width: 1.2 },
  correlated: { stroke: palette.judge, dash: '6 4', width: 1.4 },
  inferred: { stroke: palette.claim, dash: '2 4', width: 1.6 },
  verified: { stroke: palette.proof, width: 2.2 },
}
const NODE_FILL: Record<GraphNode['kind'], string> = {
  service: withAlpha(palette.info, 0.18), evidence: palette.surface3, anomaly: withAlpha(palette.judge, 0.2), change: withAlpha(palette.neutral, 0.2),
  correlation: withAlpha(palette.judge, 0.12), hypothesis: withAlpha(palette.claim, 0.18), diagnosis: withAlpha(palette.proof, 0.18),
}

type Props = { graph: EvidenceGraph; selected: string | null; highlight: Set<string> | null; onSelect: (id: string) => void }

export function GraphCanvas({ graph, selected, highlight, onSelect }: Props) {
  const { positions, width, height, columns } = useMemo(() => layoutGraph(graph), [graph])
  const [hover, setHover] = useState<string | null>(null)
  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null)
  const focus = highlight ?? (hover ? neighborhood(graph.edges, hover) : selected ? neighborhood(graph.edges, selected) : null)
  const dim = (id: string) => (focus && !focus.has(id) ? 0.18 : 1)
  const zoom = (f: number) => setView(v => ({ ...v, k: Math.min(3, Math.max(0.3, v.k * f)) }))
  const vb = `${view.x} ${view.y} ${width / view.k} ${height / view.k}`

  return <div className="relative">
    <div className="absolute right-3 top-3 z-10 flex gap-1">
      <button type="button" className="ghost !px-2 !py-1" aria-label="Zoom in" onClick={() => zoom(1.25)}>+</button>
      <button type="button" className="ghost !px-2 !py-1" aria-label="Zoom out" onClick={() => zoom(0.8)}>−</button>
      <button type="button" className="ghost !px-2 !py-1" aria-label="Reset view" onClick={() => setView({ x: 0, y: 0, k: 1 })}>Reset</button>
    </div>
    <svg viewBox={vb} className="h-[560px] w-full cursor-grab touch-none select-none rounded-b-md bg-surface-container" role="group" aria-label="Evidence graph"
      onWheel={e => zoom(e.deltaY < 0 ? 1.1 : 0.9)}
      onPointerDown={e => { if ((e.target as Element).closest('[data-node]')) return; drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y } }}
      onPointerMove={e => { if (!drag.current) return; const s = 1 / view.k; setView(v => ({ ...v, x: drag.current!.vx - (e.clientX - drag.current!.x) * s, y: drag.current!.vy - (e.clientY - drag.current!.y) * s })) }}
      onPointerUp={() => { drag.current = null }} onPointerLeave={() => { drag.current = null }}>
      <defs>{(Object.keys(EDGE_STYLE) as Epistemic[]).map(k => <marker key={k} id={`arrow-${k}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M0,0 L10,5 L0,10 z" fill={EDGE_STYLE[k].stroke} /></marker>)}</defs>
      {columns.slice(0, -1).map((c, i) => <text key={c} x={20 + i * 230 + 115} y={18} textAnchor="middle" fontSize="12" fill={palette.fg2}>{c}</text>)}
      {graph.edges.map(e => {
        const a = positions[e.source], b = positions[e.target]
        if (!a || !b) return null
        const s = EDGE_STYLE[e.epistemic]
        return <line key={e.id} data-edge={e.relation} data-epistemic={e.epistemic} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={s.stroke} strokeWidth={s.width} strokeDasharray={s.dash}
          markerEnd={e.relation === 'calls' || e.relation === 'co_occurs' ? `url(#arrow-${e.epistemic})` : undefined} opacity={dim(e.id) * 0.9}><title>{`${e.label} (${e.epistemic})`}</title></line>
      })}
      {graph.nodes.map(n => {
        const p = positions[n.id]
        if (!p) return null
        const w = n.kind === 'service' ? 150 : n.kind === 'diagnosis' || n.kind === 'hypothesis' ? 190 : 170
        const ring = n.kind === 'diagnosis' && n.epistemic === 'verified' ? palette.proof : n.kind === 'diagnosis' || n.kind === 'hypothesis' ? palette.claim : n.id === selected ? palette.info : palette.hairline
        return <g key={n.id} data-node={n.kind} transform={`translate(${p.x - w / 2},${p.y - 16})`} opacity={dim(n.id)} tabIndex={0} role="button"
          aria-label={`${n.kind}: ${n.label}`} aria-pressed={n.id === selected} className="cursor-pointer outline-none"
          onClick={() => onSelect(n.id)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(n.id) } }}
          onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(n.id)} onBlur={() => setHover(null)}>
          <rect width={w} height={32} rx={n.kind === 'service' ? 16 : 7} fill={NODE_FILL[n.kind]} stroke={ring} strokeWidth={n.id === selected ? 2.5 : 1.2}
            strokeDasharray={n.kind === 'hypothesis' ? '3 3' : undefined} />
          <text x={8} y={13} fontSize="12" fill={palette.fg2}>{n.kind === 'evidence' ? (n.severity ?? '') : n.kind === 'hypothesis' ? `hypothesis · ${n.stance}` : n.kind === 'diagnosis' ? `diagnosis · ${n.epistemic}` : n.kind}</text>
          <text x={8} y={26} fontSize="12" fill={palette.fg}>{n.label.length > (w / 6.2) ? n.label.slice(0, Math.floor(w / 6.2) - 1) + '…' : n.label}</text>
        </g>
      })}
    </svg>
  </div>
}
