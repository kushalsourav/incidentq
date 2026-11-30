import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Evidence } from '@/lib/api'
import { XRayScreen } from './XRayScreen'
import { readEvaluation, verificationView } from './TrustLens'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

let line = 0
const ev = (id: string, service: string, level: string, ts: string | null, message: string, o: Partial<Evidence> = {}): Evidence => ({
  id, incident_id: 'inc1', timestamp: ts, ts_utc: ts, service, level, message, kind: 'log', attributes: '{}', source_alias: 'app-logs', source_file: 'case.jsonl', source_line: ++line, ...o,
} as Evidence)
const MESSAGE = 'pool exhausted'
const rows: Evidence[] = [
  ev('e1', 'db', 'ERROR', '2026-11-12T10:00:00Z', MESSAGE),
  ev('e2', 'api', 'WARN', '2026-11-12T10:00:30Z', 'slow upstream'),
  ev('w1', 'web', 'INFO', '2026-11-12T10:03:00Z', 'request a'),
  ev('w2', 'web', 'ERROR', '2026-11-12T10:03:02Z', 'request b failed'),
  ev('w3', 'web', 'INFO', '2026-11-12T10:03:03Z', 'request c'),
  ev('e3', 'api', 'INFO', '2026-11-12T10:05:00Z', 'recovered'),
  ev('e4', 'db', 'FATAL', '2026-11-12T10:10:00Z', 'db crashed'),
]

const answer = (o: Record<string, unknown> = {}) => ({
  status: 'diagnosed', summary: 'Pool exhausted under load.', root_cause: 'db connection pool exhaustion', root_cause_evidence_ids: ['e1'],
  hypotheses: [], claims: [{ text: 'the database was saturated', evidence_ids: ['e1', 'ghost'] }], next_checks: ['Check the pool size'], confidence: 0.82, ...o,
})
const run = (id: string, o: Record<string, unknown> = {}) => ({
  id, incident_id: 'inc1', status: 'succeeded', failure_reason: null, created_at: '2026-11-12T11:00:00+00:00', started_at: '2026-11-12T11:00:01+00:00', finished_at: '2026-11-12T11:00:09+00:00',
  agent_config_version: 'v1', agent_config_hash: 'abcdef0123456789', provider: 'openai_compatible', model_id: 'protocol-stub', temperature: 0, limits: {}, prompt_hash: 'p', tokens_in: 120, tokens_out: 45,
  served_models: ['stub-served-1'], upstream_providers: [], answer: answer(), citation_errors: [], content_hash: 'c', citations: [], latest_evaluation: null, ...o,
})
const metric = (id: string, status: string, o: Record<string, unknown> = {}) => ({ id, status, value: null, criteria: 'c', details: {}, refs: { steps: [], evidence_ids: [] }, ...o })
const evaluation = (o: Record<string, unknown> = {}) => ({
  id: 'eval_1', run_id: 'run_1', incident_id: 'inc1', created_at: '2026-11-12T12:00:00+00:00', evaluator_version: '1.1.0', scoring_config_version: 'v1', scoring_config_hash: '0123456789abcdef',
  run_content_hash: 'c', verification_status: 'unverified', label_hash: null, overall_score: 72.5, score_cap_applied: false, agent_config_version: 'v1',
  score: { score_basis: 'process_only', score_note: 'Process and evidence-quality score only; root-cause accuracy is unverified.', scored_metrics: [] },
  metrics: [metric('citation_integrity', 'pass', { value: 1 })], failures: [], ...o,
})

