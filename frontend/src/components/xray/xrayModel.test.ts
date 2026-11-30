import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Evidence, Run } from '@/lib/api'
import * as model from './xrayModel'
import { buildXRayModel, clusterLane, clusterLanes, compareEvents, createTimeScale, filterEvents, linkCitations, normalizeSeverity, parseTimeMs, severityRank, toXEvent } from './xrayModel'

let n = 0
const ev = (o: Partial<Evidence> = {}): Evidence => {
  n += 1
  return { id: `ev_${String(n).padStart(4, '0')}`, timestamp: '2026-11-20T10:00:00Z', ts_utc: '2026-11-20T10:00:00Z', service: 'orders', level: 'INFO', message: 'm', source_file: 'a.jsonl', source_line: n, kind: 'log', ...o }
}
const at = (s: number) => `2026-11-20T10:00:${String(s).padStart(2, '0')}Z`

describe('parseTimeMs', () => {
  it('parses ISO strings with Z, offsets, fractions, naive (UTC) and date-only values', () => {
    expect(parseTimeMs('2026-11-20T10:00:00Z')).toBe(Date.UTC(2026, 10, 20, 10))
    expect(parseTimeMs('2026-11-20T13:00:00+03:00')).toBe(Date.UTC(2026, 10, 20, 10))
    expect(parseTimeMs('2026-11-20T13:00:00+0300')).toBe(Date.UTC(2026, 10, 20, 10))
    expect(parseTimeMs('2026-11-20T10:00:00.250Z')).toBe(Date.UTC(2026, 10, 20, 10) + 250)
    expect(parseTimeMs('2026-11-20 10:00:00')).toBe(Date.UTC(2026, 10, 20, 10))
    expect(parseTimeMs('2026-11-20')).toBe(Date.UTC(2026, 10, 20))
  })
  it('treats absent or invalid values as untimed', () => {
    for (const bad of [null, undefined, '', 'yesterday', '5', '2026-13-45T00:00:00Z', 'Nov 20 2026', 12 as unknown as string]) expect(parseTimeMs(bad)).toBeNull()
  })
})

describe('severity', () => {
  it('normalises level text and ranks it', () => {
    expect(['FATAL', 'critical', 'Error', 'WARN', 'warning', 'info', 'DEBUG'].map(normalizeSeverity)).toEqual(['fatal', 'critical', 'error', 'warn', 'warn', 'info', 'debug'])
    for (const odd of ['', 'NOTICE', null, undefined]) expect(normalizeSeverity(odd as string)).toBe('unknown')
    expect(severityRank('fatal')).toBeGreaterThan(severityRank('critical'))
    expect(severityRank('debug')).toBeGreaterThan(severityRank('unknown'))
  })
})

