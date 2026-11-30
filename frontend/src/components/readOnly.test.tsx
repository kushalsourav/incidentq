/**
 * The shared read-only helper (public-demo prerequisite B). Written, not run (owner instruction).
 * Outside read-only mode nothing changes; the server still refuses writes with 403 whatever the UI shows.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Health } from '@/lib/api'
import { AppProvider } from './AppProvider'
import { EvaluationLab } from './EvaluationLab'
import { READ_ONLY_TITLE, WriteOnly, isReadOnly, useReadOnly, writeGuard } from './readOnly'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const health = (readOnly: boolean | undefined): Health => ({ status: 'ok', phase: 'm5', ai_investigator_available: false, ai_investigator_reason: null, evaluator_version: '1.1.0', read_only: readOnly })

function mockHealth(readOnly: boolean | undefined) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const routes: Record<string, unknown> = {
      '/health': health(readOnly), '/api/incidents': { items: [] }, '/api/notifications?limit=1': { unread: 0 },
      '/api/incidents/i1/investigations': { items: [{ id: 'run_1', incident_id: 'i1', status: 'succeeded', created_at: '2026-11-29T07:20:19Z', agent_config_version: 'v1', model_id: 'm', latest_evaluation: null }] },
      '/api/investigations/run_1/evaluations': { items: [] },
    }
    return url in routes ? new Response(JSON.stringify(routes[url]), { status: 200 }) : new Response(JSON.stringify({ detail: `unmocked ${url}` }), { status: 404 })
  }))
}

function Probe() { return <p>{useReadOnly() ? 'read-only' : 'writable'}</p> }

describe('isReadOnly and writeGuard', () => {
  it('is read-only only when health says read_only is exactly true', () => {
    expect(isReadOnly(health(true))).toBe(true)
    for (const h of [health(false), health(undefined), null, undefined]) expect(isReadOnly(h)).toBe(false)
  })
  it('in read-only mode disables the control and explains why, whatever its own state', () => {
    expect(writeGuard(true)).toEqual({ disabled: true, title: READ_ONLY_TITLE, 'aria-description': READ_ONLY_TITLE })
    expect(writeGuard(true, false)).toMatchObject({ disabled: true })
    expect(READ_ONLY_TITLE).toBe('Read-only demo: changes are disabled')
  })
  it('outside read-only mode passes the control\'s own disabled state through and adds no title', () => {
    expect(writeGuard(false)).toEqual({ disabled: false })
    expect(writeGuard(false, true)).toEqual({ disabled: true })
  })
})

describe('useReadOnly and WriteOnly', () => {
  it('is false outside <AppProvider>, so isolated components keep rendering as before', () => {
    render(<Probe />)
    expect(screen.getByText('writable')).toBeInTheDocument()
    render(<WriteOnly fallback={<span>fallback</span>}><button type="button">write</button></WriteOnly>)
    expect(screen.getByRole('button', { name: 'write' })).toBeInTheDocument()
  })
  it('follows /health: read-only hides the children and shows the fallback', async () => {
    mockHealth(true)
    render(<AppProvider><Probe /><WriteOnly fallback={<span>fallback</span>}><button type="button">write</button></WriteOnly></AppProvider>)
    expect(await screen.findByText('read-only')).toBeInTheDocument()
    expect(screen.getByText('fallback')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'write' })).not.toBeInTheDocument()
  })
  it('follows /health: a writable backend shows the children and no fallback', async () => {
    mockHealth(false)
    render(<AppProvider><Probe /><WriteOnly fallback={<span>fallback</span>}><button type="button">write</button></WriteOnly></AppProvider>)
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith('/health', undefined))
    expect(await screen.findByText('writable')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'write' })).toBeInTheDocument()
    expect(screen.queryByText('fallback')).not.toBeInTheDocument()
  })
})

describe('a real write control follows the helper', () => {
  it('Evaluate run stays enabled and has no read-only title when the backend is writable', async () => {
    mockHealth(false)
    render(<AppProvider><EvaluationLab incidentId="i1" runId="run_1" /></AppProvider>)
    const button = await screen.findByRole('button', { name: /Evaluate run/ })
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith('/health', undefined))
    expect(button).toBeEnabled()
    expect(button).not.toHaveAttribute('title')
  })
  it('Evaluate run is disabled with the explanation when the backend is read-only', async () => {
    mockHealth(true)
    render(<AppProvider><EvaluationLab incidentId="i1" runId="run_1" /></AppProvider>)
    const button = await screen.findByRole('button', { name: /Evaluate run/ })
    await waitFor(() => expect(button).toBeDisabled())
    expect(button).toHaveAttribute('title', READ_ONLY_TITLE)
  })
})
