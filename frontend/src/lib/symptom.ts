/**
 * Metric-only cases: describe the symptom series and rank which components changed most. The rule mirrors the investigator's
 * `rank_metric_changes` tool (baseline = median of the first third of the points, changed at 1.25x or more), so the page and the
 * investigator talk about the same numbers. Uses stored metric points only; no labels.
 */
import type { TimeSeries } from './api'

export type Pt = { t: number; v: number }
export type SeriesChange = {
  service: string; metric: string; points: Pt[]; baseline: number; peak: number; peakAt: number; ratio: number; dir: 'up' | 'down'
  /** First and last point that moved 25% or more from the baseline, in ms. null when nothing moved that much. */
  dev: { from: number; to: number } | null; onset: number | null
}
const CHANGE = 1.25
export type MetricKind = 'latency' | 'errors' | 'availability' | 'cpu' | 'memory' | 'disk' | 'count' | 'other'
/** What a series measures, from its name. Mirrors backend/app/investigator/metric_analysis.py so the page and the investigator rank the same way. */
export function metricKind(metric: string): MetricKind {
  const m = metric.toLowerCase()
  if (m.startsWith('latency') || m.startsWith('duration') || m.includes('latency') || m.includes('response_time')) return 'latency'
  if (m.includes('error') || m.includes('fail')) return 'errors'
  if (m.includes('availab') || m.includes('success') || m.includes('uptime')) return 'availability'
  if (m.startsWith('cpu')) return 'cpu'
  if (m.startsWith('mem') || m.includes('memory') || m.includes('rss')) return 'memory'
  if (m.includes('disk')) return 'disk'
  if (['request', 'count', 'rps', 'throughput', 'workload', 'socket', 'connection'].some(w => m.includes(w))) return 'count'
  return 'other'
}
/** What the series measures, in words a person uses: latency, errors, availability, request count, CPU, memory. Never "resource pressure" (that is for CPU, memory and disk together). */
export function metricWord(metric: string): string {
  const k = metricKind(metric), m = metric.toLowerCase()
  if (k === 'count') return ['request', 'workload', 'rps', 'throughput'].some(w => m.includes(w)) ? 'request count' : 'connection count'
  return ({ latency: 'latency', errors: 'errors', availability: 'availability', cpu: 'CPU', memory: 'memory', disk: 'disk activity' } as Record<string, string>)[k] ?? metric.split('.')[0].replace(/_/g, ' ')
}
/** Latency, errors, availability, CPU and memory say how a component is doing; request counts and other volumes move with traffic. */
export const isSignal = (metric: string) => ['latency', 'errors', 'availability', 'cpu', 'memory'].includes(metricKind(metric))
/** The smallest value that means anything for this kind of metric: a count under 20, a latency under 10 ms, CPU under 1, memory under 10 MB. null when any value does. */
export function minLevel(metric: string): number | null {
  const k = metricKind(metric), m = metric.toLowerCase()
  if (k === 'count') return 20
  if (k === 'latency') return m.endsWith('_ms') || m.endsWith('.ms') || m.includes('_ms_') ? 10 : 0.01
  if (k === 'cpu') return 1
  if (k === 'memory') return m.endsWith('_mb') || m.endsWith('.mb') || m.includes('_mb_') ? 10 : m.includes('pct') || m.includes('percent') ? 1 : 10_000_000
  if (k === 'disk') return 100_000
  return null
}
/** Both the usual level and the peak are below the smallest amount that means anything for this kind of metric. */
export const isTiny = (metric: string, baseline: number, peak: number) => { const f = minLevel(metric); return f != null && Math.max(Math.abs(baseline), Math.abs(peak)) < f }
/** It moved the good way: latency, errors, CPU or memory went down, or availability went up. A change, but not trouble. */
export function isImproving(metric: string, dir: string): boolean {
  const k = metricKind(metric)
  return (['latency', 'errors', 'cpu', 'memory'].includes(k) && dir === 'down') || (k === 'availability' && dir === 'up')
}
/** The ranking the investigator's tool uses: changes for the worse first, then latency, errors, availability, CPU and memory before other readings, then the earliest onset, then the biggest change. */
export function rankOrder(a: { metric: string; dir: string; onset: number | null; factor: number; name: string }, b: typeof a): number {
  return Number(isImproving(a.metric, a.dir)) - Number(isImproving(b.metric, b.dir)) || Number(!isSignal(a.metric)) - Number(!isSignal(b.metric))
    || (a.onset ?? Infinity) - (b.onset ?? Infinity) || Math.round(b.factor * 100) - Math.round(a.factor * 100) || a.name.localeCompare(b.name)
}
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0 }

export function analyseSeries(service: string, metric: string, raw: { at: string; value: number }[]): SeriesChange | null {
  const points = raw.map(p => ({ t: Date.parse(p.at), v: p.value })).filter(p => Number.isFinite(p.t)).sort((a, b) => a.t - b.t)
  if (points.length < 3) return null
  const maxAbs = Math.max(...points.map(p => Math.abs(p.v)))
  const floor = maxAbs * 0.01 || 1e-9 // zero baselines are replaced by 1% of the largest value so ratios stay finite
  const baseline = median(points.slice(0, Math.max(1, Math.floor(points.length / 3))).map(p => p.v))
  const b = Math.max(Math.abs(baseline), floor)
  let peak = points[0], dir: 'up' | 'down' = 'up', best = 1
  for (const p of points) { const r = Math.max(Math.max(Math.abs(p.v), floor) / b, b / Math.max(Math.abs(p.v), floor)); if (r > best) { best = r; peak = p; dir = Math.abs(p.v) >= b ? 'up' : 'down' } }
  const moved = points.filter(p => { const r = Math.max(Math.abs(p.v), floor) / b; return r >= CHANGE || r <= 1 / CHANGE })
  return { service, metric, points, baseline, peak: peak.v, peakAt: peak.t, ratio: best, dir,
    dev: moved.length ? { from: moved[0].t, to: moved[moved.length - 1].t } : null, onset: moved.length ? moved[0].t : null }
}

