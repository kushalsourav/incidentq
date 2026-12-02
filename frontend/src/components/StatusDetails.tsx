'use client'
import type { Health, QuotaSlot } from '@/lib/api'
import { providerName } from '@/lib/answeredBy'
import { useApp } from './AppProvider'
import { SHARED_QUOTA_NOTE } from './JudgeGate'
const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
/** "just now", "3 minutes ago", "2 hours ago" for a time in the past. */
export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`
  const hours = Math.floor(minutes / 60)
  return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`
}
export function slotLine(slot: QuotaSlot, keyed: boolean): string {
  const name = `${providerName(slot.provider)}${keyed ? `, key ${slot.slot}` : ''}`
  if (slot.resting_until) return `${name}: resting until ${clock(slot.resting_until)}`
  if (slot.day_remaining == null) return `${name}: no daily count`
  return `${name}: ${slot.day_remaining} of ${slot.day_limit} left`
}
/** One footnote on screens that start runs, only on a judge-mode instance. */
export function JudgeNote() {
  const { health } = useApp()
  if (!health?.judge?.enabled) return null
  return <p className="m-0 -mt-2 text-body-s text-on-surface-variant">{health.judge.note ?? SHARED_QUOTA_NOTE}</p>
}
/** The model providers, the keep-alive and the judge limits, in plain words, for the system status dialog. Only what the server reported is shown. */
export function StatusDetails({ health, now }: { health: Health; now?: number }) {
  const slots = health.providers?.slots ?? []
  const fallback = health.providers?.fallback
  const keepalive = health.keepalive
  const judge = health.judge
  const googleKeys = slots.filter(s => s.provider === 'google_ai_studio').length
  const lines = [
    ...slots.map(s => slotLine(s, s.provider === 'google_ai_studio' && googleKeys > 1)),
  ]
  return <div className="space-y-3">
    {lines.length > 0 && <div><p className="m-0 text-title-s text-on-surface">Free-model requests left today</p>
      <ul className="m-0 list-none space-y-1 p-0" aria-label="Requests left per provider">{lines.map(l => <li key={l}>{l}</li>)}</ul>
      <p className="m-0 mt-1 text-body-s">Counted by this server. The provider&rsquo;s own limit may be lower.</p></div>}
    {fallback?.configured && !fallback.enabled && <p className="m-0">The Gemini fallback is set up but the free-only policy does not allow it yet, so only the first provider is used.</p>}
    {keepalive?.enabled && <p className="m-0">The server pings itself every {Math.round((keepalive.interval_seconds ?? 600) / 60)} minutes so it stays awake.{' '}
      {keepalive.last_ping_at ? `Last ping ${ago(keepalive.last_ping_at, now)}: ${keepalive.last_result === 'ok' ? 'answered' : (keepalive.last_result ?? 'no result')}.` : 'No ping yet.'}</p>}
    {judge?.enabled && <div className="space-y-1">
      {judge.usage && <p className="m-0">Today, for all judges: {judge.usage.loop.used} of {judge.usage.loop.limit} improvement loops and {judge.usage.investigation.used} of {judge.usage.investigation.limit} investigations.</p>}
      {judge.note && <p className="m-0 text-body-s">{judge.note}</p>}</div>}
  </div>
}
