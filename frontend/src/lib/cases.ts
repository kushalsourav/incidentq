/**
 * Case helpers: classify incidents into cases, derive the plain-language symptom, the signal for sparklines and the
 * latest saved outcome. Everything here is computed from API data; nothing is invented.
 */
import { api, type Incident, type Run, type TimeSeries, type EvidencePage } from './api'

export type CaseKind = 'real' | 'training' | 'other'
export const REAL_LABEL = 'Real AWS data (public PetShop dataset)'
export const TRAINING_LABEL = 'Training case'
export const PETSHOP_CITATION = 'Hardt, Orchard, Blöbaum, Kirschbaum, Kasiviswanathan (2024). The PetShop Dataset: Finding Causes of Performance Issues across Microservices. CLeaR 2024, PMLR 236:957-978. CC-BY-4.0.'

export function caseKind(i: Pick<Incident, 'source_kind' | 'provenance'>): CaseKind {
  if (i.source_kind === 'public-dataset' && (i.provenance?.dataset ?? '').toLowerCase().includes('petshop')) return 'real'
  if (i.source_kind === 'controlled-synthetic') return 'training'
  return 'other'
}
/** "High traffic, issue 3": which fault-injection run of the dataset this case is. Empty for other cases. */
export function caseVariant(i: Pick<Incident, 'provenance'>): string {
  const m = /^dataset\/([a-z_]+?)(\d*)\/(?:train|test)\/issue_(\d+)$/.exec(i.provenance?.path ?? '')
  if (!m) return ''
  const name = m[1].replace(/_/g, ' ')
  return `${name[0].toUpperCase()}${name.slice(1)}${m[2] ? ' ' + m[2] : ''}, issue ${m[3]}`
}
/** Short case name for lists built from the stored title (no evidence lookup): "Latency spike on PetSite, High traffic 3, issue 2". */
export function listTitle(i: Pick<Incident, 'title' | 'source_kind' | 'provenance'>): string {
  const m = /:\s*(\S+)\s+(\w+)\s+anomaly$/i.exec(i.title)
  if (caseKind(i as Incident) !== 'real' || !m) return i.title
  const headline = METRIC_WORDS[m[2].toLowerCase()]?.[0] ?? `${m[2]} anomaly`
  return `${headline} on ${prettyComponent(m[1])}, ${caseVariant(i).toLowerCase()}`
}
export const kindLabel = (k: CaseKind) => k === 'real' ? REAL_LABEL : k === 'training' ? TRAINING_LABEL : 'Imported data'

// ---------- outcome of a saved investigation ----------
export type OutcomeKind = 'proven' | 'partly' | 'guessing' | 'insufficient' | 'unscored' | 'pending'
export type Outcome = { kind: OutcomeKind; label: string; score: number | null; run: Run | null }
export const CRITICAL_CODES = ['WRONG_ROOT_CAUSE', 'UNSUPPORTED_DIAGNOSIS', 'INSUFFICIENT_EVIDENCE']
export const PROVEN_MIN = 80

/** Outcome of one saved run, from its stored answer and latest evaluation only. */
export function outcomeOfRun(run: Run | null, capped = false): Outcome {
  if (!run) return { kind: 'pending', label: 'Not yet investigated', score: null, run: null }
  if (!run.answer) {
    const label = run.status === 'limit_reached' ? 'Ran out of steps' : run.status === 'succeeded' ? 'No answer' : 'Run did not finish'
    return { kind: 'unscored', label, score: null, run }
  }
  const ev = run.latest_evaluation
  if (!ev) return { kind: 'unscored', label: 'Not judged yet', score: null, run }
  // Held-out cases withhold failure codes in the read API, but the cap flag stays visible and only a critical failure sets it.
  const critical = capped || ev.failures.some(f => CRITICAL_CODES.includes(f))
  const score = ev.overall_score
  if (critical) return { kind: 'guessing', label: 'Caught guessing', score, run }
  if (ev.verification_status === 'unverified') return { kind: 'unscored', label: 'Not scored', score, run }
  if (score == null) return { kind: 'unscored', label: 'Not scored', score, run }
  if (run.answer.status === 'insufficient_evidence') return { kind: 'insufficient', label: 'Not enough evidence', score, run }
  if (score >= PROVEN_MIN) return { kind: 'proven', label: `Proven ${Math.round(score)}`, score, run }
  return { kind: 'partly', label: `Partly proven ${Math.round(score)}`, score, run }
}
/** The latest saved run that has an answer; otherwise the latest run of any kind. Runs are newest-first by created_at. */
export function pickLatestRun(runs: Run[]): Run | null {
  const sorted = [...runs].sort((a, b) => b.created_at.localeCompare(a.created_at))
  return sorted.find(r => r.answer) ?? sorted[0] ?? null
}
export const outcomeOfRuns = (runs: Run[], capped: Record<string, boolean> = {}) => { const r = pickLatestRun(runs); return outcomeOfRun(r, !!(r && capped[r.id])) }