/** A series that really changed: it moved 25% or more, and it is not too small to mean anything for its kind of metric. */
export const hasChanged = (a: SeriesChange | null): a is SeriesChange => !!a && a.ratio >= CHANGE && !isTiny(a.metric, a.baseline, a.peak)
/** Components ranked like the investigator's tool: changes for the worse first, then latency, errors, availability, CPU and memory, then the earliest onset, then the biggest change. */
export function rankChanges(ts: TimeSeries | null, opts: { metricPrefix?: string; limit?: number; exclude?: string[] } = {}): SeriesChange[] {
  if (!ts) return []
  const out: SeriesChange[] = []
  for (const m of ts.metrics) {
    if (opts.metricPrefix && !m.metric.startsWith(opts.metricPrefix)) continue
    const a = analyseSeries(m.service, m.metric, m.points)
    if (hasChanged(a)) out.push(a)
  }
  const key = (s: SeriesChange) => ({ metric: s.metric, dir: s.dir, onset: s.onset, factor: s.ratio, name: `${s.service}/${s.metric}` })
  out.sort((x, y) => rankOrder(key(x), key(y)))
  const seen = new Set(opts.exclude ?? []), top: SeriesChange[] = []
  for (const r of out) { if (seen.has(r.service)) continue; seen.add(r.service); top.push(r); if (top.length >= (opts.limit ?? 3)) break }
  return top
}

/** Unit guess by metric family. The datasets do not state units: latency is read as seconds (CloudWatch/X-Ray convention). */
export function unitOf(metric: string): 'seconds' | 'percent' | 'count' | 'other' {
  const m = metric.toLowerCase()
  return m.startsWith('latency') ? 'seconds' : m.startsWith('availability') ? 'percent' : m.startsWith('requests') ? 'count' : 'other'
}
export function fmtValue(metric: string, v: number): string {
  switch (unitOf(metric)) {
    case 'seconds': return v >= 1 ? `${v.toFixed(v >= 10 ? 0 : 1)} s` : `${Math.round(v * 1000)} ms`
    case 'percent': return `${Number.isInteger(v) ? v : v.toFixed(1)}%`
    case 'count': return Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : `${Number.isInteger(v) ? v : v.toFixed(1)}`
    default: return Number.isInteger(v) ? String(v) : v.toFixed(2)
  }
}
/** Two significant figures: 3.7, 12, 120. */
export function sig2(x: number): number {
  if (!Number.isFinite(x) || x === 0) return 0
  return Number(x.toPrecision(2))  // toPrecision, not a multiply, so 1.4 stays 1.4 and never prints as 1.4000000000000001
}
/** A ratio to two significant figures ("3.7×", "12×"). A ratio near zero is words, never "0×". */
export const fmtRatio = (r: number) => (r < 0.05 ? 'almost zero' : `${String(sig2(r))}×`)
/** How a series moved, in plain words: "rose 3.7×", "fell by 57%", "dropped to almost zero (−100%)". */
export function fmtChange(ratio: number, dir: 'up' | 'down' | string): string {
  if (dir === 'down' || ratio < 1) {
    if (ratio < 0.05) return 'dropped to almost zero (−100%)'
    return `fell by ${Math.round((1 - ratio) * 100)}%`
  }
  return `rose ${fmtRatio(ratio)}`
}

/** The series the dataset's alert is about: `<component> <metric> <statistic>`, e.g. "PetSite latency Average". */
export function symptomSeries(ts: TimeSeries | null, node: string, metric: string, agg: string): SeriesChange | null {
  if (!ts) return null
  const mine = ts.metrics.filter(m => m.service === node && m.metric.toLowerCase().startsWith(metric.toLowerCase() + '.'))
  const exact = mine.find(m => m.metric.toLowerCase() === `${metric}.${agg}`.toLowerCase()) ?? mine[0]
  return exact ? analyseSeries(exact.service, exact.metric, exact.points) : null
}
/** "PetSite latency rose 7× for 10 min (peak 1.1 s)", "PetSite availability fell to 99.5%". Falls back to null when the series says nothing clear. */
export function symptomHeadline(metric: string, s: SeriesChange | null, prettyNode: string): string | null {
  if (!s) return null
  const step = s.points.length > 1 ? (s.points[s.points.length - 1].t - s.points[0].t) / (s.points.length - 1) : 300000
  const lasted = s.dev ? `${Math.max(1, Math.round((s.dev.to - s.dev.from + step) / 60000))} min` : null
  const m = metric.toLowerCase()
  if (m === 'availability' && s.dir === 'down') { const low = Math.min(...s.points.map(p => p.v)); return `${prettyNode} availability fell to ${fmtValue('availability', low)}${lasted ? ` for ${lasted}` : ''}` }
  if (s.ratio < CHANGE) return `${prettyNode} ${metric} looked unusual (peak ${fmtValue(s.metric, s.peak)})`
  if (s.dir === 'up') return `${prettyNode} ${metric === 'latency' ? 'latency' : metric} rose ${fmtRatio(s.ratio)}${lasted ? ` for ${lasted}` : ''} (peak ${fmtValue(s.metric, s.peak)})`
  return `${prettyNode} ${metric} fell ${fmtRatio(s.ratio)}${lasted ? ` for ${lasted}` : ''} (low ${fmtValue(s.metric, s.peak)})`
}