type Fixture = { runs: unknown[]; evals?: Record<string, unknown[]>; details?: Record<string, unknown> }
function stub(f: Fixture) {
  const calls: { url: string; method: string }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET' })
    const u = new URL(String(url), 'http://x')
    const ok = (body: unknown) => new Response(JSON.stringify(body))
    if (u.pathname === '/api/incidents/inc1/evidence') return ok({ items: rows, total: rows.length, limit: 500, offset: 0, truncated: false })
    if (u.pathname === '/api/incidents/inc1') return ok({ id: 'inc1', title: 'Checkout outage' })
    if (u.pathname === '/api/incidents/inc1/investigations') return ok({ items: f.runs })
    const ev = /^\/api\/investigations\/([^/]+)\/evaluations$/.exec(u.pathname)
    if (ev) return ok({ items: f.evals?.[ev[1]] ?? [] })
    const one = /^\/api\/investigations\/([^/]+)$/.exec(u.pathname)
    if (one) { const r = f.details?.[one[1]] ?? (f.runs as { id: string }[]).find(x => x.id === one[1]); return r ? ok(r) : new Response('{}', { status: 404 }) }
    return new Response('{}', { status: 404 })
  }))
  return calls
}
// Task 21.2: the lenses sit in tabs, and only the open tab is available to role queries. These helpers open the tab first, so each test keeps asserting on the lens itself.
const inv = () => { fireEvent.click(screen.getByRole('tab', { name: /^Investigation/ })); return screen.getByRole('region', { name: 'Investigation Lens' }) }
const trust = () => { fireEvent.click(screen.getByRole('tab', { name: /^Trust/ })); return screen.getByRole('region', { name: 'Trust Lens' }) }
const markers = () => [...document.querySelectorAll('[data-key]')]
async function open(f: Fixture, wait: string | RegExp = 'Investigation Lens') {
  const calls = stub(f)
  render(<XRayScreen incidentId="inc1" />)
  await screen.findByRole('region', { name: 'Incident evidence timeline' })
  if (typeof wait === 'string') await screen.findByText(wait)
  else await waitFor(() => expect(document.body).toHaveTextContent(wait))
  return calls
}

describe('Investigation Lens states', () => {
  it('says there is no saved run, with no invented content and no start button', async () => {
    await open({ runs: [] }, /No saved investigation run exists/)
    expect(within(inv()).queryByRole('button', { name: /run|start|investigate/i })).not.toBeInTheDocument()
    expect(within(inv()).getByRole('link', { name: 'Open Investigate' })).toHaveAttribute('href', '/investigate/inc1')
    expect(within(trust()).getByText(/No saved run is selected/)).toBeInTheDocument()
    expect(document.querySelector('[data-cited-ring]')).toBeNull()
  })

  it.each([
    ['queued', null, /This run is queued in the stored record/, /has not finished \(queued\)/],
    ['running', null, /This run is running in the stored record/, /has not finished \(running\)/],
    ['failed', 'interrupted_by_restart', /Run failed.*reason: interrupted by restart/s, /No evaluation yet/],
    ['timed_out', 'total_timeout', /Run timed out.*reason: total timeout/s, /No evaluation yet/],
    ['limit_reached', 'max_tool_calls', /Run stopped at a limit.*reason: max tool calls/s, /No evaluation yet/],
    ['cancelled', 'cancelled by user', /Run cancelled.*reason: cancelled by user/s, /No evaluation yet/],
  ])('shows the %s state without a diagnosis', async (status, reason, text, trustText) => {
    const r = run('run_1', { status, failure_reason: reason, answer: null })
    await open({ runs: [r] }, text)
    expect(within(inv()).queryByText(/PROBABLE ROOT CAUSE/)).not.toBeInTheDocument()
    if (reason) expect(within(inv()).getByText(/No diagnosis was produced/)).toBeInTheDocument()
    expect(await within(trust()).findByText(trustText)).toBeInTheDocument()
    expect(document.querySelector('[data-cited-ring]')).toBeNull()
  })

  it('says so when a succeeded run stored no answer', async () => {
    await open({ runs: [run('run_1', { answer: null })] }, /finished without a stored answer/)
    expect(within(inv()).queryByText(/PROBABLE ROOT CAUSE/)).not.toBeInTheDocument()
  })

  it('shows "no diagnosis" for insufficient evidence and never a root cause', async () => {
    await open({ runs: [run('run_1', { answer: answer({ status: 'insufficient_evidence', root_cause: null, root_cause_evidence_ids: [], claims: [], next_checks: [], summary: 'Too few events.' }) })] }, /Insufficient evidence: no diagnosis/)
    expect(within(inv()).getByText('Too few events.')).toBeInTheDocument()
    expect(within(inv()).queryByText(/PROBABLE ROOT CAUSE/)).not.toBeInTheDocument()
    expect(within(inv()).queryByText('db connection pool exhaustion')).not.toBeInTheDocument()
  })

  it('shows an error with retry when the run list cannot be read', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const p = new URL(String(url), 'http://x').pathname
      if (p === '/api/incidents/inc1/evidence') return new Response(JSON.stringify({ items: rows, total: rows.length, limit: 500, offset: 0, truncated: false }))
      if (p === '/api/incidents/inc1/investigations') return new Response(JSON.stringify({ detail: 'database is locked' }), { status: 500 })
      return new Response('{}', { status: 404 })
    }))
    render(<XRayScreen incidentId="inc1" />)
    expect(await screen.findByText(/Could not load saved runs: database is locked/)).toBeInTheDocument()
    expect(within(inv()).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})

