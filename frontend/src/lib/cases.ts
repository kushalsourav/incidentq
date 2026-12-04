/**
 * Case helpers: classify incidents into cases, derive the plain-language symptom, the signal for sparklines and the
 * latest saved outcome. Everything here is computed from API data; nothing is invented.
 */
import { api, type Evaluation, type Evidence, type Incident, type Run, type TimeSeries, type EvidencePage } from './api'
import { classifyRun, type Outcome } from './outcome'
import { analyseSeries, metricWord, symptomHeadline, symptomSeries } from './symptom'

export type CaseKind = 'real' | 'training' | 'other'
export const REAL_LABEL = 'Real AWS data (public PetShop dataset)'
export const TRAINING_LABEL = 'Training case'
export const PETSHOP_CITATION = 'Hardt, Orchard, Blöbaum, Kirschbaum, Kasiviswanathan (2024). The PetShop Dataset: Finding Causes of Performance Issues across Microservices. CLeaR 2024, PMLR 236:957-978. CC-BY-4.0.'

export function caseKind(i: Pick<Incident, 'source_kind' | 'provenance'>): CaseKind {
  if (i.source_kind === 'public-dataset' && ['petshop', 'rcaeval'].some(d => (i.provenance?.dataset ?? '').toLowerCase().includes(d))) return 'real'  // public metric data with an alert; datasetInfo says which dataset
  if (i.source_kind === 'controlled-synthetic') return 'training'
  return 'other'
}
export type DatasetKey = 'petshop' | 'rcaeval' | 'loghub' | 'example' | 'upload' | 'outage'
/** Which dataset an incident comes from, read from its own provenance (a live copy keeps its source's). */
export function datasetKey(i: Pick<Incident, 'source_kind' | 'provenance'>): DatasetKey {
  if (i.source_kind === 'controlled-synthetic') return 'example'
  if (i.source_kind === 'public-report') return 'outage'
  const d = (i.provenance?.dataset ?? '').toLowerCase()
  if (i.source_kind === 'public-dataset') return d.includes('rcaeval') ? 'rcaeval' : d.includes('loghub') ? 'loghub' : 'petshop'
  return 'upload'
}
export type DatasetInfo = {
  key: DatasetKey
  /** The chip: where this data comes from, with its licence. */
  chip: string
  /** The full reference, or null for data that has none. */
  citation: string | null
  /** The data's name inside a sentence ("the PetShop dataset"). */
  name: string
  /** Why the shaded band on a chart is where it is, or null when the case has no recorded alert time. */
  bandNote: string | null
  /** Where the service map comes from, or null when the case has none. */
  mapNote: string | null
}
const CITATIONS = {
  rcaeval: 'Pham, Zhang, Ha, Salim, Zhang (2025). RCAEval: A Benchmark for Root Cause Analysis of Microservice Systems with Telemetry Data. WWW 2025 Companion. CC BY 4.0.',
  loghub: 'Zhu, He, He, Liu, Lyu (2023). Loghub: A Large Collection of System Log Datasets for AI-driven Log Analytics. ISSRE 2023. Free for research and academic use.',
}
/** The provenance of an incident, in words, from the incident's own dataset: chip, reference, and the notes that belong to that dataset only. */
export function datasetInfo(i: Pick<Incident, 'source_kind' | 'provenance'>): DatasetInfo {
  const key = datasetKey(i)
  const prov = i.provenance
  const cited = Array.isArray(prov?.citation) ? prov?.citation[0] : prov?.citation
  const arch = prov?.architecture?.source ? prov.architecture.source.replace('https://github.com/', '') : null
  switch (key) {
    case 'petshop': return { key, chip: REAL_LABEL, citation: PETSHOP_CITATION, name: 'the PetShop dataset', bandNote: 'The shaded band is the dataset\'s own anomaly time.', mapNote: 'The service map is the dataset\'s own recorded dependency graph.' }
    case 'rcaeval': return { key, chip: 'RCAEval (Pham et al., WWW 2025), CC BY 4.0', citation: CITATIONS.rcaeval, name: 'RCAEval', bandNote: 'The shaded band is when the alert fired: a few readings after the fault was started, as the dataset records it.',
      mapNote: `The service map is ${prov?.system ?? 'the system'}'s published architecture${arch ? ` (${arch})` : ''}; RCAEval does not ship one.` }
    case 'loghub': return { key, chip: 'LogHub (Zhu et al., ISSRE 2023), free for research and academic use', citation: typeof cited === 'string' && cited ? cited : CITATIONS.loghub, name: 'LogHub', bandNote: null, mapNote: null }
    case 'example': return { key, chip: TRAINING_LABEL, citation: null, name: 'this training case', bandNote: null, mapNote: null }
    case 'outage': return { key, chip: 'Public outage', citation: null, name: 'the provider\'s updates', bandNote: null, mapNote: null }
    default: return { key, chip: 'Your own system', citation: null, name: 'your data', bandNote: null, mapNote: null }
  }
}
/** How often a case's metrics were read, from the data itself: "about 12 seconds apart" / "5 minutes apart". null when no series has three readings. */
export function readingGap(ts: TimeSeries | null): { gapMs: number; readings: number; text: string } | null {
  let best: { at: string }[] | null = null
  for (const m of ts?.metrics ?? []) if (m.points.length >= 3 && (!best || m.points.length > best.length)) best = m.points
  if (!best) return null
  const t = best.map(p => Date.parse(p.at)).filter(Number.isFinite).sort((a, b) => a - b)
  if (t.length < 3) return null
  const gaps = t.slice(1).map((x, k) => x - t[k]).filter(g => g > 0).sort((a, b) => a - b)
  const gapMs = gaps[Math.floor(gaps.length / 2)] ?? 0
  if (!gapMs) return null
  return { gapMs, readings: t.length, text: fmtGap(gapMs) }
}
/** "12 seconds", "1 minute", "5 minutes". */
export function fmtGap(ms: number): string {
  const s = Math.round(ms / 1000)
  return s < 90 ? `${s} second${s === 1 ? '' : 's'}` : s % 60 === 0 ? `${s / 60} minute${s === 60 ? '' : 's'}` : `${Math.round(s / 60)} minutes`
}
/** "High traffic, issue 3": which fault-injection run of the dataset this case is. Empty for other cases. */
export function caseVariant(i: Pick<Incident, 'provenance'>): string {
  const m = /^dataset\/([a-z_]+?)(\d*)\/(?:train|test)\/issue_(\d+)$/.exec(i.provenance?.path ?? '')
  if (!m) return ''
  const name = m[1].replace(/_/g, ' ')
  return `${name[0].toUpperCase()}${name.slice(1)}${m[2] ? ' ' + m[2] : ''}, issue ${m[3]}`
}
/** Short case name for lists built from the stored title (no evidence lookup): "Latency spike on PetSite, High traffic 3, issue 2". */
const pageWord = metricWord
/** "PetSite latency went abnormal at 12:20 UTC": the page of a streamed case, in neutral words. */
export function pageTitle(page: { service: string; metric: string; at: string | null }): string {
  return `${prettyComponent(page.service)} ${pageWord(page.metric)} went abnormal${page.at ? ` at ${page.at.slice(11, 16)} UTC` : ''}`
}
export function listTitle(i: Pick<Incident, 'title' | 'source_kind' | 'provenance'>): string {
  if (i.provenance?.page) return pageTitle(i.provenance.page)
  const raw = /^([\w.]+) (?:rose|fell) .* in (\S+)$/.exec(i.title)  // a streamed case saved before the page was recorded: the detector's own sentence, made neutral
  if (raw && i.provenance?.live_replay) return `${prettyComponent(raw[2])} ${pageWord(raw[1])} went abnormal`
  const m = /:\s*(\S+)\s+(\w+)\s+anomaly$/i.exec(i.title)
  if (caseKind(i as Incident) !== 'real' || !m) return i.title
  const headline = METRIC_WORDS[m[2].toLowerCase()]?.[0] ?? `${m[2]} anomaly`
  return `${headline} on ${prettyComponent(m[1])}, ${caseVariant(i).toLowerCase()}`
}
export const kindLabel = (k: CaseKind, i?: Pick<Incident, 'source_kind' | 'provenance'>) => i ? datasetInfo(i).chip : k === 'real' ? REAL_LABEL : k === 'training' ? TRAINING_LABEL : 'Your own system'

