/**
 * What a first-time viewer needs from a saved investigation: what the agent is doing and why (NOW), what it found (FOUND), and who it suspects
 * so far (SUSPECTS). Everything is derived from the stored tool name, arguments and result, in the browser, with fixed rules. Nothing is invented
 * and no model is called. A suspect is a component whose own metric changed (the agent's evidence), ranked by how much; it is not a verdict.
 */
import { prettyComponent, petshopSymptom } from './cases'
import { fmtClock, plural } from './fmt'
import type { Replay, ReplayStep } from './replay'
import { fmtChange, fmtValue, isImproving, isSignal, isTiny, metricWord, rankOrder } from './symptom'
export type Spark = { before: number; during: number; metric: string; series?: number[]; peakIndex?: number; onsetIndex?: number }
export type FoundItem = { id: string; label: string }
export type Found = { line: string; items: FoundItem[]; spark?: Spark }
export type CompStatus = 'changed' | 'normal' | 'opened'
export type Opened = { name: string; status: CompStatus; step: number; factor: number | null; direction: 'up' | 'down' | null; metric: string | null; onsetMs: number | null; ratio: number | null }
export type Suspect = { name: string; score: number; reason: string; factor: number | null; order: Parameters<typeof rankOrder>[0] }
export type Story = {
  opened: Map<string, Opened>
  /** Connections the agent looked up: [from, to] as the dataset records them (from calls to). */
  followed: [string, string][]
  /** Components the agent has asked about that the symptom service depends on. */
  dependsOn: Set<string>
  suspects: Suspect[]
  ruledOut: string[]
  evidenceRead: number
  universe: number | null
  at: ReplayStep | null
}
const CHANGED = 1.5
const factorOf = (ratio: number) => (ratio > 0 ? Math.max(ratio, 1 / ratio) : Infinity)
/** Latency, errors, availability, CPU and memory say how well a component is doing; request counts move with traffic and say nothing about health. */
export const isDecisive = isSignal
/** A change for the worse: latency or errors going up, availability or success going down. A latency that fell is a change, but not a symptom. */
export const isWorse = (metric: string, direction: unknown) => { const m = metric.toLowerCase(); return m.includes('availab') || m.includes('success') ? direction === 'down' : direction !== 'down' }
const rowsOf = (r: Record<string, unknown>): Record<string, unknown>[] => (Array.isArray(r.rows) ? r.rows : []) as Record<string, unknown>[]
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const clock = (iso: string | null | undefined) => (iso ? `${fmtClock(iso)} UTC` : null)
/** The dataset's alert line in plain words. The stored text names the dataset's own target; to a viewer it is simply the alert. */
export function plainMessage(message: string, timestamp?: string | null): string {
  const s = petshopSymptom(message)
  if (s) return `The alert: ${prettyComponent(s.node)} ${s.metric} went abnormal${timestamp ? ` at ${clock(timestamp)}` : ''}`
  return message.replace(/\s*\(dataset target\)/i, '')
}
const short = (t: string, n = 120) => (t.length > n ? t.slice(0, n - 1) + '…' : t)
// ---------------------------------------------------------------- NOW: what the agent is doing, and why
export function narrateNow(step: ReplayStep, universe: number | null): string {
  const a = step.args
  const name = (v: unknown) => (typeof v === 'string' ? prettyComponent(v) : 'one component')
  switch (step.tool) {
    case 'list_services': return `Taking stock of which${universe ? ` of the ${universe}` : ''} components and services are involved.`
    case 'service_summary': return `Getting a first look at ${name(a.service)}: how many events it has and whether any are warnings or errors.`
    case 'search_evidence': {
      const where = typeof a.service === 'string' ? `in ${name(a.service)}` : 'across all services'
      const LEVELS: Record<string, string> = { warn: 'warnings', warning: 'warnings', error: 'errors', fatal: 'fatal errors', info: 'info messages', debug: 'debug messages' }
      const level = typeof a.level === 'string' && a.level ? (LEVELS[a.level.toLowerCase()] ?? `${a.level.toLowerCase()} messages`) : 'records'
      const q = typeof a.query === 'string' && a.query ? ` mentioning \u201c${a.query}\u201d` : ''
      return `Looking ${where} for ${level}${q}, to see where something went wrong.`
    }
    case 'get_evidence': { const svc = step.rows[0]?.service; return `Reading one record closely${svc ? ` from ${name(svc)}` : ''}, to see exactly what it says.` }
    case 'rank_metric_changes': {
      const n = num(step.result.series_compared)
      const prefix = typeof a.metric_prefix === 'string' && a.metric_prefix ? ` (${a.metric_prefix} only)` : ''
      return `Checking which of the ${n ?? 'metric'} metric series changed most when the alert fired${prefix}.`
    }
    case 'compare_windows': return `Comparing ${name(a.component)}${typeof a.metric === 'string' && a.metric ? ` ${a.metric}` : ''} before and during the incident, to see whether it really changed.`
    case 'component_neighbors': return `Checking what ${name(a.component)} connects to, to see which components could be involved.`
    default: return 'Taking one more look at the data.'
  }
}
// ---------------------------------------------------------------- FOUND: the result, in one line
/** A row of a metric tool result, for the one ranking the whole page uses (the investigator's own rule: worse before better, latency, errors, availability, CPU and memory before other readings, earliest onset, biggest change). */
const rankable = (r: Record<string, unknown>) => ({ metric: String(r.metric ?? ''), dir: String(r.direction ?? 'up'), onset: str(r.onset) ? Date.parse(str(r.onset)!) : null, factor: factorOf(Number(r.ratio)), name: `${r.component}/${r.metric}` })
/** A change that means something: it has a ratio, and the usual level and the peak are not both too small for that kind of metric. */
const meaningful = (r: Record<string, unknown>) => num(r.ratio) != null && !(num(r.baseline) != null && num(r.peak) != null && isTiny(String(r.metric ?? ''), num(r.baseline)!, num(r.peak)!))
const byRank = (rows: Record<string, unknown>[]) => rows.filter(meaningful).sort((a, b) => rankOrder(rankable(a), rankable(b)))
function bestRow(rows: Record<string, unknown>[]): Record<string, unknown> | null { return byRank(rows)[0] ?? null }
function sparkOf(r: Record<string, unknown>): Spark | undefined {
  const base = num(r.baseline), peak = num(r.peak)
  if (base == null || peak == null) return undefined
  const values = (Array.isArray(r.values) ? r.values : []) as Record<string, unknown>[]
  const series = values.map(v => num(v.value)).filter((v): v is number => v != null)
  const onset = str(r.onset), peakAt = str(r.peak_at)
  const index = (iso: string | null) => { const i = iso ? values.findIndex(v => v.timestamp === iso) : -1; return i >= 0 ? i : undefined }
  return { before: base, during: peak, metric: String(r.metric ?? ''), series: series.length > 1 ? series : undefined, onsetIndex: index(onset), peakIndex: index(peakAt) }
}
export function foundOf(step: ReplayStep): Found {
  const r = step.result
  const ids = step.readIds
  const withLabels = (labels: (string | null)[]): FoundItem[] => ids.map((id, i) => ({ id, label: labels[i] ?? 'Evidence read' }))
  if (step.error) return { line: `That did not work: ${short(step.error, 100)}`, items: [] }
  switch (step.tool) {
    case 'list_services': {
      const list = (Array.isArray(r.services) ? r.services : []) as Record<string, unknown>[]
      return { line: `${plural(list.length, 'component')} reported.`, items: [] }
    }
    case 'service_summary': {
      const lv = (r.levels && typeof r.levels === 'object' ? r.levels : {}) as Record<string, number>
      const bad = (lv.ERROR ?? 0) + (lv.FATAL ?? 0), warn = lv.WARN ?? 0
      const extra = [warn ? plural(warn, 'warning') : '', bad ? plural(bad, 'error') : ''].filter(Boolean).join(', ')
      return { line: `${prettyComponent(String(r.service ?? step.args.service ?? 'It'))} has ${plural(num(r.events) ?? 0, 'event')}${extra ? `, including ${extra}` : ', none of them a warning or an error'}.`, items: [] }
    }
    case 'search_evidence': {
      const n = num(r.count) ?? step.rows.length
      const first = step.rows[0]
      const line = n === 0 ? 'Nothing matched.' : n === 1 && first?.message ? short(plainMessage(first.message, first.timestamp)) : `${plural(n, 'matching record')}${first?.service ? `, the first from ${prettyComponent(first.service)}` : ''}.`
      return { line, items: withLabels(step.rows.map(x => `${prettyComponent(x.service ?? 'unknown')} · ${clock(x.timestamp) ?? 'no time'} · ${short(plainMessage(x.message ?? '', x.timestamp), 80)}`)) }
    }
    case 'get_evidence': {
      const row = step.rows[0]
      return { line: row?.message ? short(plainMessage(row.message, row.timestamp), 160) : 'That record was not found.', items: withLabels(step.rows.map(x => `${prettyComponent(x.service ?? 'unknown')} · ${clock(x.timestamp) ?? 'no time'}`)) }
    }
    case 'rank_metric_changes': {
      const rows = rowsOf(r)
      const top = bestRow(rows)
      if (!top) return { line: typeof r.note === 'string' && r.note ? r.note : 'None of the metric series changed clearly.', items: [] }
      const ratio = Number(top.ratio), dir = String(top.direction ?? 'up')
      const others = new Set(rows.filter(x => meaningful(x) && factorOf(Number(x.ratio)) >= CHANGED && isSignal(String(x.metric ?? '')) && !isImproving(String(x.metric ?? ''), String(x.direction ?? 'up')) && x.component !== top.component).map(x => String(x.component))).size
      const from = clock(str(top.onset))
      const items = byRank(rows).slice(0, 8).map(x => ({ id: String(x.peak_evidence_id ?? x.onset_evidence_id ?? ''), label: `${prettyComponent(String(x.component))} ${metricWord(String(x.metric ?? ''))} ${fmtChange(Number(x.ratio), String(x.direction ?? 'up'))}` })).filter(i => i.id)
      return { line: `${prettyComponent(String(top.component))} ${metricWord(String(top.metric ?? ''))} ${fmtChange(ratio, dir)}${from ? ` from ${from}` : ''}${others ? `; ${plural(others, 'other component')} changed too` : ''}.`, items, spark: sparkOf(top) }
    }
    case 'compare_windows': {
      const rows = rowsOf(r)
      const changed = rows.filter(x => x.changed === true && meaningful(x))
      const top = bestRow(changed.length ? changed : rows)
      const comp = prettyComponent(String(step.args.component ?? top?.component ?? 'It'))
      if (!top || !changed.length) return { line: `${comp}: no clear change.`, items: [], spark: top ? sparkOf(top) : undefined }
      const unit = String(top.metric ?? '')
      const base = num(top.baseline), peak = num(top.peak), ratio = Number(top.ratio), from = clock(str(top.onset))
      const values = base != null && peak != null ? `${fmtValue(unit, base)} → ${fmtValue(unit, peak)}, ` : ''
      const items = ((Array.isArray(top.values) ? top.values : []) as Record<string, unknown>[]).map(v => ({ id: String(v.evidence_id ?? ''), label: `${comp} ${metricWord(unit)} at ${clock(str(v.timestamp)) ?? 'unknown time'}: ${fmtValue(unit, Number(v.value))}` })).filter(i => i.id)
      return { line: `${comp} ${metricWord(unit)}: ${values}${fmtChange(ratio, String(top.direction ?? 'up'))}${from ? ` from ${from}` : ''}.`, items, spark: sparkOf(top) }
    }
    case 'component_neighbors': {
      const down = (Array.isArray(r.downstream) ? r.downstream : []) as string[], up = (Array.isArray(r.upstream) ? r.upstream : []) as string[]
      const comp = prettyComponent(String(r.component ?? step.args.component ?? 'It'))
      const names = (l: string[]) => l.slice(0, 3).map(prettyComponent).join(', ') + (l.length > 3 ? ` and ${l.length - 3} more` : '')
      const parts = [down.length ? `${comp} depends on ${plural(down.length, 'component')}` : `${comp} depends on nothing recorded`, up.length ? `${names(up)} ${up.length === 1 ? 'depends' : 'depend'} on it` : 'nothing recorded depends on it']
      return { line: `${parts.join('; ')}.`, items: [] }
    }
    default: return { line: step.line, items: [] }
  }
}
// ---------------------------------------------------------------- the story so far
const named = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
/** All components the whole run opened, in the order it opened them (for a stable map layout). */
export function allOpened(replay: Replay, symptom: string | null): string[] {
  return [...storyAt(replay, replay.steps.length, symptom).opened.keys()]
}
export function storyAt(replay: Replay, pos: number, symptom: string | null): Story {
  const opened = new Map<string, Opened>()
  const followed: [string, string][] = []
  const dependsOn = new Set<string>()
  const ruled = new Set<string>()
  const read = new Set<string>()
  let universe: number | null = null
  const open = (name: string | null, step: number, patch: Partial<Opened> = {}) => {
    if (!name) return
    const cur = opened.get(name) ?? { name, status: 'opened' as CompStatus, step, factor: null, direction: null, metric: null, onsetMs: null, ratio: null }
    // a measured status is never replaced by a plain "opened"; a later measurement replaces an earlier one
    opened.set(name, { ...cur, ...patch, status: patch.status && patch.status !== 'opened' ? patch.status : cur.status })
  }
  const measure = (name: string, step: number, row: Record<string, unknown>) => {
    const ratio = num(row.ratio)
    if (ratio == null) { open(name, step); return }
    const factor = factorOf(ratio)
    const onset = str(row.onset)
    open(name, step, { status: factor >= CHANGED && isSignal(String(row.metric ?? '')) && !isImproving(String(row.metric ?? ''), String(row.direction ?? (ratio >= 1 ? 'up' : 'down'))) ? 'changed' : 'normal', factor, ratio, direction: String(row.direction ?? (ratio >= 1 ? 'up' : 'down')) as 'up' | 'down', metric: String(row.metric ?? ''), onsetMs: onset ? Date.parse(onset) : null })
  }
  if (symptom) open(symptom, -1)
  replay.steps.slice(0, pos).forEach((step, i) => {
    step.readIds.forEach(id => read.add(id))
    const r = step.result
    switch (step.tool) {
      case 'list_services': universe = Array.isArray(r.services) ? r.services.length : universe; break
      case 'service_summary': open(named(step.args.service), i); break
      case 'get_evidence': step.rows.forEach(x => open(x.service && x.service !== 'unknown' ? x.service : null, i)); break
      case 'search_evidence': {
        // a search names a component, or it returns rows from the few that matter; a broad search that returns rows from many components does not open them all
        const named_ = named(step.args.service)
        if (named_) { open(named_, i); break }
        const svcs = [...new Set(step.rows.map(x => (x.service && x.service !== 'unknown' ? x.service : null)).filter((x): x is string => !!x))]
        if (svcs.length <= 2) svcs.forEach(s => open(s, i))
        break
      }
      case 'rank_metric_changes': {
        // the components the ranking put on top (one row per component, the biggest change first): they are opened here, with what the ranking measured
        const seen = new Set<string>()
        for (const row of byRank(rowsOf(r).filter(x => isSignal(String(x.metric ?? '')) && isWorse(String(x.metric ?? ''), x.direction)))) {
          const c = named(row.component)
          if (!c || seen.has(c) || seen.size >= 4) continue
          seen.add(c); measure(c, i, row)
        }
        break
      }
      case 'compare_windows': {
        const c = named(step.args.component)
        const rows = rowsOf(r)
        const worse = rows.filter(x => x.changed === true && isSignal(String(x.metric ?? '')) && isWorse(String(x.metric ?? ''), x.direction))
        const top = bestRow(worse)
        if (!c) break
        if (top) measure(c, i, top)
        else if (rows.length) { open(c, i, { status: 'normal', factor: null }); if (!rows.some(x => x.changed === true && meaningful(x))) ruled.add(c) }  // nothing moved: ruled out. Something moved for the better: normal, but not ruled out
        else open(c, i)
        break
      }
      case 'component_neighbors': {
        const c = named(step.args.component) ?? named(r.component)
        if (!c) break
        open(c, i)
        const down = (Array.isArray(r.downstream) ? r.downstream : []) as string[], up = (Array.isArray(r.upstream) ? r.upstream : []) as string[]
        down.forEach(n => { followed.push([c, n]); if (c === symptom) dependsOn.add(n) })
        up.forEach(n => followed.push([n, c]))
        break
      }
      default: break
    }
  })
  // suspects: a component other than the symptom service whose own health metric changed, ranked by how much; a component the symptom depends on ranks a little higher
  const raw: Suspect[] = []
  const ruledOut: string[] = []
  opened.forEach(o => {
    if (o.name === symptom) return
    if (ruled.has(o.name) && o.status === 'normal') { ruledOut.push(o.name); return }
    if (o.status !== 'changed' || o.factor == null) return
    const linked = dependsOn.has(o.name)
    const score = Math.min(1, Math.log(o.factor) / Math.log(6)) * 0.8 + (linked ? 0.2 : 0)
    const bits = [`${metricWord(o.metric ?? '')} ${fmtChange(o.ratio ?? 1, o.direction ?? 'up')}${o.onsetMs ? ` from ${clock(new Date(o.onsetMs).toISOString())}` : ' at the alert time'}`]
    if (linked && symptom) bits.push(`${prettyComponent(symptom)} depends on it`)
    raw.push({ name: o.name, score, factor: o.factor, reason: bits.join(' · '), order: { metric: o.metric ?? '', dir: o.direction ?? 'up', onset: o.onsetMs, factor: o.factor, name: o.name } })
  })
  raw.sort((a, b) => rankOrder(a.order, b.order))  // the same ranking as Found: they cannot disagree
  return { opened, followed, dependsOn, suspects: raw.slice(0, 4), ruledOut, evidenceRead: read.size, universe, at: pos > 0 ? replay.steps[pos - 1] ?? null : null }
}
/** How many components the run saw listed (from its list_services call), or null when it never listed them. */
export const universeOf = (replay: Replay): number | null => storyAt(replay, replay.steps.length, null).universe
/** A few words for what a step did, for compact side-by-side lists. */
export function shortAction(step: ReplayStep): string {
  const a = step.args
  const c = (v: unknown) => (typeof v === 'string' ? prettyComponent(v) : 'a component')
  switch (step.tool) {
    case 'list_services': return 'Listed the components'
    case 'service_summary': return `Summarised ${c(a.service)}`
    case 'search_evidence': return `Searched ${typeof a.service === 'string' ? c(a.service) : 'all logs'}${typeof a.query === 'string' && a.query ? ` for \u201c${a.query}\u201d` : ''}${typeof a.level === 'string' && a.level ? ` (${a.level.toLowerCase()})` : ''}`
    case 'get_evidence': return 'Read one record'
    case 'rank_metric_changes': return 'Ranked every metric by how much it changed'
    case 'compare_windows': return `Compared ${c(a.component)} before and during the incident`
    case 'component_neighbors': return `Followed what ${c(a.component)} connects to`
    default: return 'Took another look'
  }
}
/** Two steps are the same when they look the same to a viewer: the same tool doing the same thing (an empty or default argument does not make a difference). */
const stepKey = (s: ReplayStep) => `${s.tool}|${shortAction(s)}`
/** The first step at which two runs did something different. `same` is how many steps they shared; null `at` means they did exactly the same steps. */
export function splitPoint(a: ReplayStep[], b: ReplayStep[]): { same: number; at: number | null } {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) if (stepKey(a[i]) !== stepKey(b[i])) return { same: i, at: i }
  return a.length === b.length ? { same: n, at: null } : { same: n, at: n }
}
