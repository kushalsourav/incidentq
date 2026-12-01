'use client'
import { useEffect, useMemo, useState } from 'react'
import { DrawLine, motion, useInView, useReducedMotion } from '@/components/motion'
import { useElementWidth } from '@/components/ui/Chart'
import { prettyComponent, cachedGet } from '@/lib/cases'
import { Chip } from '@/components/ui/core'
import { dur, ease, palette, withAlpha } from '@/lib/theme'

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
export function ComponentGraph({ graph, focus, walk = [] }: { graph: G; focus: string[]; walk?: string[] }) {
  const { ref, width } = useElementWidth<HTMLDivElement>(760)
  const inView = useInView(ref, { once: true, amount: 0.3 })
  const reduce = useReducedMotion()
  const narrow = width < 560
  const { shown, edges, pos, height } = useMemo(() => {
    const focusSet = new Set([...focus, ...walk].filter(f => graph.nodes.includes(f)))
    const keep = new Set(focusSet)
    graph.edges.forEach(([a, b]) => { if (focusSet.has(a)) keep.add(b); if (focusSet.has(b)) keep.add(a) })
    const shown = graph.nodes.filter(n => keep.has(n))
    const edges = graph.edges.filter(([a, b]) => keep.has(a) && keep.has(b))
    const depth = layerNodes(shown, edges)
    const maxD = Math.max(0, ...depth.values())
    const cols: string[][] = Array.from({ length: maxD + 1 }, () => [])
    shown.forEach(n => cols[depth.get(n) ?? 0].push(n))
    const pos = new Map<string, { x: number; y: number }>()
    if (narrow) {
      // phones: layers run top to bottom, and each layer wraps into rows of two
      const nodeW = 150, per = Math.max(1, Math.floor((width - 24) / nodeW)), rowH = 44
      let y = 26
      cols.forEach(c => { c.forEach((n, i) => pos.set(n, { x: 12 + nodeW / 2 + (i % per) * nodeW, y: y + Math.floor(i / per) * rowH })); y += Math.max(1, Math.ceil(c.length / per)) * rowH + 18 })
      return { shown, edges, pos, height: y }
    }
    const rowH = 46, h = Math.max(...cols.map(c => c.length), 1) * rowH + 30
    const colW = (width - 190) / Math.max(1, maxD)
    cols.forEach((c, ci) => c.forEach((n, ri) => pos.set(n, { x: 95 + (maxD === 0 ? (width - 190) / 2 : ci * colW), y: 22 + ri * rowH + (h - 30 - c.length * rowH) / 2 + rowH / 2 })))
    return { shown, edges, pos, height: h }
  }, [graph, focus, walk, width, narrow])
  const walked = useMemo(() => { const set = new Set<string>(); for (let i = 0; i + 1 < walk.length; i++) { set.add(walk[i] + '>' + walk[i + 1]); set.add(walk[i + 1] + '>' + walk[i]) } return set }, [walk])
  if (!shown.length) return null
  const fset = new Set(focus)
  return <div ref={ref} className="w-full overflow-hidden rounded-md border border-outline-variant bg-surface p-3">
    <svg width={width - 24} height={height} role="img" aria-label="Component dependencies around the anomalous components" viewBox={`0 0 ${width - 24} ${height}`}>
      {inView && edges.map(([a, b], i) => { const p = pos.get(a), q = pos.get(b); if (!p || !q) return null
        const hot = walked.has(a + '>' + b)
        const d = narrow ? `M${p.x},${p.y + 14} C${p.x},${(p.y + q.y) / 2} ${q.x},${(p.y + q.y) / 2} ${q.x},${q.y - 14}` : `M${p.x + 60},${p.y} C${(p.x + q.x) / 2},${p.y} ${(p.x + q.x) / 2},${q.y} ${q.x - 60},${q.y}`
        return <DrawLine key={a + b} d={d} stroke={hot ? palette.proof : palette.outline} strokeWidth={hot ? 2.4 : 1.2} opacity={hot ? 1 : 0.55} delay={0.15 + i * 0.08} duration={0.7} /> })}
      {shown.map((n, i) => { const p = pos.get(n)!; const hot = fset.has(n); const walkedNode = walk.includes(n)
        return <motion.g key={n} initial={reduce ? false : { opacity: 0, scale: 0.8 }} animate={inView || reduce ? { opacity: 1, scale: 1 } : { opacity: 0, scale: 0.8 }} transition={{ delay: i * 0.05, duration: dur.long1, ease: ease.decelerate }} style={{ transformOrigin: `${p.x}px ${p.y}px` }}>
          <rect x={p.x - 60} y={p.y - 15} width={120} height={30} rx={15} fill={hot ? withAlpha(palette.danger, 0.14) : palette.surface2} stroke={walkedNode ? palette.proof : hot ? palette.danger : palette.hairline} strokeWidth={walkedNode || hot ? 1.8 : 1} />
          <text x={p.x} y={p.y + 4} textAnchor="middle" className={hot ? "fill-on-surface text-label-m" : "fill-on-surface-variant text-label-m"}>{(() => { const t = prettyComponent(n.replace(/_AWS::.*$/, '')); return t.length > 17 ? t.slice(0, 16) + '…' : t })()}</text>
        </motion.g> })}
    </svg>
    <div className="mt-2 flex flex-wrap items-center gap-2"><Chip icon={<i className="inline-block size-3 rounded-full" style={{ background: palette.danger }} />}>Symptom and biggest changes</Chip>
      <Chip icon={<i className="inline-block h-0.5 w-3" style={{ background: palette.proof }} />}>Path the investigator walked</Chip>
      <span className="text-label-m text-on-surface-variant">Lines are recorded dependencies, not causes.</span></div>
  </div>
}
