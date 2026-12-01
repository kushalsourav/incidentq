/**
 * Turns a saved run's steps into a replay: one plain-language line per tool call, the evidence each call returned,
 * and the footnote numbering shared by the replay stage and the verdict. Pure; nothing is invented. Every line is
 * generated from the stored tool name, arguments and result.
 */
import type { Answer, Evidence, Run, Step } from './api'
import { fmtClock, fmtDuration, plural } from './fmt'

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
}
const parse = (s: string | null): Record<string, unknown> => { if (!s) return {}; try { const v = JSON.parse(s); return v && typeof v === 'object' ? v as Record<string, unknown> : {} } catch { return {} } }
const durationMs = (s: Step) => (s.finished_at ? Date.parse(s.finished_at) - Date.parse(s.started_at) : NaN)
const thoughtOf = (s: Step | undefined) => { if (!s || s.kind !== 'model_turn') return null; const d = durationMs(s); return Number.isFinite(d) && d > 0 ? d : null }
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
    default: return { line: `Used ${tool.replace(/_/g, ' ')}.`, count: null, services: [] }
  }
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
    out.push({ index: out.length, ordinal: s.ordinal, tool: s.tool_name, args, line: d.line, thoughtMs: thoughtOf(ordered[i - 1]), readIds, rows, services: d.services, error: s.error, resultCount: d.count })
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
    outcome: !run ? 'none' : run.answer ? 'answered' : run.status === 'limit_reached' ? 'limit' : 'failed',
  }
}
export const thoughtNote = (ms: number | null) => (ms == null ? '' : `thought for ${fmtDuration(ms)}`)