// ---------- outcome of a saved investigation (see ./outcome) ----------
export { classifyRun, classifyBenchmarkCase, isGood, moveOf, OUTCOME_WORDS, CRITICAL_CODES, type Outcome, type OutcomeKind } from './outcome'
const FINISHED = ['succeeded', 'failed', 'timed_out', 'limit_reached', 'cancelled']
/** The newest finished run of the incident, including runs made by live replays of it; a run still queued or running is not shown until it ends. The Incidents list and the incident page both use this, so they show the same verdict. */
export function pickLatestRun(runs: Run[]): Run | null {
  const sorted = [...runs].sort((a, b) => (b.finished_at ?? b.created_at).localeCompare(a.finished_at ?? a.created_at))
  return sorted.find(r => FINISHED.includes(r.status)) ?? sorted[0] ?? null
}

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
export function petshopSymptom(alertMessage: string | null | undefined): { text: string; node: string; metric: string; agg: string } | null {
  const m = /Observed symptom \(dataset target\):\s*(\S+)\s+(\w+)\s+(\S+)\s+anomalous/i.exec(alertMessage ?? '')
  if (!m) return null
  const [, node, metric, agg] = m
  const [headline] = METRIC_WORDS[metric.toLowerCase()] ?? [`${metric[0].toUpperCase()}${metric.slice(1)} anomaly`]
  return { text: `${headline} on ${prettyComponent(node)}`, node, metric: metric.toLowerCase(), agg }
}
/** "petsite_checkout" -> "petsite checkout"; keeps the component recognisable. */
const ROLE_WORDS: Record<string, string> = { 'ECS::Container': 'container', 'ECS::Fargate': 'ECS service', 'Lambda::Function': 'function', 'ApiGateway::Stage': 'API stage', 'SQS::Queue': 'queue', 'Database::SQL': 'database' }
/** A PetShop component name split into what it is called and what kind of thing it is: "payforadoption_AWS::ECS::Container" is "payforadoption" and "container". */
export function splitComponent(node: string): { base: string; role: string | null } {
  let base = node, role: string | null = null
  const aws = /_(?:AWS::)?([A-Za-z]+::[A-Za-z]+(?:::[A-Za-z]+)?)$/.exec(node)
  const plain = /_(client|remote)$/.exec(node)
  if (aws) { base = node.slice(0, aws.index); role = ROLE_WORDS[aws[1]] ?? aws[1].split('::').pop()!.toLowerCase() }
  else if (plain) { base = node.slice(0, plain.index); role = plain[1] }
  base = base.replace(/^https?:\/\//, '').split('/').pop() ?? base
  if (/\.[a-z]{2,}/.test(base)) base = base.split('.')[0]  // a host name: keep its first label
  return { base: base.replace(/[_-]+/g, ' ').trim() || node, role }
}
/** "payforadoption container", "PetSite", "petlistadoptions client": the name a person reads. */
export const prettyComponent = (node: string) => { const { base, role } = splitComponent(node); return role && !base.toLowerCase().endsWith(role.toLowerCase()) ? `${base} ${role}` : base }
/** Keeps both ends of a long name ("lambda step pri…Than55 function") so two long names stay different. */
export function shortLabel(text: string, max: number): string {
  if (text.length <= max) return text
  const keep = Math.max(2, max - 1), head = Math.ceil(keep * 0.6)
  return `${text.slice(0, head)}…${text.slice(text.length - (keep - head))}`
}
/** One label per component, at most `max` characters, never the same text for two components (widens the budget, then numbers the rest). The full name goes in a tooltip. */
export function uniqueLabels(names: string[], max: number): Map<string, string> {
  for (let budget = max; budget <= max + 14; budget += 2) {
    const labels = names.map(n => shortLabel(prettyComponent(n), budget))
    if (new Set(labels).size === labels.length) return new Map(names.map((n, i) => [n, labels[i]]))
  }
  const seen = new Map<string, number>()
  return new Map(names.map(n => { const l = shortLabel(prettyComponent(n), max); const k = (seen.get(l) ?? 0) + 1; seen.set(l, k); return [n, k > 1 ? `${l} (${k})` : l] }))
}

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
  /** Full evaluations by run id (at least the run the outcome is based on). */
  evals: Record<string, Evaluation>
  /** Metric-only cases: when the dataset's alert fired, in ms. */
  symptomAt: number | null; symptomNode: string | null; symptomMetric: string | null
  /** The dataset's own alert row for metric-only cases (an evidence row of the case). */
  alertRow: Evidence | null }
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
    kind === 'real' ? cachedGet<EvidencePage>(`/api/incidents/${id}/evidence?query=${encodeURIComponent('Observed symptom')}&limit=1`).then(r => r.items[0] ?? null).catch(() => null) : Promise.resolve(null),
  ])
  const picked = pickLatestRun(runs)
  const evals: Record<string, Evaluation> = {}
  if (picked?.latest_evaluation) {
    const ev = await cachedGet<Evaluation>(`/api/evaluations/${encodeURIComponent(picked.latest_evaluation.id)}`).catch(() => null)
    if (ev) evals[picked.id] = ev
  }
  const page = incident.provenance?.page
  const pagedPoints = page && ts ? ts.metrics.find(m => m.service === page.service && m.metric === page.metric)?.points ?? null : null
  const ps = kind === 'real' ? (page ? { text: pageTitle(page), node: page.service, metric: pageWord(page.metric), agg: '' } : petshopSymptom(alert?.message)) : null
  const series = page ? (pagedPoints ? analyseSeries(page.service, page.metric, pagedPoints) : null) : ps ? symptomSeries(ts, ps.node, ps.metric, ps.agg) : null
  const symptom = (ps ? symptomHeadline(ps.metric, series, prettyComponent(ps.node)) : null) ?? ps?.text ?? (page ? pageTitle(page) : incident.title)
  const all = servicesOf(ts)
  const at = alert ? Date.parse(alert.ts_utc ?? alert.timestamp ?? '') : page?.at ? Date.parse(page.at) : NaN
  return { symptom, services: ps ? [ps.node] : all, componentCount: ps ? all.length : null, start: ts?.data_start ?? ts?.start ?? null, signal: pagedPoints && pagedPoints.length >= 2 ? { values: [...pagedPoints].sort((a, b) => a.at.localeCompare(b.at)).map(p => p.value), label: `${prettyComponent(page!.service)} ${pageWord(page!.metric)}` } : caseSignal(ts),
    outcome: classifyRun(picked, picked ? evals[picked.id] ?? null : null), runs, evals, symptomAt: Number.isFinite(at) ? at : null, symptomNode: ps?.node ?? null, symptomMetric: ps?.metric ?? null, alertRow: alert ?? null }
}
