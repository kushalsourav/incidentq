'use client'
import { useEffect, useMemo, useState } from 'react'
import { DrawLine, motion, useInView, useReducedMotion } from '@/components/motion'
import { useElementWidth } from '@/components/ui/Chart'
import { prettyComponent, cachedGet } from '@/lib/cases'
import { easeOut, palette } from '@/lib/theme'

export type G = { nodes: string[]; edges: [string, string][]; scenario: string }
export function useComponentGraph(incidentId: string, enabled: boolean) {
  const [g, setG] = useState<G | null>(null)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    cachedGet<G>(`/api/incidents/${encodeURIComponent(incidentId)}/component-graph`).then(r => { if (!cancelled) setG(r) }).catch(() => { if (!cancelled) setG(null) })
    return () => { cancelled = true }
  }, [incidentId, enabled])
  return g
}

/** Layer nodes left to right by dependency depth. Cycles are cut by capping the relaxation rounds. */
export function layerNodes(nodes: string[], edges: [string, string][]): Map<string, number> {
  const depth = new Map(nodes.map(n => [n, 0]))
  for (let round = 0; round < nodes.length; round++) {
    let changed = false
    for (const [a, b] of edges) { const d = (depth.get(a) ?? 0) + 1; if (d > (depth.get(b) ?? 0) && d <= nodes.length) { depth.set(b, d); changed = true } }
    if (!changed) break
  }
  return depth
}

/** The dataset's component graph around the components that look anomalous. It draws itself in once visible. Lines are recorded dependencies, not causes. */
export function ComponentGraph({ graph, focus }: { graph: G; focus: string[] }) {
  const { ref, width } = useElementWidth<HTMLDivElement>(760)
  const inView = useInView(ref, { once: true, amount: 0.3 })
  const reduce = useReducedMotion()
  const { shown, edges, pos, height } = useMemo(() => {
    const focusSet = new Set(focus.filter(f => graph.nodes.includes(f)))
    const keep = new Set(focusSet)
    graph.edges.forEach(([a, b]) => { if (focusSet.has(a)) keep.add(b); if (focusSet.has(b)) keep.add(a) })
    const shown = graph.nodes.filter(n => keep.has(n))
    const edges = graph.edges.filter(([a, b]) => keep.has(a) && keep.has(b))
    const depth = layerNodes(shown, edges)
    const maxD = Math.max(0, ...depth.values())
    const cols: string[][] = Array.from({ length: maxD + 1 }, () => [])
    shown.forEach(n => cols[depth.get(n) ?? 0].push(n))
    const rowH = 46, h = Math.max(...cols.map(c => c.length), 1) * rowH + 30
    const colW = (width - 190) / Math.max(1, maxD)
    const pos = new Map<string, { x: number; y: number }>()
    cols.forEach((c, ci) => c.forEach((n, ri) => pos.set(n, { x: 95 + (maxD === 0 ? (width - 190) / 2 : ci * colW), y: 22 + ri * rowH + (h - 30 - c.length * rowH) / 2 + rowH / 2 })))
    return { shown, edges, pos, height: h }
  }, [graph, focus, width])
  if (!shown.length) return null
  const fset = new Set(focus)
  return <div ref={ref} className="w-full overflow-hidden rounded-2xl border border-hairline bg-surface-1 p-3 shadow-edge">
    <svg width={width - 24} height={height} role="img" aria-label="Component dependencies around the anomalous components" viewBox={`0 0 ${width - 24} ${height}`}>
      {inView && edges.map(([a, b], i) => { const p = pos.get(a), q = pos.get(b); if (!p || !q) return null
        const mx = (p.x + q.x) / 2
        return <DrawLine key={a + b} d={`M${p.x + 60},${p.y} C${mx},${p.y} ${mx},${q.y} ${q.x - 60},${q.y}`} stroke={palette.fg3} strokeWidth={1.2} opacity={0.7} delay={0.15 + i * 0.08} duration={0.7} /> })}
      {shown.map((n, i) => { const p = pos.get(n)!; const hot = fset.has(n)
        return <motion.g key={n} initial={reduce ? false : { opacity: 0, scale: 0.8 }} animate={inView || reduce ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.8 }} transition={{ delay: i * 0.05, duration: 0.45, ease: easeOut }} style={{ transformOrigin: `${p.x}px ${p.y}px` }}>
          <rect x={p.x - 60} y={p.y - 15} width={120} height={30} rx={15} fill={hot ? 'rgba(245,183,74,.16)' : palette.surface2} stroke={hot ? palette.judge : palette.hairline} strokeWidth={hot ? 1.6 : 1} />
          <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize="12" fill={hot ? palette.fg : palette.fg2}>{(() => { const t = prettyComponent(n.replace(/_AWS::.*$/, '')); return t.length > 17 ? t.slice(0, 16) + '…' : t })()}</text>
        </motion.g> })}
    </svg>
    <p className="m-0 mt-1 text-xs text-fg-3">Components that looked unusual are outlined in amber, with the components they are recorded as connected to. Lines are recorded dependencies, not causes.</p>
  </div>
}
