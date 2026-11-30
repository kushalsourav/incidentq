import { describe, expect, it } from 'vitest'
import { DEFAULT_FILTERS, SEVERITY_STYLE, formatClock, formatDuration, formatUtc, niceTicks, resolveRange, toEventFilter } from './xrayView'
import { SEVERITY_ORDER } from './xrayModel'

const T0 = Date.UTC(2026, 10, 12, 10, 0, 0)

describe('UTC formatting', () => {
  it('formats instants and durations', () => {
    expect(formatUtc(T0)).toBe('2026-11-12T10:00:00Z')
    expect(formatUtc(T0 + 250)).toBe('2026-11-12T10:00:00.250Z')
    expect(formatClock(T0 + 5000)).toBe('10:00:05')
    expect(formatClock(T0 + 5007)).toBe('10:00:05.007')
    expect([250, 42_000, 185_000, 7_800_000, 100_800_000].map(formatDuration)).toEqual(['250 ms', '42 s', '3 min 5 s', '2 h 10 min', '1 d 4 h'])
  })
})

describe('niceTicks', () => {
  it('uses round UTC steps, stays within the limit and lies inside the domain', () => {
    for (const span of [500, 8_000, 600_000, 3 * 3_600_000, 9 * 86_400_000, 400 * 86_400_000]) {
      const { ticks, stepMs } = niceTicks({ start: T0 + 1234, end: T0 + 1234 + span }, 8)
      expect(ticks.length).toBeGreaterThan(0)
      expect(ticks.length).toBeLessThanOrEqual(8)
      for (const t of ticks) { expect(t.ms % stepMs).toBe(0); expect(t.ms).toBeGreaterThanOrEqual(T0 + 1234); expect(t.ms).toBeLessThanOrEqual(T0 + 1234 + span) }
    }
  })
  it('labels minutes as HH:MM and shows the date on the first tick and when the day changes', () => {
    const { ticks } = niceTicks({ start: Date.UTC(2026, 10, 12, 23, 0, 0), end: Date.UTC(2026, 10, 13, 1, 0, 0) }, 6)
    expect(ticks[0].label).toMatch(/^\d\d:\d\d$/)
    expect(ticks.filter(t => t.date).map(t => t.date)).toEqual(['2026-11-12', '2026-11-13'])
  })
  it('handles no domain and a single instant', () => {
    expect(niceTicks(null, 6).ticks).toEqual([])
    expect(niceTicks({ start: T0, end: T0 }, 6).ticks.map(t => t.ms)).toEqual([T0])
  })
})

describe('markers', () => {
  it('gives every severity a colour, a shape and a text label; the two highest share a shape, no two shapes of different intent collide', () => {
    for (const s of SEVERITY_ORDER) expect(SEVERITY_STYLE[s]).toMatchObject({ color: expect.stringMatching(/^#/), shape: expect.any(String), label: expect.any(String) })
    expect(SEVERITY_STYLE.fatal.shape).toBe('diamond'); expect(SEVERITY_STYLE.critical.shape).toBe('diamond')
    expect(SEVERITY_STYLE.error.shape).toBe('circle'); expect(SEVERITY_STYLE.warn.shape).toBe('triangle')
    expect(SEVERITY_STYLE.info.shape).toBe('ring'); expect(SEVERITY_STYLE.debug.shape).toBe('square'); expect(SEVERITY_STYLE.unknown.shape).toBe('square')
  })
})

describe('filter state', () => {
  const full = { start: T0, end: T0 + 600_000 }
  it('reads From/To as UTC and defaults the missing end to the full span', () => {
    expect(resolveRange({ from: '', to: '' }, full)).toEqual({ range: null, error: null })
    expect(resolveRange({ from: '2026-11-12T10:05:00', to: '' }, full)).toEqual({ range: { start: T0 + 300_000, end: full.end }, error: null })
    expect(resolveRange({ from: '', to: '2026-11-12T10:05:00' }, full).range).toEqual({ start: full.start, end: T0 + 300_000 })
  })
  it('rejects unreadable and reversed ranges without applying them', () => {
    expect(resolveRange({ from: 'yesterday', to: '' }, full)).toMatchObject({ range: null, error: expect.stringContaining('From') })
    expect(resolveRange({ from: '2026-11-12T10:09:00', to: '2026-11-12T10:01:00' }, full)).toMatchObject({ range: null, error: expect.stringContaining('after To') })
  })
  it('turns hidden chips into include lists and leaves untouched dimensions unfiltered', () => {
    expect(toEventFilter(DEFAULT_FILTERS, null, ['a', 'b'], ['error'])).toEqual({ range: null, services: null, severities: null, kinds: null })
    expect(toEventFilter({ ...DEFAULT_FILTERS, hiddenServices: ['a'], kind: 'log' }, null, ['a', 'b'], ['error'])).toMatchObject({ services: ['b'], kinds: ['log'] })
  })
})
