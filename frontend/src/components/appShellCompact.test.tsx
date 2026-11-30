/** Task 21.2: on the X-Ray route the generic hero, the three KPI tiles and the long banner are collapsed so the canvas is on the first screen. Other routes are unchanged. */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Health } from '@/lib/api'
import { AppProvider } from './AppProvider'
import { AppShell } from './AppShell'

const path = vi.hoisted(() => ({ value: '/incidents' }))
vi.mock('next/navigation', () => ({ usePathname: () => path.value, useRouter: () => ({ push: vi.fn() }) }))

const health: Health = { status: 'ok', phase: 'm5', ai_investigator_available: false, ai_investigator_reason: 'Read-only demo instance', evaluator_version: '1.1.0', read_only: true }
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const p = new URL(String(url), 'http://x').pathname
    if (p === '/health') return new Response(JSON.stringify(health))
    if (p === '/api/incidents') return new Response(JSON.stringify({ items: [] }))
    if (p === '/api/notifications') return new Response(JSON.stringify({ unread: 0 }))
    return new Response('{}', { status: 404 })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('AppShell header', () => {
  it('keeps the full hero, the KPI tiles and the long description on ordinary screens', async () => {
    path.value = '/incidents'
    render(<AppProvider><AppShell><p>body</p></AppShell></AppProvider>)
    expect(await screen.findByText(/Read-only demo: you can browse saved incidents/)).toBeInTheDocument()
    expect(screen.getByText('INCIDENT COMMAND CENTER')).toBeInTheDocument()
    expect(screen.getByText('Mean evaluation score')).toBeInTheDocument()
    expect(screen.getByText(/Local development only; the API is unauthenticated/)).toBeInTheDocument()
  })

  it('collapses them on the X-Ray route, keeping the heading, the read-only notice and the controls', async () => {
    path.value = '/xray/inc1'
    render(<AppProvider><AppShell><p>body</p></AppShell></AppProvider>)
    expect(await screen.findByText(/Read-only demo: you can browse saved incidents/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Observe the evidence. Test the diagnosis.')
    expect(screen.queryByText('INCIDENT COMMAND CENTER')).not.toBeInTheDocument()
    expect(screen.queryByText('Mean evaluation score')).not.toBeInTheDocument()
    expect(screen.queryByText(/Investigations call the configured model/)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Refresh/ })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Notifications/ })).toBeInTheDocument()
  })
})