describe('toXEvent and buildXRayModel', () => {
  it('prefers ts_utc, falls back to timestamp, else untimed', () => {
    expect(toXEvent(ev({ ts_utc: at(5), timestamp: at(9) })).timeSource).toBe('ts_utc')
    const fb = toXEvent(ev({ ts_utc: null, timestamp: at(9) }))
    expect([fb.timeSource, fb.timeMs]).toEqual(['timestamp', parseTimeMs(at(9))])
    expect(toXEvent(ev({ ts_utc: null, timestamp: 'garbage' }))).toMatchObject({ timeMs: null, timeSource: null })
    expect(toXEvent(ev({ ts_utc: 'garbage', timestamp: at(9) })).timeSource).toBe('timestamp')
  })

  it('handles empty data', () => {
    const m = buildXRayModel([])
    expect(m).toMatchObject({ events: [], untimed: [], lanes: [], services: [], kinds: [], domain: null, total: 0 })
    expect(createTimeScale(m.domain, 0, 100).toX(123)).toBe(50)
  })

  it('handles a one-event incident: one lane, zero-width domain, centred', () => {
    const m = buildXRayModel([ev()])
    expect(m.lanes).toHaveLength(1)
    expect(m.domain!.start).toBe(m.domain!.end)
    const scale = createTimeScale(m.domain, 10, 110)
    expect(scale.degenerate).toBe(true)
    expect(scale.toX(m.events[0].timeMs!)).toBe(60)
    expect(clusterLane(m.events, scale.toX, 8).map(c => c.count)).toEqual([1])
  })

  it('puts events without usable time in a separate bucket, off the lanes, still counted and filterable', () => {
    const m = buildXRayModel([ev({ ts_utc: at(2) }), ev({ ts_utc: null, timestamp: null, service: 'batch' }), ev({ ts_utc: null, timestamp: 'x', service: 'orders' })])
    expect(m.events).toHaveLength(1)
    expect(m.untimed).toHaveLength(2)
    expect(m.lanes.map(l => l.service)).toEqual(['orders'])
    expect(m.services).toEqual(['orders', 'batch'])
    expect(m.total).toBe(3)
    expect(filterEvents(m.untimed, { services: ['batch'] })).toHaveLength(1)
    expect(filterEvents(m.untimed, { range: { start: 0, end: 1 } })).toHaveLength(2)
  })

  it('orders duplicate timestamps by source_file, source_line, id and orders lanes by first event time then name', () => {
    const a = ev({ id: 'ev_b', ts_utc: at(1), source_file: 'b.jsonl', source_line: 1, service: 'zeta' })
    const b = ev({ id: 'ev_a', ts_utc: at(1), source_file: 'a.jsonl', source_line: 9, service: 'alpha' })
    const c = ev({ id: 'ev_c', ts_utc: at(1), source_file: 'a.jsonl', source_line: 9, service: 'beta' })
    const early = ev({ id: 'ev_e', ts_utc: at(0), service: 'omega' })
    const m = buildXRayModel([a, b, c, early])
    expect(m.events.map(e => e.id)).toEqual(['ev_e', 'ev_a', 'ev_c', 'ev_b'])
    expect(m.lanes.map(l => l.service)).toEqual(['omega', 'alpha', 'beta', 'zeta'])
  })

  it('is independent of input order, and drops repeated ids from overlapping pages', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ev({ ts_utc: at(i % 7), service: `s${i % 4}`, level: i % 5 ? 'INFO' : 'ERROR' }))
    const shuffled = [...rows].reverse().sort((x, y) => (x.id.charCodeAt(7) % 3) - (y.id.charCodeAt(7) % 3))
    expect(buildXRayModel(shuffled)).toEqual(buildXRayModel(rows))
    expect(buildXRayModel([...rows, ...rows]).total).toBe(40)
  })
})

describe('createTimeScale', () => {
  it('maps linearly and inverts', () => {
    const s = createTimeScale({ start: 1000, end: 3000 }, 0, 200)
    expect([s.toX(1000), s.toX(2000), s.toX(3000)]).toEqual([0, 100, 200])
    expect(s.fromX(50)).toBe(1500)
    expect(s.degenerate).toBe(false)
  })
})

describe('filterEvents', () => {
  const rows = [
    ev({ ts_utc: at(1), service: 'a', level: 'ERROR', kind: 'log' }),
    ev({ ts_utc: at(2), service: 'b', level: 'WARN', kind: 'metric' }),
    ev({ ts_utc: at(3), service: 'a', level: 'INFO', kind: 'log' }),
    ev({ ts_utc: at(4), service: 'b', level: 'weird', kind: 'log' }),
  ]
  const events = buildXRayModel(rows).events
  it('filters by time range, service, severity and kind; null means no filter and an empty list matches nothing', () => {
    expect(filterEvents(events, {})).toHaveLength(4)
    expect(filterEvents(events, { range: { start: parseTimeMs(at(2))!, end: parseTimeMs(at(3))! } }).map(e => e.service)).toEqual(['b', 'a'])
    expect(filterEvents(events, { services: ['a'] })).toHaveLength(2)
    expect(filterEvents(events, { severities: ['error', 'unknown'] }).map(e => e.severity)).toEqual(['error', 'unknown'])
    expect(filterEvents(events, { kinds: ['metric'] })).toHaveLength(1)
    expect(filterEvents(events, { services: ['a'], severities: ['info'], kinds: ['log'], range: null })).toHaveLength(1)
    expect(filterEvents(events, { services: [] })).toHaveLength(0)
    expect(filterEvents(events, { services: null })).toHaveLength(4)
  })
})