// ---------- signal and symptom ----------
export type Signal = { values: number[]; label: string }
/** The most telling single series of the incident for a sparkline: errors per minute for logs, otherwise the most changing metric. */
export function caseSignal(ts: TimeSeries | null): Signal {
  if (!ts) return { values: [], label: '' }
  if (ts.metrics.length) {
    let best: { v: number[]; name: string; score: number } | null = null
    for (const m of ts.metrics) {
      const v = m.points.map(p => p.value)
      if (v.length < 3) continue
      const mean = v.reduce((a, x) => a + x, 0) / v.length
      const sd = Math.sqrt(v.reduce((a, x) => a + (x - mean) ** 2, 0) / v.length)
      const score = sd / (Math.abs(mean) + 1e-9)
      if (!best || score > best.score) best = { v, name: `${m.service} ${m.metric}`, score }
    }
    if (best) return { values: best.v, label: best.name }
  }
  const errs = ts.buckets.map(b => b.errors + b.warnings * 0.4)
  if (errs.some(x => x > 0)) return { values: errs, label: 'errors per minute' }
  return { values: ts.buckets.map(b => b.total), label: 'events per minute' }
}
export function servicesOf(ts: TimeSeries | null, extra: string[] = []): string[] {
  const set = new Set<string>(extra)
  ts?.services.forEach(s => set.add(s.service))
  ts?.metrics.forEach(m => set.add(m.service))
  return [...set].sort()
}
const METRIC_WORDS: Record<string, [string, string]> = {
  latency: ['Latency spike', 'Slow responses'], requests: ['Traffic drop', 'Requests are not getting through'], availability: ['Availability drop', 'Service unavailable'],
}
/** Plain-language symptom for a PetShop case from the dataset's observed symptom row ("<node> <metric> <agg> anomalous"); never uses label text. */
export function petshopSymptom(alertMessage: string | null | undefined): { text: string; node: string } | null {
  const m = /Observed symptom \(dataset target\):\s*(\S+)\s+(\w+)\s+(\S+)\s+anomalous/i.exec(alertMessage ?? '')
  if (!m) return null
  const [, node, metric] = m
  const [headline] = METRIC_WORDS[metric.toLowerCase()] ?? [`${metric[0].toUpperCase()}${metric.slice(1)} anomaly`]
  return { text: `${headline} on ${prettyComponent(node)}`, node }
}
/** "petsite_checkout" -> "petsite checkout"; keeps the component recognisable. */
export const prettyComponent = (node: string) => node.replace(/[_-]+/g, ' ')

const jsonCache = new Map<string, Promise<unknown>>()
/** Small GET cache so cards, chapters and the rail share one request per URL during a visit. */
export function cachedGet<T>(path: string): Promise<T> {
  let p = jsonCache.get(path) as Promise<T> | undefined
  if (!p) { p = api<T>(path); jsonCache.set(path, p); p.catch(() => jsonCache.delete(path)) }
  return p
}
const summaryCache = new Map<string, Promise<CaseSummary>>()
export const clearCaseCache = () => { jsonCache.clear(); summaryCache.clear() }

export type CaseSummary = { symptom: string; services: string[]
  /** Components in the data when `services` is shortened to the affected one (metric-only cases). */
  componentCount: number | null; start: string | null; signal: Signal; outcome: Outcome; runs: Run[]
  /** Run ids whose latest evaluation had the critical-failure cap applied. */
  capped: Record<string, boolean> }
/** One summary per incident per visit (shared by the cases grid and the case file). */
export function loadCaseSummary(incident: Incident): Promise<CaseSummary> {
  let p = summaryCache.get(incident.id)
  if (!p) { p = buildCaseSummary(incident); summaryCache.set(incident.id, p); p.catch(() => summaryCache.delete(incident.id)) }
  return p
}
async function buildCaseSummary(incident: Incident): Promise<CaseSummary> {
  const id = encodeURIComponent(incident.id)
  const kind = caseKind(incident)
  const [ts, runs, alert] = await Promise.all([
    cachedGet<TimeSeries>(`/api/incidents/${id}/timeseries`).catch(() => null),
    cachedGet<{ items: Run[] }>(`/api/incidents/${id}/investigations`).then(r => r.items).catch(() => [] as Run[]),
    kind === 'real' ? cachedGet<EvidencePage>(`/api/incidents/${id}/evidence?query=${encodeURIComponent('Observed symptom')}&limit=1`).then(r => r.items[0]?.message ?? null).catch(() => null) : Promise.resolve(null),
  ])
  const capped: Record<string, boolean> = {}
  await Promise.all(runs.filter(r => r.answer && r.latest_evaluation?.overall_score != null && r.latest_evaluation.overall_score <= 40).map(async r => {
    const evs = await cachedGet<{ items: { created_at: string; score_cap_applied: boolean }[] }>(`/api/investigations/${encodeURIComponent(r.id)}/evaluations`).then(x => x.items).catch(() => [])
    const latest = [...evs].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
    if (latest?.score_cap_applied) capped[r.id] = true
  }))
  const ps = kind === 'real' ? petshopSymptom(alert) : null
  const symptom = ps?.text ?? incident.title
  const all = servicesOf(ts)
  return { symptom, services: ps ? [ps.node] : all, componentCount: ps ? all.length : null, start: ts?.start ?? incident.created_at, signal: caseSignal(ts), outcome: outcomeOfRuns(runs, capped), runs, capped }
}
