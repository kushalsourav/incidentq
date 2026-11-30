/**
 * Task 20.8 (Requirements 14.4, 14.5, 24.7): in a public demo (read-only API, no model variable) the X-Ray page, both lenses and the
 * evidence page render from stored data alone and issue only GET requests, including while the user selects, filters and clears.
 * The Playwright harness has no read-only project (it would need a second backend and Next.js server), so this is pinned at component level.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Evidence, Health, Incident } from '@/lib/api'
import { AppProvider } from '../AppProvider'
import { AppShell } from '../AppShell'
import { IncidentsScreen } from '../screens'
import { XRayScreen } from './XRayScreen'

const MODEL_VARIABLES = ['INCIDENTIQ_MODEL_PROVIDER', 'INCIDENTIQ_MODEL_ID', 'INCIDENTIQ_MODEL_API_KEY', 'INCIDENTIQ_MODEL_BASE_URL', 'OPENROUTER_API_KEY']
const MODEL = 'nvidia/nemotron-3.5-super-vl:free'
const health: Health = { status: 'ok', phase: 'm5', ai_investigator_available: false, ai_investigator_reason: 'Read-only demo instance', evaluator_version: '1.1.0', read_only: true }
const incident: Incident = { id: 'ctrl_demo', title: 'Controlled demo', source_kind: 'controlled-synthetic', status: 'open', severity: 'high', event_count: 3, created_at: '2026-11-12T10:00:00Z' }
const ev = (id: string, service: string, level: string, ts: string, message: string, line: number): Evidence => ({
  id, incident_id: 'ctrl_demo', timestamp: ts, ts_utc: ts, service, level, message, kind: 'log', attributes: '{}', source_alias: 'saved', source_file: 'case.jsonl', source_line: line,
} as Evidence)
const rows = [
  ev('ev_a', 'payment-api', 'WARN', '2026-11-12T10:01:15Z', 'Database pool active connections 18/20', 2),
  ev('ev_b', 'payment-api', 'ERROR', '2026-11-12T10:02:00Z', 'Connection pool wait timeout: all 20 connections occupied', 3),
  ev('ev_c', 'checkout-api', 'ERROR', '2026-11-12T10:02:30Z', 'upstream payment-api timed out', 4),
]
const run = {
  id: 'run_27fd846385af4477', incident_id: 'ctrl_demo', status: 'succeeded', failure_reason: null, created_at: '2026-11-29T07:20:19+00:00', started_at: '2026-11-29T07:20:19+00:00', finished_at: '2026-11-29T07:20:40+00:00',
  agent_config_version: 'v1', agent_config_hash: 'abcdef1234567890', provider: 'openrouter', model_id: MODEL, temperature: 0, limits: {}, prompt_hash: 'p', tokens_in: 900, tokens_out: 120,
  served_models: [MODEL], upstream_providers: [], citation_errors: [], content_hash: 'h', citations: [], latest_evaluation: null,
  answer: { status: 'diagnosed', summary: 'Pool exhausted.', root_cause: 'payment-api connection pool exhaustion', root_cause_evidence_ids: ['ev_b'], hypotheses: [], claims: [], next_checks: [], confidence: 0.7 },
}
const evaluation = {
  id: 'eval_7cec', run_id: run.id, incident_id: 'ctrl_demo', created_at: '2026-11-29T07:25:00+00:00', evaluator_version: '1.1.0', scoring_config_version: 'v1', scoring_config_hash: 'ffeedd',
  run_content_hash: 'h', verification_status: 'unverified', label_hash: null, overall_score: 61.5, score_cap_applied: false, agent_config_version: 'v1', metrics: [], failures: [],
  score: { score_basis: 'process_only', score_note: 'Process and evidence-quality score only; root-cause accuracy is unverified.', scored_metrics: [] },
}

/** Answers every stored-data GET the screens make. Anything else is recorded and answered 404, so a stray read or write fails an assertion. */
function mockApi() {
  const calls: { url: string; method: string }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET' })
    const p = new URL(String(url), 'http://x').pathname
    const ok = (body: unknown) => new Response(JSON.stringify(body))
    if (p === '/health') return ok(health)
    if (p === '/api/incidents') return ok({ items: [incident] })
    if (p === '/api/notifications') return ok({ unread: 0 })
    if (p === '/api/incidents/ctrl_demo') return ok(incident)
    if (p === '/api/incidents/ctrl_demo/evidence') return ok({ items: rows, total: rows.length, limit: 500, offset: 0, truncated: false })
    if (p === '/api/incidents/ctrl_demo/investigations') return ok({ items: [run] })
    if (p === `/api/investigations/${run.id}`) return ok(run)
    if (p === `/api/investigations/${run.id}/evaluations`) return ok({ items: [evaluation] })
    return new Response(JSON.stringify({ detail: `unmocked ${p}` }), { status: 404 })
  }))
  return calls
}