describe('clustering', () => {
  it('500 events in one lane: every id reachable exactly once, width bounded, fewer clusters than events', () => {
    const rows = Array.from({ length: 500 }, (_, i) => ev({ ts_utc: new Date(Date.UTC(2026, 10, 20, 10, 0, 0) + i * 1000 + (i % 3) * 100).toISOString(), level: i === 250 ? 'FATAL' : 'INFO' }))
    const m = buildXRayModel(rows)
    const scale = createTimeScale(m.domain, 0, 1000)
    const clusters = clusterLane(m.events, scale.toX, 12)
    const ids = clusters.flatMap(c => c.ids)
    expect(ids).toHaveLength(500)
    expect(new Set(ids)).toEqual(new Set(rows.map(r => r.id)))
    expect(clusters.length).toBeLessThan(120)
    expect(clusters.length).toBeGreaterThan(40)
    for (const c of clusters) {
      expect(c.count).toBe(c.ids.length)
      expect(c.ids).toContain(c.representative)
      expect(scale.toX(c.end) - scale.toX(c.start)).toBeLessThanOrEqual(12)
    }
    const fatal = clusters.find(c => c.maxSeverity === 'fatal')!
    expect(fatal.representative).toBe(rows[250].id)
    expect(clusters.reduce((s, c) => s + c.count, 0)).toBe(500)
  })

  it('threshold 0 only merges events at the same x; zero-width domain gives one cluster holding all ids', () => {
    const same = buildXRayModel([ev({ ts_utc: at(1) }), ev({ ts_utc: at(1) }), ev({ ts_utc: at(2) })])
    expect(clusterLane(same.events, createTimeScale(same.domain, 0, 100).toX, 0).map(c => c.count)).toEqual([2, 1])
    const one = buildXRayModel([ev({ ts_utc: at(1) }), ev({ ts_utc: at(1) })])
    expect(clusterLane(one.events, createTimeScale(one.domain, 0, 100).toX, 5)).toHaveLength(1)
  })

  it('representative is the highest severity, earliest on ties; clusters are deterministic and input-order independent', () => {
    const rows = [ev({ ts_utc: at(1), level: 'WARN' }), ev({ ts_utc: at(1), level: 'ERROR' }), ev({ ts_utc: at(1), level: 'ERROR' })]
    const m = buildXRayModel(rows)
    const toX = createTimeScale(m.domain, 0, 100).toX
    const [c] = clusterLane(m.events, toX, 5)
    expect(c.representative).toBe(m.events.find(e => e.severity === 'error')!.id)
    expect(clusterLane([...m.events].reverse(), toX, 5)).toEqual(clusterLane(m.events, toX, 5))
  })

  it('clusterLanes keeps lane order and omits lanes emptied by a filter; clusters never span services', () => {
    const m = buildXRayModel([ev({ ts_utc: at(1), service: 'a' }), ev({ ts_utc: at(1), service: 'b', level: 'ERROR' })])
    const toX = createTimeScale(m.domain, 0, 100).toX
    expect(clusterLanes(m.events, m.lanes, toX, 50).map(l => [l.service, l.clusters.length])).toEqual([['a', 1], ['b', 1]])
    expect(clusterLanes(filterEvents(m.events, { services: ['b'] }), m.lanes, toX, 50).map(l => l.service)).toEqual(['b'])
  })
})

