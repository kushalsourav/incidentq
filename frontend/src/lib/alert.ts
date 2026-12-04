/** Chapter 1 helpers: the "what we saw" sentence, first-appearance order and trace-link detection. Pure functions over API data. */
import type { DetectionResult, Evidence, TimeSeries } from './api'
import { fmtClock, listJoin } from './fmt'
import { isSignal, metricWord } from './symptom'

const CATEGORY_PHRASE: Record<string, string> = {
  errors: 'Errors', latency: 'Slowness', resource: 'Resource pressure', dependency: 'Dependency failures', metric: 'An unusual reading', metrics: 'An unusual reading',
  availability: 'Availability drops', traffic: 'A traffic change',
}
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)
const ms = (iso: string | null) => (iso ? Date.parse(iso) : NaN)

export type Appearance = { service: string; at: string; ms: number; category: string; metric?: string; direction?: string }
/** Services in order of first appearance, from anomalies that name a service (changes excluded). */
export function firstAppearances(d: DetectionResult | null): Appearance[] {
  if (!d) return []
  const first = new Map<string, Appearance>()
  for (const a of d.anomalies) {
    if (!a.service || a.category === 'change' || !a.window_start) continue
    if (typeof a.details?.metric === 'string' && !isSignal(a.details.metric)) continue  // a request count moves with traffic: it is context, not where trouble began
    const t = ms(a.window_start)
    if (Number.isNaN(t)) continue
    const cur = first.get(a.service)
    const metric = typeof a.details?.metric === 'string' ? a.details.metric : undefined
    if (!cur || t < cur.ms) first.set(a.service, { service: a.service, at: a.window_start, ms: t, category: a.category, metric, direction: typeof a.details?.direction === 'string' ? a.details.direction : undefined })
  }
  return [...first.values()].sort((a, b) => a.ms - b.ms || a.service.localeCompare(b.service))
}
function gap(aMs: number, bMs: number): string {
  const min = Math.round((bMs - aMs) / 60000)
  if (bMs - aMs < 30000) return 'at the same time'
  if (min <= 0) return `${Math.round((bMs - aMs) / 1000)} seconds later`
  return min === 1 ? 'a minute later' : `${min} minutes later`
}
/** "Errors started in payment-api at 10:02 and showed up in checkout-api a minute later." Never says one thing caused another. */
export function whatWeSaw(d: DetectionResult | null): string {
  if (!d) return ''
  const seen = firstAppearances(d)
  const change = d.anomalies.filter(a => a.category === 'change' && a.window_start).sort((a, b) => a.window_start!.localeCompare(b.window_start!))[0]
  const parts: string[] = []
  if (seen.length) {
    const [first, ...rest] = seen
    // a metric finding says what actually changed ("Request count rose"); "resource pressure" is only for CPU, memory and disk
    const lead = first.metric ? `${cap(metricWord(first.metric))} ${first.direction === 'down' ? 'fell' : 'rose'}` : (CATEGORY_PHRASE[first.category] ?? 'Unusual activity')
    let s = first.metric ? `${lead} in ${first.service} at ${fmtClock(first.at)}` : `${lead} started in ${first.service} at ${fmtClock(first.at)}`
    if (rest.length) {
      const shown = rest.slice(0, 2).map(r => `${r.service} ${gap(first.ms, r.ms)}`)
      s += ` and showed up in ${listJoin(shown)}${rest.length > 2 ? `, then in ${rest.length - 2} more` : ''}`
    }
    parts.push(s + '.')
  }
  if (change) parts.push(`A change was recorded${change.service ? ` in ${change.service}` : ''} at ${fmtClock(change.window_start)}.`)
  if (!parts.length) parts.push('No detection rule fired on this evidence.')
  return parts.join(' ')
}
/** Window of signal anomalies: earliest start to latest end. */
export function anomalyWindow(d: DetectionResult | null): { from: number; to: number } | null {
  if (!d) return null
  const sig = d.anomalies.filter(a => a.category !== 'change' && a.window_start)
  if (!sig.length) return null
  const from = Math.min(...sig.map(a => ms(a.window_start)).filter(x => !Number.isNaN(x)))
  const to = Math.max(...sig.map(a => ms(a.window_end ?? a.window_start)).filter(x => !Number.isNaN(x)))
  return Number.isFinite(from) && Number.isFinite(to) ? { from, to: Math.max(to, from + 60000) } : null
}

/** Services that have at least one signal anomaly, otherwise services whose metric series vary the most (top `max`). */
export function anomalousServices(d: DetectionResult | null, ts: TimeSeries | null, max = 6): string[] {
  const flagged = [...new Set((d?.anomalies ?? []).filter(a => a.service && a.category !== 'change').map(a => a.service as string))]
  if (flagged.length) return flagged.slice(0, max)
  const spread = new Map<string, number>()
  for (const m of ts?.metrics ?? []) {
    const v = m.points.map(p => p.value)
    if (v.length < 3) continue
    const mean = v.reduce((a, x) => a + x, 0) / v.length
    const sd = Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / v.length)
    spread.set(m.service, Math.max(spread.get(m.service) ?? 0, sd / (Math.abs(mean) + 1e-9)))
  }
  return [...spread.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([s]) => s)
}

export type TraceLink = { from: string; to: string }
const SPAN_KEYS = ['span_id', 'spanId']
const PARENT_KEYS = ['parent_span_id', 'parentSpanId', 'parent_id', 'parentId']
const pick = (o: Record<string, unknown>, keys: string[]) => { for (const k of keys) { const v = o[k]; if (typeof v === 'string' && v) return v } return null }
/** Service-to-service links found in span parent references. Empty when the evidence carries no trace parents. */
export function traceLinks(rows: Evidence[]): TraceLink[] {
  const spanService = new Map<string, string>()
  const parents: { service: string; parent: string }[] = []
  for (const r of rows) {
    if (!r.attributes) continue
    let a: Record<string, unknown>
    try { a = JSON.parse(r.attributes) as Record<string, unknown> } catch { continue }
    const span = pick(a, SPAN_KEYS), parent = pick(a, PARENT_KEYS)
    if (span) spanService.set(span, r.service)
    if (parent) parents.push({ service: r.service, parent })
  }
  const seen = new Set<string>(), links: TraceLink[] = []
  for (const p of parents) {
    const from = spanService.get(p.parent)
    if (!from || from === p.service) continue
    const key = `${from}>${p.service}`
    if (!seen.has(key)) { seen.add(key); links.push({ from, to: p.service }) }
  }
  return links
}