beforeEach(() => { for (const name of MODEL_VARIABLES) vi.stubEnv(name, undefined as unknown as string) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('X-Ray in public-demo mode with no model variables', () => {
  it('has no model variable in the test environment', () => {
    for (const name of MODEL_VARIABLES) expect(process.env[name]).toBeUndefined()
  })

  it('renders the canvas, the saved run and the evaluation from stored data, and issues only GET requests while the user selects and clears', async () => {
    const calls = mockApi()
    render(<AppProvider><AppShell><XRayScreen incidentId="ctrl_demo" /></AppShell></AppProvider>)
    expect(await screen.findByText(/Read-only demo: you can browse saved incidents/)).toBeInTheDocument()
    await screen.findByRole('region', { name: 'Incident evidence timeline' })
    await userEvent.click(await screen.findByRole('tab', { name: /^Investigation/ }))  // Task 21.2: the lenses are tabs
    const lens = await screen.findByRole('region', { name: 'Investigation Lens' })
    expect(await within(lens).findByText('payment-api connection pool exhaustion')).toBeInTheDocument()
    expect(lens).toHaveTextContent(/saved run, not live/i)
    expect(lens).toHaveTextContent(MODEL)
    await userEvent.click(screen.getByRole('tab', { name: /^Trust/ }))
    const trust = screen.getByRole('region', { name: 'Trust Lens' })
    await waitFor(() => expect(trust).toHaveTextContent(/accuracy unverified|unverified/i))
    expect(trust).toHaveTextContent(/self-reported by the model, not independently verified/)

    await userEvent.click(screen.getByRole('tab', { name: /^Investigation/ }))
    await userEvent.click(within(lens).getAllByRole('button', { name: 'Select evidence ev_b on the canvas' })[0])
    // A cited id keeps the user in the Investigation tab and shows a one-line summary; the full inspector is one click away.
    await userEvent.click(within(screen.getByRole('group', { name: 'Selected event' })).getByRole('button', { name: 'Open full inspector' }))
    const inspector = screen.getByRole('complementary', { name: 'Event inspector' })
    expect(within(inspector).getByTestId('inspector-message')).toHaveTextContent('Connection pool wait timeout: all 20 connections occupied')
    await userEvent.keyboard('{Escape}')
    expect(screen.getByText(/Select an event on the canvas/)).toBeInTheDocument()

    expect(calls.length).toBeGreaterThan(5)
    expect(calls.map(c => c.method)).toEqual(calls.map(() => 'GET'))
    expect(calls.some(c => /^\/api\/evaluations(\/|$)/.test(c.url))).toBe(false)
    expect(screen.queryByRole('button', { name: /run investigation|evaluate run|start/i })).not.toBeInTheDocument()
  })

  it('shows a saved-run incident with its stored evidence on the evidence page, with GET requests only', async () => {
    const calls = mockApi()
    render(<AppProvider><AppShell><IncidentsScreen incidentId="ctrl_demo" /></AppShell></AppProvider>)
    expect(await screen.findByText('Connection pool wait timeout: all 20 connections occupied')).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: /X-Ray/ }).some(a => a.getAttribute('href') === '/xray/ctrl_demo')).toBe(true)
    expect(calls.map(c => c.method)).toEqual(calls.map(() => 'GET'))
  })
})
