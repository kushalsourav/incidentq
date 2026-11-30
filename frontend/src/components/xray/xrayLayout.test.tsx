/**
 * Task 21.2 (Requirements 12.1, 14.4, 24.7): behaviour added by the targeted layout fixes from the visual review.
 * Tabbed side panel (Event / Investigation / Trust), the selected-event summary, collapsible filters, lane labels outside the scroller,
 * the horizontal-scroll hint, the Trust Lens tone and the other-runs hint. Layout-only styling is not tested here.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Evidence } from '@/lib/api'
import { XRayScreen } from './XRayScreen'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

let line = 0
const ev = (id: string, service: string, level: string, ts: string | null, message: string): Evidence => ({
  id, incident_id: 'inc1', timestamp: ts, ts_utc: ts, service, level, message, kind: 'log', attributes: '{}', source_alias: 'app-logs', source_file: 'case.jsonl', source_line: ++line,
} as Evidence)
const rows: Evidence[] = [
  ev('e1', 'db', 'ERROR', '2026-11-12T10:00:00Z', 'pool exhausted'),
  ev('e2', 'api', 'WARN', '2026-11-12T10:00:30Z', 'slow upstream'),
  ev('e3', 'api', 'INFO', '2026-11-12T10:05:00Z', 'recovered'),
  ev('e4', 'db', 'FATAL', '2026-11-12T10:10:00Z', 'db crashed'),
]
const answer = (o: Record<string, unknown> = {}) => ({
  status: 'diagnosed', summary: 'Pool exhausted under load.', root_cause: 'db connection pool exhaustion', root_cause_evidence_ids: ['e1'],
  hypotheses: [], claims: [], next_checks: [], confidence: 0.8, ...o,
})
const run = (id: string, o: Record<string, unknown> = {}) => ({
  id, incident_id: 'inc1', status: 'succeeded', failure_reason: null, created_at: '2026-11-12T11:00:00+00:00', started_at: null, finished_at: null,
  agent_config_version: 'v1', agent_config_hash: 'abcdef0123456789', provider: 'openai_compatible', model_id: 'protocol-stub', temperature: 0, limits: {}, prompt_hash: 'p', tokens_in: 1, tokens_out: 1,
  served_models: [], upstream_providers: [], answer: answer(), citation_errors: [], content_hash: 'c', citations: [], latest_evaluation: null, ...o,
})
const evaluation = (o: Record<string, unknown> = {}) => ({
  id: 'eval_1', run_id: 'run_1', incident_id: 'inc1', created_at: '2026-11-12T12:00:00+00:00', evaluator_version: '1.1.0', scoring_config_version: 'v1', scoring_config_hash: '0123456789abcdef',
  run_content_hash: 'c', verification_status: 'unverified', label_hash: null, overall_score: 72.5, score_cap_applied: false, agent_config_version: 'v1',
  score: { score_basis: 'process_only', score_note: 'note', scored_metrics: [] }, metrics: [], failures: [], ...o,
})

function stub(f: { runs?: unknown[]; evals?: Record<string, unknown[]> } = {}) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = new URL(String(url), 'http://x')
    const ok = (body: unknown) => new Response(JSON.stringify(body))
    if (u.pathname === '/api/incidents/inc1/evidence') return ok({ items: rows, total: rows.length, limit: 500, offset: 0, truncated: false })
    if (u.pathname === '/api/incidents/inc1') return ok({ id: 'inc1', title: 'Checkout outage' })
    if (u.pathname === '/api/incidents/inc1/investigations') return ok({ items: f.runs ?? [] })
    const evs = /^\/api\/investigations\/([^/]+)\/evaluations$/.exec(u.pathname)
    if (evs) return ok({ items: f.evals?.[evs[1]] ?? [] })
    const one = /^\/api\/investigations\/([^/]+)$/.exec(u.pathname)
    if (one) { const r = (f.runs ?? []).find(x => (x as { id: string }).id === one[1]); return r ? ok(r) : new Response('{}', { status: 404 }) }
    return new Response('{}', { status: 404 })
  }))
}
async function open(f: Parameters<typeof stub>[0] = {}) {
  stub(f)
  render(<XRayScreen incidentId="inc1" />)
  await screen.findByRole('region', { name: 'Incident evidence timeline' })
}
const tab = (name: RegExp | string) => screen.getByRole('tab', { name })
const canvasMarker = (name: RegExp) => screen.getByRole('button', { name })

describe('tabbed side panel', () => {
  it('has Event, Investigation and Trust tabs; Event is selected first and only its panel is available', async () => {
    await open()
    const list = screen.getByRole('tablist', { name: /inspector and lenses/i })
    expect(within(list).getAllByRole('tab').map(t => t.textContent)).toEqual(['Event', 'Investigation', 'Trust'])
    expect(tab('Event')).toHaveAttribute('aria-selected', 'true')
    expect(tab(/^Investigation/)).toHaveAttribute('aria-selected', 'false')
    const panel = screen.getByRole('tabpanel', { name: 'Event' })
    expect(panel).toHaveTextContent('Select an event on the canvas')
    expect(tab('Event')).toHaveAttribute('aria-controls', panel.id)
    expect(screen.queryByRole('region', { name: 'Investigation Lens' })).not.toBeInTheDocument()  // inactive panels are hidden, not removed
    expect(screen.queryByRole('region', { name: 'Trust Lens' })).not.toBeInTheDocument()
    expect(document.querySelector('[aria-label="Investigation Lens"]')).not.toBeNull()  // still mounted, so the canvas rings keep working
  })

  it('switches panels on click and keeps one tab stop (roving tabindex)', async () => {
    await open()
    await userEvent.click(tab(/^Investigation/))
    expect(screen.getByRole('tabpanel', { name: /^Investigation/ })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Investigation Lens' })).toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: 'Event inspector' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('tab').filter(t => t.getAttribute('tabindex') === '0').map(t => t.textContent)).toEqual(['Investigation'])
    await userEvent.click(tab(/^Trust/))
    expect(screen.getByRole('region', { name: 'Trust Lens' })).toBeInTheDocument()
  })

  it('moves between tabs with the arrow keys, Home and End, wrapping at the ends', async () => {
    await open()
    tab('Event').focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(tab(/^Investigation/)).toHaveFocus()
    expect(tab(/^Investigation/)).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{End}')
    expect(tab(/^Trust/)).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{ArrowRight}')
    expect(tab('Event')).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(tab(/^Trust/)).toHaveFocus()
    await userEvent.keyboard('{Home}')
    expect(tab('Event')).toHaveAttribute('aria-selected', 'true')
  })

  it('shows the cited and flagged counts on the tab labels once the saved run and evaluation are read', async () => {
    await open({ runs: [run('run_1', { citation_errors: [{ ref: 'root_cause', evidence_id: 'e2', reason: 'wrong_incident' }], answer: answer({ claims: [{ text: 'c', evidence_ids: ['e2'] }] }) })],
      evals: { run_1: [evaluation({ failures: [{ code: 'UNSUPPORTED_CLAIM', severity: 'high', message: 'm', refs: { steps: [], evidence_ids: ['e3', 'e4'] } }] })] } })
    expect(await screen.findByRole('tab', { name: 'Investigation · 2 cited, 1 rejected' })).toBeInTheDocument()
    expect(await screen.findByRole('tab', { name: 'Trust · 2 flagged' })).toBeInTheDocument()
  })

  it('puts the tabs directly under the canvas and before the legend in reading order', async () => {
    await open()
    const canvas = screen.getByRole('region', { name: 'Incident evidence timeline' })
    const tabs = screen.getByRole('tablist')
    const legend = screen.getByRole('list', { name: 'Marker legend' })
    expect(canvas.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(tabs.compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('selecting an event while a lens tab is open', () => {
  const diagnosed = run('run_1')
  it('keeps the user on the Investigation tab, selects the event on the canvas and shows a one-line summary with a way to the full inspector', async () => {
    await open({ runs: [diagnosed] })
    await userEvent.click(tab(/^Investigation/))
    expect(screen.queryByRole('group', { name: 'Selected event' })).not.toBeInTheDocument()
    expect(screen.getByText(/No event selected/)).toBeInTheDocument()  // the row is always there on a lens tab, so selecting does not shift the content under the pointer
    await userEvent.click(within(screen.getByRole('region', { name: 'Investigation Lens' })).getAllByRole('button', { name: 'Select evidence e1 on the canvas' })[0])
    expect(tab(/^Investigation/)).toHaveAttribute('aria-selected', 'true')            // the place is not lost
    expect(canvasMarker(/^Error event, db/)).toHaveAttribute('aria-pressed', 'true')
    const summary = screen.getByRole('group', { name: 'Selected event' })
    expect(summary).toHaveTextContent('e1')
    expect(summary).toHaveTextContent('db')
    expect(summary).toHaveTextContent('pool exhausted')
    expect(screen.queryByRole('complementary', { name: 'Event inspector' })).not.toBeInTheDocument()
    await userEvent.click(within(summary).getByRole('button', { name: 'Open full inspector' }))
    expect(tab('Event')).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByTestId('inspector-message')).toHaveTextContent('pool exhausted')
    expect(screen.queryByRole('group', { name: 'Selected event' })).not.toBeInTheDocument()  // the full inspector is showing, so no summary
  })

  it('shows the same summary when the event is picked on the canvas while a lens tab is open, and Escape removes it', async () => {
    await open({ runs: [diagnosed] })
    await userEvent.click(tab(/^Trust/))
    await userEvent.click(canvasMarker(/^Warn event, api/))
    expect(tab(/^Trust/)).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('group', { name: 'Selected event' })).toHaveTextContent('slow upstream')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('group', { name: 'Selected event' })).not.toBeInTheDocument()
  })
})

describe('collapsible filters', () => {
  it('is expanded by default on a wide screen, collapses to a one-line bar that keeps the match count, and keeps the filters while collapsed', async () => {
    await open()
    const toggle = screen.getByRole('button', { name: /^Filters/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(within(screen.getByRole('group', { name: 'Services' })).getByRole('button', { name: 'api' }))
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('group', { name: 'Services' })).not.toBeInTheDocument()
    expect(screen.getByText('2 of 4 loaded events match')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Reset filters/ })).toBeEnabled()
    await userEvent.click(toggle)
    expect(within(screen.getByRole('group', { name: 'Services' })).getByRole('button', { name: 'api' })).toHaveAttribute('aria-pressed', 'false')  // filter survived the collapse
  })

  it('starts collapsed on a narrow screen', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }))
    await open()
    expect(screen.getByRole('button', { name: /^Filters/ })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText('Evidence kind')).not.toBeInTheDocument()
  })
})

describe('canvas: lane labels and horizontal scroll', () => {
  it('draws the lane labels in a column outside the scrolling plot, so they stay when the plot scrolls', async () => {
    await open()
    const labels = screen.getByTestId('xray-lane-labels')
    const scroller = screen.getByTestId('xray-scroll')
    expect(scroller.contains(labels)).toBe(false)
    for (const s of ['db', 'api']) expect(within(labels).getByText(s)).toBeInTheDocument()
    expect(scroller.querySelector('svg text')?.textContent).not.toMatch(/^(db|api)$/)
    expect(screen.getByRole('group', { name: 'Lane db, 2 events' })).toBeInTheDocument()  // the lane stays named for assistive technology
  })

  it('makes the scroller keyboard-focusable and labelled, and says so when the plot is wider than the screen', async () => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(300)
    vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(700)
    await open()
    const scroller = screen.getByTestId('xray-scroll')
    expect(scroller).toHaveAttribute('tabindex', '0')
    expect(scroller).toHaveAttribute('aria-label', expect.stringMatching(/scrolls? horizontally/i))
    expect(await screen.findByText('Scroll to see more of the timeline')).toBeInTheDocument()
  })

  it('shows no scroll hint when the plot fits', async () => {
    await open()
    expect(screen.queryByText('Scroll to see more of the timeline')).not.toBeInTheDocument()
  })
})

describe('Trust Lens tone', () => {
  const trustTab = async () => { await userEvent.click(tab(/^Trust/)) }
  const withEval = async (e: Record<string, unknown>, r = run('run_1')) => { await open({ runs: [r], evals: { run_1: [e] } }); await trustTab() }

  it('does not use the success tone for "Verified" when nothing was scored, and says there is no answer to score', async () => {
    await withEval(evaluation({ verification_status: 'verified', overall_score: null, score: { score_basis: 'labeled', score_note: 'n', scored_metrics: [] } }), run('run_1', { status: 'failed', failure_reason: 'answer_invalid', answer: null }))
    const status = await screen.findByTestId('trust-status')
    expect(status).toHaveAttribute('data-tone', 'neutral')
    expect(status).toHaveTextContent('Verification: Verified')
    expect(screen.getByTestId('trust-score')).toHaveTextContent('Not scored')
    expect(screen.getByTestId('trust-score')).toHaveTextContent('no answer to score')
  })

  it('uses the warning tone and a prominent cap line when the score cap applied', async () => {
    await withEval(evaluation({ verification_status: 'verified', overall_score: 40, score_cap_applied: true }))
    const status = await screen.findByTestId('trust-status')
    expect(status).toHaveAttribute('data-tone', 'warn')
    expect(screen.getByTestId('trust-cap')).toHaveTextContent('Score cap applied')
    expect(screen.getByTestId('trust-score')).toHaveTextContent('40.0 / 100')
    expect(screen.getByTestId('trust-score')).toHaveTextContent('capped')
  })

  it('keeps the success tone only for a verified evaluation that has a score and no cap', async () => {
    await withEval(evaluation({ verification_status: 'verified', overall_score: 90.9 }))
    expect(await screen.findByTestId('trust-status')).toHaveAttribute('data-tone', 'ok')
  })
})

describe('Investigation Lens: other saved runs', () => {
  it('says how many other saved runs have a diagnosis when the shown run does not', async () => {
    const newest = run('run_new', { created_at: '2026-11-12T13:00:00+00:00', status: 'limit_reached', failure_reason: 'max_tool_calls', answer: null })
    await open({ runs: [run('run_a', { created_at: '2026-11-12T10:00:00+00:00' }), run('run_b', { created_at: '2026-11-12T09:00:00+00:00' }), newest] })
    await userEvent.click(tab(/^Investigation/))
    const lens = screen.getByRole('region', { name: 'Investigation Lens' })
    await waitFor(() => expect(lens).toHaveTextContent('2 other saved runs have a diagnosis'))
    expect(lens).toHaveTextContent('choose in the run selector')
  })

  it('stays silent when the shown run has a diagnosis or no other run does', async () => {
    await open({ runs: [run('run_a'), run('run_b', { created_at: '2026-11-12T09:00:00+00:00', answer: null, status: 'failed', failure_reason: 'x' })] })
    await userEvent.click(tab(/^Investigation/))
    await screen.findByText('db connection pool exhaustion')
    expect(screen.getByRole('region', { name: 'Investigation Lens' })).not.toHaveTextContent('have a diagnosis')
  })
})