describe('Investigation Lens: a diagnosed saved run', () => {
  const diagnosed = run('run_1', {
    answer: answer({ hypotheses: [{ statement: 'A slow upstream caused it', stance: 'rejected', evidence_ids: ['e2'] }, { statement: 'Pool too small', stance: 'supported', evidence_ids: ['e1'] }] }),
    citation_errors: [{ ref: 'hypothesis:0', evidence_id: 'e2', reason: 'wrong_incident' }],
  })

  it('shows the root cause as AI-inferred, with saved-run provenance and the self-reported confidence', async () => {
    await open({ runs: [diagnosed] }, 'db connection pool exhaustion')
    const lens = inv()
    expect(within(lens).getByText(/PROBABLE ROOT CAUSE \(AI-INFERRED, NOT VERIFIED HERE\)/)).toBeInTheDocument()
    expect(within(lens).getByText(/Saved run, not live\. Read from the stored record/)).toBeInTheDocument()
    for (const t of ['run_1', 'openai_compatible / protocol-stub', 'stub-served-1', 'v1', 'config hash abcdef01', '2026-11-12T11:00:00Z UTC', '120 in, 45 out']) expect(lens).toHaveTextContent(t)
    expect(within(lens).getByTestId('lens-confidence')).toHaveTextContent('Model confidence 82% is self-reported by the model, not independently verified.')
    expect(within(lens).getByText('Check the pool size')).toBeInTheDocument()
    expect(within(lens).getByText('the database was saturated')).toBeInTheDocument()
  })

  it('rings the cited events on the canvas with a shape other than colour, and adds legend entries', async () => {
    await open({ runs: [diagnosed] }, 'db connection pool exhaustion')
    await waitFor(() => expect(document.querySelector('[data-cited-ring="valid"]')).not.toBeNull())
    const valid = [...document.querySelectorAll('[data-cited-ring="valid"]')].map(n => n.closest('[data-event-id]')?.getAttribute('data-event-id'))
    const bad = [...document.querySelectorAll('[data-cited-ring="invalid"]')].map(n => n.closest('[data-event-id]')?.getAttribute('data-event-id'))
    expect(valid).toEqual(['e1'])
    expect(bad).toEqual(['e2'])
    expect(document.querySelector('[data-cited-ring="valid"]')?.getAttribute('stroke-dasharray')).not.toBe(document.querySelector('[data-cited-ring="invalid"]')?.getAttribute('stroke-dasharray'))
    const legend = screen.getByRole('list', { name: 'Marker legend' })
    expect(legend).toHaveTextContent('Cited by the saved run(dashed ring)')
    expect(legend).toHaveTextContent('Cited, citation rejected(dotted ring)')
    expect(screen.getByRole('button', { name: /^Error event, db.*\(cited by the saved run\)$/ })).toBeInTheDocument()
  })

  it('selects the same event on the canvas when a cited chip is clicked', async () => {
    await open({ runs: [diagnosed] }, 'db connection pool exhaustion')
    expect(screen.getByText(/Select an event on the canvas/)).toBeInTheDocument()
    await userEvent.click(within(inv()).getAllByRole('button', { name: 'Select evidence e1 on the canvas' })[0])
    expect(screen.getByTestId('inspector-message').textContent).toBe(MESSAGE)
    expect(screen.getByRole('button', { name: /^Error event, db/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /^Error event, db/ })).toHaveFocus()
    expect(within(inv()).getAllByRole('button', { name: 'Select evidence e1 on the canvas' })[0]).toHaveAttribute('aria-pressed', 'true')
  })

  it('opens the cluster that holds a cited event and selects it', async () => {
    await open({ runs: [run('run_1', { answer: answer({ root_cause_evidence_ids: ['w2'], claims: [] }) })] }, 'db connection pool exhaustion')
    await userEvent.click(within(inv()).getByRole('button', { name: 'Select evidence w2 on the canvas' }))
    expect(screen.getByRole('region', { name: 'Cluster members' })).toBeInTheDocument()
    expect(screen.getByTestId('inspector-message')).toHaveTextContent('request b failed')
  })

  it('shows an invalid citation with its reason and a citation missing from the loaded evidence', async () => {
    await open({ runs: [diagnosed] }, 'db connection pool exhaustion')
    const invalid = within(inv()).getByRole('region', { name: 'Invalid citations' })
    expect(invalid).toHaveTextContent('e2')
    expect(invalid).toHaveTextContent('invalid: wrong incident')
    const ghost = within(inv()).getByRole('button', { name: /^Evidence ghost is not in the loaded evidence/ })
    expect(ghost).toBeDisabled()
    expect(within(inv()).getAllByText('not in loaded evidence').length).toBeGreaterThan(0)
    expect(within(inv()).getByText(/1 cited id is not in the loaded evidence \(ghost\)/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^Warn event, api/ }))
    expect(screen.getByText(/the citation check rejected it. Reason: wrong incident/)).toBeInTheDocument()
  })

  it('renders hypotheses with their stance and ids only when they are stored', async () => {
    await open({ runs: [diagnosed] }, 'db connection pool exhaustion')
    const lens = inv()
    expect(within(lens).getByText('Hypotheses (as stored)')).toBeInTheDocument()
    expect(within(lens).getByText('A slow upstream caused it')).toBeInTheDocument()
    expect(within(lens).getByText('rejected')).toBeInTheDocument()
    expect(within(lens).getByText('Evidence cited against:')).toBeInTheDocument()
    expect(within(lens).getByText('Evidence cited as support:')).toBeInTheDocument()
    cleanup()
    await open({ runs: [run('run_2')] }, 'db connection pool exhaustion')
    expect(within(inv()).queryByText(/Hypotheses/)).not.toBeInTheDocument()
  })

  it('"Show only cited events" limits the canvas to cited events', async () => {
    await open({ runs: [diagnosed] }, 'db connection pool exhaustion')
    expect(markers().length).toBeGreaterThan(2)
    await userEvent.click(within(inv()).getByRole('checkbox', { name: 'Show only cited events' }))
    expect(markers().map(m => m.getAttribute('data-event-id')).sort()).toEqual(['e1', 'e2'])
    await userEvent.click(within(inv()).getByRole('checkbox', { name: 'Show only cited events' }))
    expect(markers().length).toBeGreaterThan(2)
  })

  it('defaults to the latest run and offers a selector when several are saved', async () => {
    const newer = run('run_new', { created_at: '2026-11-12T13:00:00+00:00', status: 'failed', failure_reason: 'interrupted_by_restart', answer: null })
    const older = run('run_old', { answer: answer({ root_cause: 'older diagnosis' }) })
    const calls = await open({ runs: [older, newer] }, /Run failed/)
    const select = within(inv()).getByRole('combobox', { name: 'Saved run' })
    expect(select).toHaveValue('run_new')
    expect(within(inv()).getByRole('option', { name: /^Latest:/ })).toHaveValue('run_new')
    await userEvent.selectOptions(select, 'run_old')
    expect(await within(inv()).findByText('older diagnosis')).toBeInTheDocument()
    expect(calls.some(c => c.url === '/api/investigations/run_old')).toBe(true)
    expect(within(trust()).getByRole('link', { name: /Evaluation Lab/ })).toHaveAttribute('href', '/evaluation/inc1/run_old')
  })

  it('hides the selector for a single run', async () => {
    await open({ runs: [diagnosed] }, 'db connection pool exhaustion')
    expect(within(inv()).queryByRole('combobox')).not.toBeInTheDocument()
  })
})

