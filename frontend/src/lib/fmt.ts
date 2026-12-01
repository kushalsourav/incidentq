/** Date/time formatting. All times are UTC, as stored in the evidence. */
const pad = (n: number) => String(n).padStart(2, '0')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function parse(iso: string | null | undefined): Date | null {
  if (!iso) return null
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d
}
export function fmtClock(iso: string | null | undefined, seconds = false): string {
  const d = parse(iso)
  if (!d) return 'unknown time'
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${seconds ? ':' + pad(d.getUTCSeconds()) : ''}`
}
export function fmtDate(iso: string | null | undefined): string {
  const d = parse(iso)
  return d ? `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` : 'unknown date'
}
export function fmtWhen(iso: string | null | undefined): string {
  const d = parse(iso)
  return d ? `${fmtDate(iso)}, ${fmtClock(iso)} UTC` : 'unknown time'
}
export function fmtDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(1)} s`
  const m = Math.floor(s / 60)
  return `${m} min ${Math.round(s - m * 60)} s`
}
export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
/** "2 services", "payment-api and checkout-api", "a, b and c". */
export function listJoin(items: string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}
/** Turns the backend's technical "model not available" reason into a plain sentence. The exact setting names stay in the system status dialog only. */
export function plainModelReason(reason: string | null | undefined): string {
  if (!reason) return 'The investigator model is not available.'
  if (/INCIDENTIQ_|API_KEY|env/i.test(reason)) return 'No investigator model is set up on this machine.'
  return reason
}
