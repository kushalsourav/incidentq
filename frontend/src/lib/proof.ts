/**
 * The proof chain: raw data by component -> evidence the investigator opened -> claims -> verdict.
 * Built only from a saved answer, the rows its tool calls returned and the judge's list of unsupported claims.
 * Pure. A claim with no valid citation gets no incoming link and is marked as hanging.
 */
import type { Answer } from './api'

export type ProofNodeKind = 'raw' | 'read' | 'unread' | 'root' | 'claim' | 'hanging' | 'ruledout' | 'verdict'
export type ProofNode = {
  id: string; col: 0 | 1 | 2 | 3; kind: ProofNodeKind; label: string; sub?: string
  /** Rows this node stands for (opened rows for components, cited rows for claims). */
  ids: string[]
  /** Raw column: all rows of the component in the case, when known. */
  total?: number
}
export type ProofLink = { from: string; to: string; n: number; ids: string[]; muted?: boolean }
export type Proof = { nodes: ProofNode[]; links: ProofLink[]; opened: number; cited: number; hanging: number; unknownCited: number }
export type RowInfo = { service: string }
const MAX_COMPONENTS = 7
const OTHER = '*other'
const UNREAD = '*unread'
const clip = (t: string, n = 90) => (t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t)
const first = (t: string) => (t.split(/(?<=[.!?])\s+(?=[A-Z0-9])/)[0] ?? t).trim()

export function buildProof(input: {
  answer: Answer; readIds: string[]; rows: Map<string, RowInfo>; totals: Map<string, number>; unsupported: Set<string>
  pretty: (service: string) => string; verdictText: string
}): Proof {
  const { answer: a, readIds, rows, totals, unsupported, pretty } = input
  const read = new Set(readIds)
  const byComp = new Map<string, string[]>()
  for (const id of read) { const svc = rows.get(id)?.service; if (!svc) continue; byComp.set(svc, [...(byComp.get(svc) ?? []), id]) }
  const ranked = [...byComp.entries()].sort((x, y) => y[1].length - x[1].length)
  const keep = ranked.slice(0, MAX_COMPONENTS), rest = ranked.slice(MAX_COMPONENTS)
  const compKey = (svc: string) => (keep.some(k => k[0] === svc) ? svc : OTHER)
  const nodes: ProofNode[] = [], links: ProofLink[] = []
  for (const [svc, ids] of keep) {
    nodes.push({ id: `raw:${svc}`, col: 0, kind: 'raw', label: pretty(svc), ids, total: totals.get(svc) })
    nodes.push({ id: `read:${svc}`, col: 1, kind: 'read', label: pretty(svc), sub: `${ids.length} opened`, ids })
    links.push({ from: `raw:${svc}`, to: `read:${svc}`, n: ids.length, ids })
  }
  if (rest.length) {
    const ids = rest.flatMap(r => r[1])
    nodes.push({ id: `raw:${OTHER}`, col: 0, kind: 'raw', label: `${rest.length} other components`, ids, total: rest.reduce((n, r) => n + (totals.get(r[0]) ?? 0), 0) || undefined })
    nodes.push({ id: `read:${OTHER}`, col: 1, kind: 'read', label: `${rest.length} other components`, sub: `${ids.length} opened`, ids })
    links.push({ from: `raw:${OTHER}`, to: `read:${OTHER}`, n: ids.length, ids })
  }
  // claims column
  const claims: { id: string; label: string; ids: string[]; kind: ProofNodeKind; muted?: boolean }[] = []
  const diagnosed = a.status === 'diagnosed' && !!a.root_cause
  if (diagnosed) claims.push({ id: 'root', label: clip(first(a.root_cause as string)), ids: a.root_cause_evidence_ids, kind: unsupported.has('root_cause') ? 'hanging' : 'root' })
  a.claims.forEach((c, i) => claims.push({ id: `claim:${i}`, label: clip(c.text), ids: c.evidence_ids, kind: unsupported.has(`claim:${i}`) || c.evidence_ids.length === 0 ? 'hanging' : 'claim' }))
  a.hypotheses.filter(h => h.stance === 'rejected' && h.evidence_ids.length > 0).forEach((h, i) => claims.push({ id: `hyp:${i}`, label: clip(h.statement), ids: h.evidence_ids, kind: 'ruledout', muted: true }))
  let unknown = 0, hanging = 0
  const citedAll = new Set<string>()
  for (const c of claims) {
    nodes.push({ id: c.id, col: 2, kind: c.kind, label: c.label, ids: c.ids, sub: c.kind === 'hanging' ? 'No evidence behind it' : c.kind === 'ruledout' ? 'Ruled out' : undefined })
    if (c.kind === 'hanging') { hanging += 1; continue }
    const per = new Map<string, string[]>()
    for (const id of c.ids) {
      citedAll.add(id)
      const svc = rows.get(id)?.service
      if (!svc) { unknown += 1; continue }
      const key = read.has(id) ? compKey(svc) : UNREAD
      per.set(key, [...(per.get(key) ?? []), id])
    }
    for (const [key, ids] of per) {
      if (key === UNREAD && !nodes.some(n => n.id === `read:${UNREAD}`)) nodes.push({ id: `read:${UNREAD}`, col: 1, kind: 'unread', label: 'Cited without opening', sub: 'Not read by any tool call', ids: [] })
      links.push({ from: `read:${key}`, to: c.id, n: ids.length, ids, muted: c.muted })
    }
  }
  nodes.push({ id: 'verdict', col: 3, kind: 'verdict', label: input.verdictText, ids: [] })
  for (const c of claims) if (c.kind === 'root' || c.kind === 'claim') links.push({ from: c.id, to: 'verdict', n: 1, ids: [] })
  return { nodes, links, opened: read.size, cited: citedAll.size, hanging, unknownCited: unknown }
}
/** Rows per component for one case: log events plus metric points, from the time-series API. */
export function componentTotals(ts: { services: { service: string; total: number[] }[]; metrics: { service: string; points: unknown[] }[] } | null): Map<string, number> {
  const m = new Map<string, number>()
  ts?.services.forEach(s => m.set(s.service, (m.get(s.service) ?? 0) + s.total.reduce((a, b) => a + b, 0)))
  ts?.metrics.forEach(s => m.set(s.service, (m.get(s.service) ?? 0) + s.points.length))
  return m
}
/** All nodes connected to `id` through links, in both directions (for hover highlighting). */
export function connected(proof: Proof, id: string): Set<string> {
  const out = new Set<string>([id])
  const walk = (dir: 'fwd' | 'back') => { const q = [id]; while (q.length) { const cur = q.pop() as string; for (const l of proof.links) { const next = dir === 'fwd' ? (l.from === cur ? l.to : null) : (l.to === cur ? l.from : null); if (next && !out.has(next)) { out.add(next); q.push(next) } } } }
  walk('fwd'); walk('back')
  return out
}