describe('Trust Lens', () => {
  const base = run('run_1')
  const trustOf = (e: Record<string, unknown>[]) => ({ runs: [base], evals: { run_1: e } })

  it('says no evaluation yet, offers no button, and explains that evaluation is a separate step', async () => {
    await open(trustOf([]), /No evaluation yet/)
    const t = trust()
    expect(t).toHaveTextContent('Evaluation is a separate step')
    expect(within(t).queryByRole('button')).not.toBeInTheDocument()
    expect(within(t).getByTestId('trust-confidence')).toHaveTextContent('Model confidence 82% is self-reported by the model, not independently verified')
  })

  it('shows an unverified evaluation as "accuracy unverified" with score, note, versions and a lab link', async () => {
    await open(trustOf([evaluation()]), /Unverified/)
    const t = trust()
    expect(within(t).getByTestId('trust-status')).toHaveAttribute('data-status', 'unverified')
    expect(t).toHaveTextContent('Root-cause accuracy unverified')
    expect(within(t).getByTestId('trust-score')).toHaveTextContent('72.5 / 100')
    expect(within(t).getByTestId('trust-score-note')).toHaveTextContent('Process and evidence-quality score only')
    expect(t).toHaveTextContent('Evaluator 1.1.0 · scoring v1 (01234567) · agent config v1')
    expect(within(t).getByRole('link', { name: /Evaluation Lab/ })).toHaveAttribute('href', '/evaluation/inc1/run_1')
    expect(within(t).queryByText(/cap applied/)).not.toBeInTheDocument()
  })

  it('shows verified with a cap, no score, and withheld metrics as withheld', async () => {
    await open(trustOf([evaluation({ verification_status: 'verified', overall_score: null, score_cap_applied: true,
      score: { score_basis: 'labeled', score_note: 'Capped at 40 because of critical failure(s): UNSUPPORTED_DIAGNOSIS.', scored_metrics: [] },
      metrics: [metric('root_cause_accuracy', 'withheld', { details: { note: 'Withheld for a held-out case.' } }), metric('citation_integrity', 'pass', { value: 1 }), metric('loop_detection', 'not_applicable'), metric('execution_cost', 'unverified'),
        metric('investigation_coverage', 'not_applicable'), metric('hypothesis_quality', 'not_applicable')] })]), /Verified/)
    const t = trust()
    expect(within(t).getByTestId('trust-status')).toHaveTextContent('Verified')
    expect(within(t).getByTestId('trust-score')).toHaveTextContent('Not scored')
    expect(t).toHaveTextContent('Score cap applied')
    expect(within(t).getByTestId('trust-score-note')).toHaveTextContent('Capped at 40')
    expect(t).toHaveTextContent('1 metric is withheld for this case')
    const row = (id: string) => t.querySelector(`[data-metric="${id}"]`) as HTMLElement
    expect(row('root_cause_accuracy')).toHaveTextContent('Withheld')
    expect(row('root_cause_accuracy')).not.toHaveTextContent('%')
    expect(row('citation_integrity')).toHaveTextContent('Pass')
    expect(row('citation_integrity')).toHaveTextContent('100%')
    expect(row('loop_detection')).toHaveTextContent('Not applicable')
    expect(row('execution_cost')).toHaveTextContent('Unverified')
    expect(t).toHaveTextContent('investigation coverage and hypothesis quality metrics are not computed')
  })

  it('maps failed and shows an unknown verification status verbatim without upgrading it', async () => {
    await open(trustOf([evaluation({ verification_status: 'failed' })]), /Failed/)
    expect(within(trust()).getByTestId('trust-status')).toHaveTextContent('Failed')
    cleanup()
    await open(trustOf([evaluation({ verification_status: 'quantum_verified' })]), /Unknown status/)
    expect(within(trust()).getByTestId('trust-status')).toHaveTextContent('quantum_verified')
    expect(trust()).toHaveTextContent('it is not treated as verified')
    cleanup()
    await open(trustOf([evaluation({ verification_status: 'withheld' })]), /Withheld/)
    expect(within(trust()).getByTestId('trust-status')).toHaveTextContent('Withheld')
  })

  it('shows failure codes as served and flags their evidence on the canvas; chips select the same event', async () => {
    await open(trustOf([evaluation({
      failures: [{ code: 'UNSUPPORTED_CLAIM', severity: 'high', message: 'A claim cites no retrieved evidence.', refs: { steps: [3], evidence_ids: ['e3', 'e4'] } }],
      metrics: [metric('evidence_support', 'fail', { value: 0.2, refs: { steps: [], evidence_ids: ['e1'] } }), metric('citation_integrity', 'pass', { value: 1, refs: { steps: [], evidence_ids: ['e2'] } })],
    })]), /UNSUPPORTED_CLAIM/)
    const t = trust()
    expect(t).toHaveTextContent('A claim cites no retrieved evidence.')
    expect(t).toHaveTextContent('Trace steps: #3')
    const flagged = [...document.querySelectorAll('[data-flagged-ring]')].map(n => n.closest('[data-event-id]')?.getAttribute('data-event-id')).sort()
    expect(flagged).toEqual(['e1', 'e3', 'e4'])  // e2 is referenced by a passing metric and is not flagged
    expect(screen.getByRole('list', { name: 'Marker legend' })).toHaveTextContent('Flagged by evaluator(square outline)')
    expect(screen.getByRole('button', { name: /^Info event, api.*\(flagged by the evaluator\)$/ })).toBeInTheDocument()
    await userEvent.click(within(t).getByRole('button', { name: 'Select evidence e4 on the canvas' }))
    expect(screen.getByTestId('inspector-message')).toHaveTextContent('db crashed')
    expect(screen.getByRole('button', { name: /^Fatal event, db/ })).toHaveAttribute('aria-pressed', 'true')
  })

  it('shows an error with retry when the evaluations cannot be read', async () => {
    const calls = stub({ runs: [base] })
    const real = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => (String(url).endsWith('/evaluations') ? new Response(JSON.stringify({ detail: 'boom' }), { status: 500 }) : real(url, init))))
    render(<XRayScreen incidentId="inc1" />)
    expect(await screen.findByText(/Could not load evaluations: boom/)).toBeInTheDocument()
    expect(calls.length).toBeGreaterThan(0)
  })

  it('reads the status of an evaluation record with unexpected shapes without throwing', () => {
    expect(readEvaluation(null)).toBeNull()
    expect(readEvaluation({ id: 5 })).toBeNull()
    const e = readEvaluation({ id: 'x', metrics: [null, { id: 'm', refs: 'bad' }], failures: 'nope', score: 'bad' })
    expect(e?.metrics).toEqual([{ id: 'm', status: 'unknown', value: null, steps: [], evidenceIds: [] }])
    expect(e?.failures).toEqual([])
    expect(e?.verificationStatus).toBe('unknown')
    expect(verificationView('unknown').known).toBe(false)
    expect(verificationView('verified').known).toBe(true)
  })
})

