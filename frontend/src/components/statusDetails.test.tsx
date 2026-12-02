import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Health } from '@/lib/api'
import { ago, slotLine, StatusDetails } from './StatusDetails'
afterEach(cleanup)
const base: Health = { status: 'ok', phase: 'm5', ai_investigator_available: true, ai_investigator_reason: null, evaluator_version: '1' }
const slot = (o: Partial<import('@/lib/api').QuotaSlot>) => ({ provider: 'openrouter', slot: 1, day_limit: 1000, day_remaining: 880, minute_limit: 20, minute_remaining: 20, resting_until: null, resting_reason: null, ...o })
describe('StatusDetails', () => {
  it('shows what is left for OpenRouter and for each Gemini key, with resting keys named', () => {
    render(<StatusDetails health={{ ...base, providers: { primary_configured: true, fallback: { configured: true, enabled: true, model_id: 'g', keys: 2, problems: [] },
      slots: [slot({}), slot({ provider: 'google_ai_studio', slot: 1, day_limit: 250, day_remaining: 240 }), slot({ provider: 'google_ai_studio', slot: 2, resting_until: '2026-07-15T21:05:00Z', resting_reason: 'rate limited' })] } }} />)
    const list = screen.getByRole('list', { name: 'Requests left per provider' })
    expect(list).toHaveTextContent('OpenRouter: 880 of 1000 left')
    expect(list).toHaveTextContent('Google AI Studio, key 1: 240 of 250 left')
    expect(list).toHaveTextContent(/Google AI Studio, key 2: resting until \d/)
    expect(screen.getByText(/own limit may be lower/)).toBeInTheDocument()
  })
  it('names the key only when there is more than one', () => {
    expect(slotLine(slot({ provider: 'google_ai_studio' }), false)).toBe('Google AI Studio: 880 of 1000 left')
    expect(slotLine(slot({ day_remaining: null, day_limit: null }), false)).toBe('OpenRouter: no daily count')
  })
  it('explains a fallback the policy does not allow, without naming settings', () => {
    render(<StatusDetails health={{ ...base, providers: { primary_configured: true, fallback: { configured: true, enabled: false, model_id: null, keys: 1, problems: ['Set INCIDENTIQ_GOOGLE_FREE_TIER_ACK=yes'] }, slots: [] } }} />)
    expect(screen.getByText(/free-only policy does not allow it yet/)).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/INCIDENTIQ_/)
  })
  it('reports the keep-alive in minutes with the last ping', () => {
    const now = Date.parse('2026-07-15T12:10:00Z')
    render(<StatusDetails now={now} health={{ ...base, keepalive: { enabled: true, interval_seconds: 600, last_ping_at: '2026-07-15T12:07:00Z', last_result: 'ok', reason: null } }} />)
    expect(screen.getByText(/pings itself every 10 minutes so it stays awake/)).toHaveTextContent('Last ping 3 minutes ago: answered.')
  })
  it('shows nothing for a keep-alive that is off, and says a failure as it was', () => {
    const { rerender } = render(<StatusDetails health={{ ...base, keepalive: { enabled: false, interval_seconds: null, last_ping_at: null, last_result: null, reason: 'Turned off' } }} />)
    expect(document.body.textContent).not.toMatch(/pings itself/)
    rerender(<StatusDetails now={Date.parse('2026-07-15T12:10:00Z')} health={{ ...base, keepalive: { enabled: true, interval_seconds: 300, last_ping_at: '2026-07-15T12:09:30Z', last_result: 'failed: ConnectError', reason: null } }} />)
    expect(screen.getByText(/every 5 minutes/)).toHaveTextContent('Last ping just now: failed: ConnectError.')
  })
  it('shows the judges\u2019 daily use and the shared-quota note only in judge mode', () => {
    const { rerender } = render(<StatusDetails health={base} />)
    expect(document.body.textContent).toBe('')
    rerender(<StatusDetails health={{ ...base, judge: { enabled: true, usage: { loop: { used: 3, limit: 8 }, investigation: { used: 12, limit: 40 } }, note: 'Shared by all judges.' } }} />)
    expect(screen.getByText(/3 of 8 improvement loops and 12 of 40 investigations/)).toBeInTheDocument()
    expect(screen.getByText('Shared by all judges.')).toBeInTheDocument()
  })
  it('ago reads naturally', () => {
    const now = Date.parse('2026-07-15T12:00:00Z')
    expect([ago('2026-07-15T11:59:50Z', now), ago('2026-07-15T11:59:00Z', now), ago('2026-07-15T11:15:00Z', now), ago('2026-07-15T09:00:00Z', now)]).toEqual(['just now', '1 minute ago', '45 minutes ago', '3 hours ago'])
  })
})
