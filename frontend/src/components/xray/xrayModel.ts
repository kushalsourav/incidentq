/**
 * Incident X-Ray pure model (Task 20.3; Requirements 10.4, 12.1, 24.7).
 * Pure functions over stored evidence and a saved run: no React, no network, no clock. Same input (in any order) gives identical output.
 *
 * What this model deliberately does not do: it never draws or computes relationships between events. Lanes, clusters and
 * citation links come from the stored service field, the stored timestamp and the saved run's own evidence ids. Two events
 * being close in time is shown as proximity on a time axis and is never turned into a cause, a dependency or a propagation path.
 */
import type { Evidence, Run } from '@/lib/api'

// ---------- severity ----------
export type Severity = 'fatal' | 'critical' | 'error' | 'warn' | 'info' | 'debug' | 'unknown'
/** Highest rank first. */
export const SEVERITY_ORDER: Severity[] = ['fatal', 'critical', 'error', 'warn', 'info', 'debug', 'unknown']
const RANKS: Record<Severity, number> = { fatal: 6, critical: 5, error: 4, warn: 3, info: 2, debug: 1, unknown: 0 }
const ALIASES: Record<string, Severity> = { FATAL: 'fatal', CRITICAL: 'critical', ERROR: 'error', ERR: 'error', WARN: 'warn', WARNING: 'warn', INFO: 'info', DEBUG: 'debug' }

export function normalizeSeverity(level: string | null | undefined): Severity {
  if (typeof level !== 'string') return 'unknown'
  return ALIASES[level.trim().toUpperCase()] ?? 'unknown'
}
export const severityRank = (s: Severity): number => RANKS[s]

// ---------- time ----------
const ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i

/** Milliseconds since the Unix epoch for an ISO 8601 string, or null when it is absent or not a valid ISO 8601 date/time.
 *  A value without a zone is read as UTC (the backend stores such values as UTC and flags them). Anything else, such as "5", is invalid. */
export function parseTimeMs(value: string | null | undefined): number | null {
  if (typeof value !== 'string') return null
  const m = ISO.exec(value.trim())
  if (!m) return null
  const [, y, mo, d, hh = '00', mi = '00', ss = '00', frac = '', zone = 'Z'] = m
  const zoneNorm = zone.toUpperCase() === 'Z' ? 'Z' : zone.includes(':') ? zone : `${zone.slice(0, 3)}:${zone.slice(3)}`
  const ms = Date.parse(`${y}-${mo}-${d}T${hh}:${mi}:${ss}${frac}${zoneNorm}`)
  return Number.isFinite(ms) ? ms : null
}

// ---------- events ----------
export type XEvent = {
  id: string; service: string; severity: Severity; rank: number; kind: string; message: string
  /** null = untimed (no usable ts_utc or timestamp). Untimed events are listed in a separate bucket and never drawn on the canvas. */
  timeMs: number | null; timeSource: 'ts_utc' | 'timestamp' | null
  sourceFile: string; sourceLine: number
}