describe('what the lenses never do', () => {
  const secret = 'SECRET-LABEL-TEXT'
  const adversarial = evaluation({
    verification_status: 'verified', ground_truth: { case_id: 'c', kind: 'controlled-synthetic', expected_outcome: secret, root_cause: secret, note: secret }, expected_outcome: secret, label_hash: secret,
    metrics: [metric('root_cause_accuracy', 'pass', { value: 1, criteria: `expected_outcome ${secret}`, details: { expected: secret, ground_truth: secret } })],
    failures: [{ code: 'WRONG_ROOT_CAUSE', severity: 'high', message: 'The diagnosis did not match.', refs: { steps: [], evidence_ids: [] }, ground_truth: secret }],
  })

  it('issues only GET requests, never reads /api/evaluations/{id}, and renders no ground-truth key or value', async () => {
    const calls = await open({ runs: [run('run_1', { ground_truth: secret, expected_outcome: secret, answer: { ...answer(), ground_truth: secret, expected_outcome: secret } })], evals: { run_1: [adversarial] } }, /WRONG_ROOT_CAUSE/)
    await userEvent.click(within(inv()).getAllByRole('button', { name: 'Select evidence e1 on the canvas' })[0])
    expect(calls.length).toBeGreaterThan(3)
    expect(calls.every(c => c.method === 'GET')).toBe(true)
    expect(calls.some(c => /^\/api\/evaluations(\/|$)/.test(c.url))).toBe(false)
    expect(calls.some(c => c.url === '/api/investigations/run_1/evaluations')).toBe(true)
    const html = document.body.innerHTML
    for (const forbidden of ['ground_truth', 'expected_outcome', secret, 'controlled-synthetic']) expect(html).not.toContain(forbidden)
    expect(document.body.textContent).not.toMatch(/ground truth|expected outcome/i)
  })
})
