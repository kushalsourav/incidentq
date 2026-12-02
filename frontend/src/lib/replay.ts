/**
 * Turns a saved run's steps into a replay: one plain-language line per tool call, the evidence each call returned,
 * and the footnote numbering shared by the replay stage and the verdict. Pure; nothing is invented. Every line is
 * generated from the stored tool name, arguments and result.
 */
import type { Answer, Evidence, Run, Step } from './api'
import { fmtClock, fmtDuration, plural } from './fmt'
import { prettyComponent } from './cases'
import { fmtChange } from './symptom'

export type ToolRow = { id: string; kind?: string; level?: string; message?: string; service?: string; source?: string; timestamp?: string | null }
export type ReplayStep = {
  index: number; ordinal: number; tool: string; args: Record<string, unknown>
  /** Plain-language line for the notebook. */
  line: string
  /** How long the model turn before this call took (the "thought for" note). */
  thoughtMs: number | null
  readIds: string[]; rows: ToolRow[]
  /** Lanes (services) the call looked at. `all` = every lane. */
  services: string[] | 'all'
  error: string | null
  resultCount: number | null
  /** rank_metric_changes: the components it ranked, biggest change first, with the evidence id of each peak. */
  ranked?: { component: string; metric: string; ratio: number; direction: string; onset: string | null; peakId: string | null }[]
  /** The parsed result of the call, as stored. */
  result: Record<string, unknown>
  /** The model's own short reason for this call, when the run stored one (the text of the model turn before it). */
  reason: string | null
  /** Times (ms) of the evidence this call read, for the timeline. */
  times: number[]
}
export type Replay = {
  steps: ReplayStep[]
  /** The closing model turn that produced the answer (or ran out of steps). */
  closing: { ordinal: number; thoughtMs: number | null } | null
  cited: string[]
  footnoteOf: Map<string, number>
  firstRead: Map<string, number>
  citedUnread: string[]
  deadEnds: string[]
  stageRows: Evidence[]
  outcome: 'answered' | 'limit' | 'failed' | 'none'
  /** Components the investigator walked through the dataset's component graph (component_neighbors), in order. */
  walk: string[]
}
const parse = (s: string | null): Record<string, unknown> => { if (!s) return {}; try { const v = JSON.parse(s); return v && typeof v === 'object' ? v as Record<string, unknown> : {} } catch { return {} } }
const durationMs = (s: Step) => (s.finished_at ? Date.parse(s.finished_at) - Date.parse(s.started_at) : NaN)
const thoughtOf = (s: Step | undefined) => { if (!s || s.kind !== 'model_turn') return null; const d = durationMs(s); return Number.isFinite(d) && d > 0 ? d : null }
/** The model's own words before a call, when it wrote any: the first sentence, at most 200 characters. Empty or JSON-looking text is no reason. */
function reasonOf(s: Step | undefined): string | null {
  if (!s || s.kind !== 'model_turn') return null
  const text = String(parse(s.result_json).content ?? '').trim()
  if (!text || /^[\[{]/.test(text)) return null
  const first = text.split(/(?<=[.!?])\s/)[0] ?? text
  return first.length > 200 ? first.slice(0, 199) + '…' : first
}
/** Every time a stored tool result mentions (rows, metric values, onsets and peaks), in ms. */
function timesOf(result: Record<string, unknown>): number[] {
  const out: number[] = []
  const add = (v: unknown) => { if (typeof v === 'string') { const t = Date.parse(v); if (Number.isFinite(t)) out.push(t) } }
  for (const r of (Array.isArray(result.rows) ? result.rows : []) as Record<string, unknown>[]) {
    add(r.timestamp); add(r.onset); add(r.peak_at)
    for (const v of (Array.isArray(r.values) ? r.values : []) as Record<string, unknown>[]) add(v.timestamp)
  }
  return out
}
const levelWord = (l?: string) => { const x = (l ?? '').toLowerCase(); return x === 'warn' ? 'warning' : x === 'info' ? 'info' : x || 'log' }

/** Evidence ids cited by an answer, in the order the answer states them (root cause, claims, hypotheses). */
export function citedIdsInOrder(answer: Answer | null | undefined): string[] {
  if (!answer) return []
  const out: string[] = []
  const add = (ids: string[] | undefined) => (ids ?? []).forEach(i => { if (i && !out.includes(i)) out.push(i) })
  add(answer.root_cause_evidence_ids)
  answer.claims?.forEach(c => add(c.evidence_ids))
  answer.hypotheses?.forEach(h => add(h.evidence_ids))
  return out
}

function describe(tool: string, args: Record<string, unknown>, result: Record<string, unknown>, rows: ToolRow[], error: string | null): { line: string; count: number | null; services: string[] | 'all' } {
  const svc = typeof args.service === 'string' ? args.service : null
  if (error) return { line: `A ${tool.replace(/_/g, ' ')} call failed: ${error}`, count: null, services: svc ? [svc] : [] }
  switch (tool) {
    case 'list_services': {
      const n = Array.isArray(result.services) ? result.services.length : null
      return { line: n == null ? 'Listed the services involved.' : `Listed the services involved (${n}).`, count: n, services: 'all' }
    }
    case 'service_summary': {
      const n = typeof result.events === 'number' ? result.events : null
      return { line: svc ? `Looked at ${svc}${n == null ? '' : `: ${plural(n, 'event')}`}.` : 'Looked at one service.', count: n, services: svc ? [svc] : [] }
    }
    case 'search_evidence': {
      const n = typeof result.count === 'number' ? result.count : rows.length
      const bits = [svc ? `in ${svc}` : 'across all services', typeof args.query === 'string' && args.query ? `for “${args.query}”` : '', typeof args.level === 'string' && args.level ? `at ${args.level.toLowerCase()} level` : ''].filter(Boolean)
      const services = svc ? [svc] : rows.length ? [...new Set(rows.map(r => r.service ?? 'unknown'))] : 'all' as const
      return { line: `Searched ${bits.join(' ')}: ${plural(n, 'event')}.`, count: n, services }
    }
    case 'get_evidence': {
      const r = rows[0]
      if (!r) return { line: 'Tried to read one log line, but it was not found.', count: 0, services: [] }
      const kind = r.kind === 'metric' ? 'metric reading' : `${levelWord(r.level)} log`
      return { line: `Read the ${kind} from ${r.service ?? 'unknown'} at ${fmtClock(r.timestamp, true)}.`, count: 1, services: [r.service ?? 'unknown'] }
    }
    case 'rank_metric_changes': {
      const list = (Array.isArray(result.rows) ? result.rows : []) as Record<string, unknown>[]
      const top = list[0]
      const n = typeof result.series_compared === 'number' ? result.series_compared : null
      const comp = typeof top?.component === 'string' ? top.component : null
      if (!top || !comp) return { line: typeof result.note === 'string' && result.note ? result.note : `Compared ${n ?? 'the'} metric series: none changed clearly.`, count: 0, services: [] }
      const ratio = typeof top.ratio === 'number' ? top.ratio : null
      const when = typeof top.onset === 'string' ? ` from ${fmtClock(top.onset)}` : ''
      return { line: `Compared ${n == null ? 'all' : n} metric series. Biggest change: ${prettyComponent(comp)} ${String(top.metric ?? '')} ${ratio ? fmtChange(ratio, String(top.direction ?? 'up')) : 'changed'}${when}.`, count: list.length, services: [...new Set(list.slice(0, 5).map(r => String(r.component)))] }
    }
    case 'compare_windows': {
      const list = (Array.isArray(result.rows) ? result.rows : []) as Record<string, unknown>[]
      const comp = typeof args.component === 'string' ? args.component : 'one component'
      const changed = list.filter(r => r.changed === true).sort((a, b) => Number(b.ratio ?? 0) - Number(a.ratio ?? 0))[0]
      const what = typeof args.metric === 'string' && args.metric ? ` ${args.metric}` : ''
      return { line: `Compared ${prettyComponent(comp)}${what} before and during the incident: ${changed ? `${String(changed.metric)} ${fmtChange(Number(changed.ratio), String(changed.direction ?? 'up'))}.` : 'no clear change.'}`, count: list.length, services: [comp] }
    }
    case 'component_neighbors': {
      const comp = typeof args.component === 'string' ? args.component : 'one component'
      const up = Array.isArray(result.upstream) ? result.upstream.length : 0, down = Array.isArray(result.downstream) ? result.downstream.length : 0
      return { line: `Looked at what ${prettyComponent(comp)} connects to: ${up} upstream, ${down} downstream.`, count: up + down, services: [comp] }
    }
    default: return { line: `Used ${tool.replace(/_/g, ' ')}.`, count: null, services: [] }
  }
}

/** One tool call as a plain sentence, the same words the replay notebook uses. */
export function describeCall(tool: string, args: Record<string, unknown>, result: Record<string, unknown> | null, error: string | null): string {
  const rows = (Array.isArray(result?.rows) ? result?.rows : []) as ToolRow[]
  return describe(tool, args, result ?? {}, rows, error).line
}
export function buildReplay(run: Run | null, steps: Step[]): Replay {
  const ordered = [...steps].sort((a, b) => a.ordinal - b.ordinal)
  const out: ReplayStep[] = []
  const stage = new Map<string, Evidence>()
  ordered.forEach((s, i) => {
    if (s.kind !== 'tool_call' || !s.tool_name) return
    const args = parse(s.arguments_json), result = parse(s.result_json)
    const rows = (Array.isArray(result.rows) ? result.rows : []) as ToolRow[]
    const readIds = s.returned_evidence_ids?.length ? s.returned_evidence_ids : rows.map(r => r.id)
    const d = describe(s.tool_name, args, result, rows, s.error)
    for (const r of rows) if (r?.id && !stage.has(r.id)) stage.set(r.id, { id: r.id, timestamp: r.timestamp ?? null, ts_utc: r.timestamp ?? null, service: r.service ?? 'unknown', level: r.level ?? 'INFO', message: r.message ?? '', source_file: r.source ?? '', source_line: 0, kind: r.kind })
    const ranked = s.tool_name === 'rank_metric_changes' && Array.isArray(result.rows)
      ? (result.rows as Record<string, unknown>[]).map(r => ({ component: String(r.component), metric: String(r.metric ?? ''), ratio: Number(r.ratio), direction: String(r.direction ?? 'up'), onset: typeof r.onset === 'string' ? r.onset : null, peakId: typeof r.peak_evidence_id === 'string' ? r.peak_evidence_id : null }))
      : undefined
    out.push({ index: out.length, ordinal: s.ordinal, tool: s.tool_name, args, line: d.line, thoughtMs: thoughtOf(ordered[i - 1]), readIds, rows: rows.filter(r => r && typeof r.id === 'string'), services: d.services, error: s.error, resultCount: d.count, ranked,
      result, reason: reasonOf(ordered[i - 1]), times: timesOf(result) })
  })
  const last = ordered[ordered.length - 1]
  const closing = last && last.kind === 'model_turn' ? { ordinal: last.ordinal, thoughtMs: thoughtOf(last) } : null

  const firstRead = new Map<string, number>()
  out.forEach(s => s.readIds.forEach(id => { if (!firstRead.has(id)) firstRead.set(id, s.index) }))
  const cited = citedIdsInOrder(run?.answer)
  const order = new Map(cited.map((id, i) => [id, i]))
  const numbered = [...cited].sort((a, b) => (firstRead.get(a) ?? 1e9) - (firstRead.get(b) ?? 1e9) || (order.get(a) ?? 0) - (order.get(b) ?? 0))
  const footnoteOf = new Map(numbered.map((id, i) => [id, i + 1]))
  const citedSet = new Set(cited)
  return {
    steps: out, closing, cited: numbered, footnoteOf, firstRead,
    citedUnread: numbered.filter(id => !firstRead.has(id)),
    deadEnds: [...firstRead.keys()].filter(id => !citedSet.has(id)),
    stageRows: [...stage.values()],
    walk: [...new Set(out.filter(s => s.tool === 'component_neighbors' && typeof s.args.component === 'string').map(s => s.args.component as string))],
    outcome: !run ? 'none' : run.answer ? 'answered' : run.status === 'limit_reached' ? 'limit' : 'failed',
  }
}
export const thoughtNote = (ms: number | null) => (ms == null ? '' : `thought for ${fmtDuration(ms)}`)