export function toXEvent(e: Evidence): XEvent {
  const fromUtc = parseTimeMs(e.ts_utc)
  const fromStamp = fromUtc === null ? parseTimeMs(e.timestamp) : null
  const severity = normalizeSeverity(e.level)
  return {
    id: e.id, service: e.service || 'unknown', severity, rank: severityRank(severity), kind: e.kind || 'log', message: e.message,
    timeMs: fromUtc ?? fromStamp, timeSource: fromUtc !== null ? 'ts_utc' : fromStamp !== null ? 'timestamp' : null,
    sourceFile: e.source_file, sourceLine: e.source_line,
  }
}

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** Canonical order: timed events by time, then source_file, source_line, id (as the backend's order=time). Untimed events come last in the same tie-break order. */
export function compareEvents(a: XEvent, b: XEvent): number {
  if ((a.timeMs === null) !== (b.timeMs === null)) return a.timeMs === null ? 1 : -1
  if (a.timeMs !== null && b.timeMs !== null && a.timeMs !== b.timeMs) return a.timeMs - b.timeMs
  return cmpStr(a.sourceFile, b.sourceFile) || a.sourceLine - b.sourceLine || cmpStr(a.id, b.id)
}

export type Domain = { start: number; end: number }
export type Lane = { service: string; firstMs: number; events: XEvent[] }
export type XRayModel = {
  /** Timed events in canonical order. */
  events: XEvent[]
  /** Events with no usable time, in canonical order. Shown as a list, not on the canvas. */
  untimed: XEvent[]
  /** One lane per service that has at least one timed event, ordered by first event time then name. */
  lanes: Lane[]
  /** Every service (lanes first, then services that only have untimed events, by name). */
  services: string[]
  kinds: string[]
  /** Time span of the timed events, or null when there are none. */
  domain: Domain | null
  total: number
}

export function domainOf(events: readonly XEvent[]): Domain | null {
  let start = Infinity
  let end = -Infinity
  for (const e of events) if (e.timeMs !== null) { start = Math.min(start, e.timeMs); end = Math.max(end, e.timeMs) }
  return Number.isFinite(start) ? { start, end } : null
}

export function buildXRayModel(evidence: readonly Evidence[]): XRayModel {
  const sorted = evidence.map(toXEvent).sort(compareEvents)
  const seen = new Set<string>()
  const all = sorted.filter(e => (seen.has(e.id) ? false : (seen.add(e.id), true)))
  const events = all.filter(e => e.timeMs !== null)
  const untimed = all.filter(e => e.timeMs === null)
  const byService = new Map<string, XEvent[]>()
  for (const e of events) { const list = byService.get(e.service); if (list) list.push(e); else byService.set(e.service, [e]) }
  const lanes: Lane[] = [...byService].map(([service, evs]) => ({ service, firstMs: evs[0].timeMs as number, events: evs }))
    .sort((a, b) => a.firstMs - b.firstMs || cmpStr(a.service, b.service))
  const laneNames = new Set(lanes.map(l => l.service))
  const untimedOnly = [...new Set(untimed.map(e => e.service))].filter(s => !laneNames.has(s)).sort(cmpStr)
  return {
    events, untimed, lanes, services: [...lanes.map(l => l.service), ...untimedOnly],
    kinds: [...new Set(all.map(e => e.kind))].sort(cmpStr), domain: domainOf(events), total: all.length,
  }
}

// ---------- time scale ----------
export type TimeScale = { toX: (ms: number) => number; fromX: (x: number) => number | null; degenerate: boolean }

/** Linear map of the domain onto [x0, x1]. A null or zero-width domain (no events, one event, or all events at one instant) maps everything to the middle of the range. */
export function createTimeScale(domain: Domain | null, x0: number, x1: number): TimeScale {
  const mid = (x0 + x1) / 2
  if (!domain) return { toX: () => mid, fromX: () => null, degenerate: true }
  const span = domain.end - domain.start
  if (span <= 0) return { toX: () => mid, fromX: () => domain.start, degenerate: true }
  return { toX: ms => x0 + ((ms - domain.start) / span) * (x1 - x0), fromX: x => domain.start + ((x - x0) / (x1 - x0 || 1)) * span, degenerate: false }
}

// ---------- filters ----------
/** For each list: undefined or null means "do not filter"; an empty list matches nothing. `range` applies to timed events only (untimed events have no time to compare). */
export type EventFilter = { range?: Domain | null; services?: readonly string[] | null; severities?: readonly Severity[] | null; kinds?: readonly string[] | null }

export function filterEvents(events: readonly XEvent[], f: EventFilter): XEvent[] {
  const services = f.services ? new Set(f.services) : null
  const severities = f.severities ? new Set(f.severities) : null
  const kinds = f.kinds ? new Set(f.kinds) : null
  return events.filter(e =>
    (!f.range || e.timeMs === null || (e.timeMs >= f.range.start && e.timeMs <= f.range.end)) &&
    (!services || services.has(e.service)) && (!severities || severities.has(e.severity)) && (!kinds || kinds.has(e.kind)))
}

// ---------- clustering ----------
export type Cluster = {
  /** Id of the first member in canonical order; stable for the same members. */
  key: string
  service: string
  /** Every member id, in canonical order. No member is dropped. */
  ids: string[]
  /** Member with the highest severity (earliest in canonical order on a tie). */
  representative: string
  count: number
  maxSeverity: Severity
  start: number
  end: number
}

/** Groups one lane's timed events by pixel distance: a cluster starts at its first event and takes every following event within
 *  `thresholdPx` of that first event's x position. Cluster width is therefore at most `thresholdPx`. Input order does not matter. */
export function clusterLane(events: readonly XEvent[], toX: (ms: number) => number, thresholdPx: number): Cluster[] {
  const timed = events.filter(e => e.timeMs !== null).sort(compareEvents)
  const limit = Math.max(0, thresholdPx)
  const groups: XEvent[][] = []
  let anchorX = 0
  for (const e of timed) {
    const x = toX(e.timeMs as number)
    const last = groups[groups.length - 1]
    if (last && x - anchorX <= limit) last.push(e)
    else { groups.push([e]); anchorX = x }
  }
  return groups.map(g => {
    const rep = g.reduce((best, e) => (e.rank > best.rank ? e : best), g[0])
    return { key: g[0].id, service: g[0].service, ids: g.map(e => e.id), representative: rep.id, count: g.length, maxSeverity: rep.severity,
      start: g[0].timeMs as number, end: g[g.length - 1].timeMs as number }
  })
}

export type LaneClusters = { service: string; clusters: Cluster[] }

/** Clusters each lane of the (possibly filtered) timed events. Lane order follows `lanes`; lanes left empty by the filter are omitted. */
export function clusterLanes(events: readonly XEvent[], lanes: readonly Lane[], toX: (ms: number) => number, thresholdPx: number): LaneClusters[] {
  return lanes
    .map(l => ({ service: l.service, clusters: clusterLane(events.filter(e => e.service === l.service), toX, thresholdPx) }))
    .filter(l => l.clusters.length > 0)
}

// ---------- citations from a saved run ----------
export type CitationRole = 'root_cause' | 'claim' | 'hypothesis' | 'citation'
export type CitationStatus = 'valid' | 'invalid' | 'missing'
export type CitationLink = {
  id: string; roles: CitationRole[]
  /** The run's own citation check rejected this id (it is in citation_errors, or its stored citation row is marked invalid). */
  invalid: boolean; invalidReasons: string[]
  /** The id is not among the loaded evidence rows. When the evidence list is truncated, load more pages before reading this as "not in the incident". */
  missing: boolean
  /** invalid wins over missing; otherwise valid. */
  status: CitationStatus
}
export type RunState = 'no_run' | 'run_active' | 'run_failed' | 'no_answer' | 'diagnosed' | 'insufficient_evidence'
export type CitationLinks = {
  state: RunState
  runId: string | null
  /** run_failed: the stored failure reason (or the status when none was stored). Otherwise null. */
  reason: string | null
  /** True only for a diagnosed run. For insufficient_evidence the run states there is no diagnosis. */
  hasDiagnosis: boolean
  /** Sorted by id. Empty for runs without an answer. */
  links: CitationLink[]
  byId: Record<string, CitationLink>
  invalidIds: string[]
  missingIds: string[]
}

const ACTIVE = ['queued', 'running']
const ROLE_ORDER: CitationRole[] = ['root_cause', 'claim', 'hypothesis', 'citation']

export function linkCitations(run: Run | null | undefined, loadedIds: Iterable<string>): CitationLinks {
  const empty = (state: RunState, reason: string | null = null): CitationLinks =>
    ({ state, runId: run?.id ?? null, reason, hasDiagnosis: false, links: [], byId: {}, invalidIds: [], missingIds: [] })
  if (!run) return empty('no_run')
  if (ACTIVE.includes(run.status)) return empty('run_active')
  if (run.status !== 'succeeded') return empty('run_failed', run.failure_reason || run.status)
  const answer = run.answer
  if (!answer) return empty('no_answer')

  const loaded = new Set(loadedIds)
  const roles = new Map<string, Set<CitationRole>>()
  const note = (id: string, role: CitationRole) => { if (id) roles.set(id, (roles.get(id) ?? new Set()).add(role)) }
  for (const id of answer.root_cause_evidence_ids ?? []) note(id, 'root_cause')
  for (const c of answer.claims ?? []) for (const id of c.evidence_ids ?? []) note(id, 'claim')
  for (const h of answer.hypotheses ?? []) for (const id of h.evidence_ids ?? []) note(id, 'hypothesis')
  const invalidReasons = new Map<string, string[]>()
  const reject = (id: string, reason: string) => { note(id, 'citation'); invalidReasons.set(id, [...(invalidReasons.get(id) ?? []), reason]) }
  for (const c of run.citations ?? []) { note(c.evidence_id, 'citation'); if (!c.valid) reject(c.evidence_id, 'stored citation marked invalid') }
  for (const e of run.citation_errors ?? []) reject(e.evidence_id, e.reason)

  const links: CitationLink[] = [...roles.keys()].sort(cmpStr).map(id => {
    const reasons = [...new Set(invalidReasons.get(id) ?? [])].sort(cmpStr)
    const invalid = reasons.length > 0
    const missing = !loaded.has(id)
    return { id, roles: ROLE_ORDER.filter(r => roles.get(id)?.has(r)), invalid, invalidReasons: reasons, missing, status: invalid ? 'invalid' : missing ? 'missing' : 'valid' }
  })
  return {
    state: answer.status === 'diagnosed' ? 'diagnosed' : 'insufficient_evidence', runId: run.id, reason: null, hasDiagnosis: answer.status === 'diagnosed',
    links, byId: Object.fromEntries(links.map(l => [l.id, l])), invalidIds: links.filter(l => l.invalid).map(l => l.id), missingIds: links.filter(l => l.missing).map(l => l.id),
  }
}