describe('linkCitations', () => {
  const base: Run = {
    id: 'run_1', incident_id: 'inc_1', status: 'succeeded', failure_reason: null, created_at: '', started_at: null, finished_at: null, agent_config_version: 'v1', agent_config_hash: '', provider: 'p',
    model_id: 'm', temperature: null, limits: {}, prompt_hash: '', tokens_in: null, tokens_out: null, answer: null, citation_errors: [], content_hash: null,
  }
  const answer = (o: Partial<NonNullable<Run['answer']>> = {}): NonNullable<Run['answer']> => ({
    status: 'diagnosed', summary: 's', root_cause: 'rc', root_cause_evidence_ids: ['e1'], hypotheses: [{ statement: 'h', stance: 'supported', evidence_ids: ['e2'] }],
    claims: [{ text: 'c', evidence_ids: ['e1', 'e3'] }], next_checks: [], confidence: 0.5, ...o,
  })

  it('represents no run, an active run and a failed run explicitly, with no citations', () => {
    expect(linkCitations(null, [])).toMatchObject({ state: 'no_run', runId: null, hasDiagnosis: false, links: [] })
    expect(linkCitations(undefined, [])).toMatchObject({ state: 'no_run' })
    expect(linkCitations({ ...base, status: 'running' }, [])).toMatchObject({ state: 'run_active' })
    expect(linkCitations({ ...base, status: 'failed', failure_reason: 'answer_invalid' }, ['e1'])).toMatchObject({ state: 'run_failed', reason: 'answer_invalid', runId: 'run_1', links: [] })
    expect(linkCitations({ ...base, status: 'timed_out' }, [])).toMatchObject({ state: 'run_failed', reason: 'timed_out' })
    expect(linkCitations(base, [])).toMatchObject({ state: 'no_answer', hasDiagnosis: false })
  })

  it('collects ids from root cause, claims, hypotheses and the citations list with their roles', () => {
    const r = linkCitations({ ...base, answer: answer(), citations: [{ ref: 'r', evidence_id: 'e4', valid: 1 }] }, ['e1', 'e2', 'e3', 'e4'])
    expect(r).toMatchObject({ state: 'diagnosed', hasDiagnosis: true, reason: null, invalidIds: [], missingIds: [] })
    expect(r.links.map(l => l.id)).toEqual(['e1', 'e2', 'e3', 'e4'])
    expect(r.byId.e1.roles).toEqual(['root_cause', 'claim'])
    expect(r.byId.e2.roles).toEqual(['hypothesis'])
    expect(r.byId.e4.roles).toEqual(['citation'])
    expect(r.links.every(l => l.status === 'valid')).toBe(true)
  })

  it('marks ids from citation_errors (and invalid stored citations) invalid, and ids absent from the loaded evidence missing', () => {
    const r = linkCitations({ ...base, answer: answer(), citation_errors: [{ ref: 'claims[0]', evidence_id: 'e3', reason: 'not returned by a tool' }], citations: [{ ref: 'x', evidence_id: 'e2', valid: 0 }] }, ['e1', 'e3'])
    expect(r.byId.e1.status).toBe('valid')
    expect(r.byId.e3).toMatchObject({ status: 'invalid', invalid: true, missing: false, invalidReasons: ['not returned by a tool'] })
    expect(r.byId.e2).toMatchObject({ status: 'invalid', invalid: true, missing: true })
    expect(r.invalidIds).toEqual(['e2', 'e3'])
    expect(r.missingIds).toEqual(['e2'])
    const miss = linkCitations({ ...base, answer: answer() }, ['e1'])
    expect(miss.byId.e2).toMatchObject({ status: 'missing', invalid: false })
  })

  it('represents insufficient_evidence as no diagnosis; empty answers produce no links', () => {
    const r = linkCitations({ ...base, answer: answer({ status: 'insufficient_evidence', root_cause: null, root_cause_evidence_ids: [], hypotheses: [], claims: [] }) }, ['e1'])
    expect(r).toMatchObject({ state: 'insufficient_evidence', hasDiagnosis: false, links: [] })
    expect(linkCitations({ ...base, answer: answer({ status: 'insufficient_evidence', root_cause: null }) }, ['e1', 'e2', 'e3']).hasDiagnosis).toBe(false)
  })

  it('is deterministic for the same input and accepts any iterable of loaded ids', () => {
    const run = { ...base, answer: answer() }
    expect(linkCitations(run, new Set(['e3', 'e1']))).toEqual(linkCitations(run, ['e1', 'e3']))
  })
})

describe('guard: no causal or propagation edge is derived from timing', () => {
  const FORBIDDEN = /edge|causal|\bcause|propagat|upstream|downstream|blame|trigger|depend/i
  it('exports no edge, cause or propagation function', () => {
    expect(Object.keys(model).filter(k => FORBIDDEN.test(k))).toEqual([])
  })
  it('model and cluster outputs have no edge-like fields', () => {
    const m = buildXRayModel([ev({ ts_utc: at(1), service: 'a' }), ev({ ts_utc: at(2), service: 'b' })])
    const keys = (o: unknown): string[] => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => [k, ...keys(v)]) : [])
    const clusters = clusterLanes(m.events, m.lanes, createTimeScale(m.domain, 0, 100).toX, 10)
    expect(keys({ m, clusters }).filter(k => FORBIDDEN.test(k))).toEqual([])
  })
  it('source code outside comments contains no such identifiers', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/components/xray/xrayModel.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '')
    expect(src.match(FORBIDDEN)).toBeNull()
  })
  it('compareEvents is a pure ordering of single events (no pairwise relationship output)', () => {
    const [a, b] = buildXRayModel([ev({ ts_utc: at(1) }), ev({ ts_utc: at(2) })]).events
    expect(compareEvents(a, b)).toBeLessThan(0)
    expect(typeof compareEvents(b, a)).toBe('number')
  })
})
