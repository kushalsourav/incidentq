/**
 * Presentation helpers for the X-Ray canvas (Task 20.4): time axis ticks (UTC), marker styles, filter state and labels.
 * Pure functions: no React, no network, no clock. Nothing here relates events to each other.
 */
import { parseTimeMs, type Domain, type EventFilter, type Severity, type XEvent } from './xrayModel'
import { palette } from '@/lib/theme'

// ---------- UTC time formatting ----------
const pad = (n: number, w = 2) => String(n).padStart(w, '0')

/** ISO 8601 UTC instant, with milliseconds only when they are not zero. */
export function formatUtc(ms: number): string {
  const iso = new Date(ms).toISOString()
  return ms % 1000 === 0 ? iso.slice(0, 19) + 'Z' : iso
}
/** `HH:MM:SS` or `HH:MM:SS.mmm` (UTC), used in short labels. */
export function formatClock(ms: number): string {
  const d = new Date(ms)
  const base = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  return ms % 1000 === 0 ? base : `${base}.${pad(d.getUTCMilliseconds(), 3)}`
}
/** Human-readable length of a time span, e.g. `250 ms`, `42 s`, `3 min 5 s`, `2 h 10 min`, `3 d 4 h`. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`
  if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`
  return `${Math.floor(s / 86400)} d ${Math.floor((s % 86400) / 3600)} h`
}
const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10)

// ---------- axis ----------
const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR
const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, SECOND, 2 * SECOND, 5 * SECOND, 10 * SECOND, 15 * SECOND, 30 * SECOND, MINUTE, 2 * MINUTE, 5 * MINUTE,
  10 * MINUTE, 15 * MINUTE, 30 * MINUTE, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY]

export type Tick = { ms: number; label: string; /** Set on the first tick and whenever the UTC date changes, for step sizes below one day. */ date: string | null }
export type Ticks = { stepMs: number; ticks: Tick[] }

/** Ticks aligned to UTC multiples of a round step, at most `maxTicks` of them. A zero-width domain gives a single tick at that instant. */
export function niceTicks(domain: Domain | null, maxTicks: number): Ticks {
  if (!domain) return { stepMs: 0, ticks: [] }
  const limit = Math.max(1, Math.floor(maxTicks))
  const span = domain.end - domain.start
  if (span <= 0) return { stepMs: 0, ticks: [{ ms: domain.start, label: formatClock(domain.start), date: dateOf(domain.start) }] }
  let step = STEPS.find(s => Math.floor(domain.end / s) - Math.ceil(domain.start / s) + 1 <= limit) ?? 0
  if (!step) { step = STEPS[STEPS.length - 1]; while (Math.floor(domain.end / step) - Math.ceil(domain.start / step) + 1 > limit) step *= 2 }
  const ticks: Tick[] = []
  let prevDate: string | null = null
  for (let ms = Math.ceil(domain.start / step) * step; ms <= domain.end; ms += step) {
    const d = dateOf(ms)
    const label = step >= DAY ? d : step >= MINUTE ? formatClock(ms).slice(0, 5) : formatClock(ms)
    ticks.push({ ms, label, date: step < DAY && d !== prevDate ? d : null })
    prevDate = d
  }
  return { stepMs: step, ticks }
}

// ---------- markers ----------
export type MarkerShape = 'diamond' | 'circle' | 'triangle' | 'ring' | 'square'
export type SeverityStyle = { color: string; shape: MarkerShape; label: string; shapeName: string }
/** Colour AND shape per severity, so the marker is readable without colour. */
export const SEVERITY_STYLE: Record<Severity, SeverityStyle> = {
  fatal: { color: palette.danger, shape: 'diamond', label: 'Fatal', shapeName: 'filled diamond' },
  critical: { color: palette.danger, shape: 'diamond', label: 'Critical', shapeName: 'filled diamond' },
  error: { color: palette.danger, shape: 'circle', label: 'Error', shapeName: 'filled circle' },
  warn: { color: palette.judge, shape: 'triangle', label: 'Warn', shapeName: 'triangle' },
  info: { color: palette.info, shape: 'ring', label: 'Info', shapeName: 'hollow circle' },
  debug: { color: palette.fg2, shape: 'square', label: 'Debug', shapeName: 'small square' },
  unknown: { color: palette.claim, shape: 'square', label: 'Unknown level', shapeName: 'small square' },
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s)
/** Text label for one event marker (aria-label, list rows). The full stored message is in the inspector. */
export function eventLabel(e: XEvent): string {
  return `${SEVERITY_STYLE[e.severity].label} event, ${e.service}, ${e.timeMs === null ? 'no timestamp' : `${formatClock(e.timeMs)} UTC`}: ${clip(e.message.replace(/\s+/g, ' '), 100)}`
}

// ---------- filters ----------
export type FilterState = { from: string; to: string; hiddenServices: string[]; hiddenSeverities: Severity[]; kind: string }
export const DEFAULT_FILTERS: FilterState = { from: '', to: '', hiddenServices: [], hiddenSeverities: [], kind: '' }
export const isDefaultFilter = (f: FilterState) => !f.from && !f.to && !f.hiddenServices.length && !f.hiddenSeverities.length && !f.kind

/** Reads the From/To text boxes (UTC, no zone suffix needed). Returns the range to apply, or an error to show and no range. */
export function resolveRange(f: Pick<FilterState, 'from' | 'to'>, full: Domain | null): { range: Domain | null; error: string | null } {
  const from = f.from ? parseTimeMs(f.from) : null
  const to = f.to ? parseTimeMs(f.to) : null
  if (f.from && from === null) return { range: null, error: 'From is not a valid UTC date and time.' }
  if (f.to && to === null) return { range: null, error: 'To is not a valid UTC date and time.' }
  if (from === null && to === null) return { range: null, error: null }
  const start = from ?? full?.start ?? to as number
  const end = to ?? full?.end ?? from as number
  if (start > end) return { range: null, error: 'From is after To, so no time range is applied.' }
  return { range: { start, end }, error: null }
}

export function toEventFilter(f: FilterState, range: Domain | null, services: readonly string[], severities: readonly Severity[]): EventFilter {
  return {
    range,
    services: f.hiddenServices.length ? services.filter(s => !f.hiddenServices.includes(s)) : null,
    severities: f.hiddenSeverities.length ? severities.filter(s => !f.hiddenSeverities.includes(s)) : null,
    kinds: f.kind ? [f.kind] : null,
  }
}
