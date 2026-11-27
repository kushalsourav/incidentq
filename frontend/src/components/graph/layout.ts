import type { EvidenceGraph, GraphEdge, GraphNode } from '@/lib/api'

export type Pos = { x: number; y: number }
export const COL_W = 230, ROW_H = 54, LAYER_GAP = 40, TOP = 40

/** Layer of each node kind (rows, top to bottom). Claims sit at the bottom, away from observations. */
export const LAYER: Record<GraphNode['kind'], number> = { service: 0, evidence: 1, anomaly: 2, change: 2, correlation: 3, hypothesis: 4, diagnosis: 4 }

/**
 * Deterministic, schematic layout: one column per service ordered by first appearance (then name);
 * nodes without a service (incident-wide anomalies, correlations, claims) go in a trailing column or are centered.
 * Positions depend only on the graph data.
 */
export function layoutGraph(graph: Pick<EvidenceGraph, 'nodes' | 'edges'>): { positions: Record<string, Pos>; width: number; height: number; columns: string[] } {
  const first: Record<string, string> = {}
  for (const n of graph.nodes) {
    if (n.service && n.at && (!first[n.service] || n.at < first[n.service])) first[n.service] = n.at
  }
  const services = [...new Set(graph.nodes.filter(n => n.kind === 'service').map(n => n.service as string))]
    .sort((a, b) => (first[a] ?? '~').localeCompare(first[b] ?? '~') || a.localeCompare(b))
  const columns = [...services, '(incident-wide)']
  const colOf = (n: GraphNode) => (n.service && services.includes(n.service) ? services.indexOf(n.service) : columns.length - 1)
  const buckets: Record<string, GraphNode[]> = {}
  for (const n of graph.nodes) {
    if (n.kind === 'hypothesis' || n.kind === 'diagnosis' || n.kind === 'correlation') continue
    const key = `${LAYER[n.kind]}:${colOf(n)}`
    ;(buckets[key] ??= []).push(n)
  }
  for (const list of Object.values(buckets)) list.sort((a, b) => (a.at ?? '~').localeCompare(b.at ?? '~') || a.id.localeCompare(b.id))
  const layerRows: number[] = [0, 0, 0, 0, 0]
  for (const [key, list] of Object.entries(buckets)) { const layer = Number(key.split(':')[0]); layerRows[layer] = Math.max(layerRows[layer], list.length) }
  const centered = (kind: GraphNode['kind'][]) => graph.nodes.filter(n => kind.includes(n.kind)).sort((a, b) => (a.kind === 'diagnosis' ? -1 : b.kind === 'diagnosis' ? 1 : 0) || a.id.localeCompare(b.id))
  const corr = centered(['correlation'])
  const claims = centered(['diagnosis', 'hypothesis'])
  layerRows[3] = Math.max(layerRows[3], corr.length ? 1 : 0)
  layerRows[4] = claims.length ? 1 : 0
  const layerY: number[] = []
  let y = TOP
  for (let l = 0; l < 5; l++) { layerY[l] = y; y += Math.max(1, layerRows[l]) * ROW_H + LAYER_GAP }
  const usedCols = columns.filter((_, i) => i < services.length || Object.keys(buckets).some(k => Number(k.split(':')[1]) === i))
  const width = Math.max(usedCols.length, 1) * COL_W + 40
  const positions: Record<string, Pos> = {}
  for (const [key, list] of Object.entries(buckets)) {
    const [layer, col] = key.split(':').map(Number)
    list.forEach((n, i) => { positions[n.id] = { x: 20 + col * COL_W + COL_W / 2, y: layerY[layer] + i * ROW_H } })
  }
  const spread = (list: GraphNode[], yy: number) => list.forEach((n, i) => { positions[n.id] = { x: 20 + ((i + 0.5) * Math.max(width - 40, COL_W)) / list.length, y: yy } })
  spread(corr, layerY[3] + (layerRows[3] > 1 ? (layerRows[3] - 1) * ROW_H : 0))
  spread(claims, layerY[4])
  return { positions, width: Math.max(width, claims.length * 200 + 40), height: y, columns }
}

/** Ids of a node, its incident edges and their other endpoints. */
export function neighborhood(edges: GraphEdge[], id: string): Set<string> {
  const out = new Set([id])
  for (const e of edges) if (e.source === id || e.target === id) { out.add(e.id); out.add(e.source); out.add(e.target) }
  return out
}

/** Subgraph of a claim: the claim, its proposes/supports/contradicts edges and the cited evidence. */
export function claimSubgraph(edges: GraphEdge[], claimId: string): Set<string> {
  const out = new Set([claimId])
  for (const e of edges) if (e.source === claimId && ['supports', 'contradicts', 'proposes'].includes(e.relation)) { out.add(e.id); out.add(e.target) }
  return out
}
