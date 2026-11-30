import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Evaluation, Health, Run } from '@/lib/api'
import { EvaluationLab } from './EvaluationLab'
import { EvidenceChip } from './EvidenceChip'
import { InvestigationStudio } from './InvestigationStudio'
import { hrefFor, parsePath } from '@/lib/nav'
import { pushMock } from '../test-utils/next-navigation'
import { RunReport } from './RunReport'
import { ScoreCard } from './ScoreCard'

type Handler = (init?: RequestInit) => { status?: number; body: unknown }
function mockApi(routes: Record<string, Handler>) {
  const calls: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = url
    const key = `${init?.method ?? 'GET'} ${path}`
    calls.push(key)
    const handler = routes[key]
    if (!handler) return new Response(JSON.stringify({ detail: `unmocked ${key}` }), { status: 404 })
    const { status = 200, body } = handler(init)
    return new Response(JSON.stringify(body), { status })
  }))
  return calls
}

const limits = { max_steps: 8 }
const baseRun = (over: Partial<Run> = {}): Run => ({
  id: 'run_1', incident_id: 'inc1', status: 'succeeded', failure_reason: null, created_at: '2026-11-27T10:00:00Z', started_at: '2026-11-27T10:00:00Z',
  finished_at: '2026-11-27T10:00:02Z', agent_config_version: 'v1', agent_config_hash: 'abcdef1234567890', provider: 'scripted', model_id: 'm', temperature: 0, limits,
  prompt_hash: 'p', tokens_in: null, tokens_out: null, answer: null, citation_errors: [], content_hash: 'h', ...over,
})
const answer = { status: 'diagnosed' as const, summary: 'Pool exhausted', root_cause: 'payment-api pool exhaustion', root_cause_evidence_ids: ['ev_good'], hypotheses: [], claims: [], next_checks: [], confidence: 0.8 }
const evalBase = (over: Partial<Evaluation> = {}): Evaluation => ({
  id: 'eval_1', run_id: 'run_1', incident_id: 'inc1', created_at: '2026-11-27T10:05:00Z', evaluator_version: '1.0.0', scoring_config_version: 'v1', scoring_config_hash: 'ffeeddcc00',
  run_content_hash: 'h', verification_status: 'unverified', label_hash: null, overall_score: null, score_cap_applied: false, agent_config_version: 'v1',
  metrics: [{ id: 'root_cause_accuracy', status: 'unverified', value: null, criteria: 'Accuracy needs a label', details: { note: 'No ground truth' }, refs: { steps: [], evidence_ids: [] } }],
  failures: [], score: { score_basis: 'process_only', score_note: 'Process and evidence-quality score only; root-cause accuracy is unverified.', scored_metrics: [] }, ...over,
})
const evidenceRow = { id: 'ev_good', incident_id: 'inc1', timestamp: '2026-11-12T10:02:00Z', service: 'payment-api', level: 'ERROR', message: 'Connection pool wait timeout', source_file: 'case_001.jsonl', source_line: 3 }

beforeEach(() => { pushMock.mockClear() })
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

describe('router', () => {
  it('parses and builds links', () => {
    expect(parsePath('/investigate/inc%201/run_9')).toEqual({ screen: 'investigate', incidentId: 'inc 1', runId: 'run_9' })
    expect(parsePath('/evaluation/inc1')).toEqual({ screen: 'evaluation', incidentId: 'inc1', runId: undefined })
    expect(parsePath('/')).toEqual({ screen: 'incidents', incidentId: undefined })
    expect(parsePath('/incidents/sample_checkout')).toEqual({ screen: 'incidents', incidentId: 'sample_checkout' })
    expect(hrefFor({ screen: 'investigate', incidentId: 'a b', runId: 'r' })).toBe('/investigate/a%20b/r')
  })
})

describe('EvidenceChip', () => {
  it('loads and shows the stored evidence row on click', async () => {
    mockApi({ 'GET /api/evidence/ev_good': () => ({ body: evidenceRow }) })
    render(<EvidenceChip id="ev_good" />)
    await userEvent.click(screen.getByRole('button', { name: 'ev_good' }))
    expect(await screen.findByText('Connection pool wait timeout')).toBeInTheDocument()
    expect(screen.getByText('case_001.jsonl:3')).toBeInTheDocument()
  })
  it('links the opened evidence to X-Ray when the stored row names its incident, and omits the link when it does not', async () => {
    mockApi({ 'GET /api/evidence/ev_good': () => ({ body: { ...evidenceRow, incident_id: 'inc 1' } }), 'GET /api/evidence/ev_old': () => ({ body: { ...evidenceRow, incident_id: undefined } }) })
    const { unmount } = render(<EvidenceChip id="ev_good" />)
    await userEvent.click(screen.getByRole('button', { name: 'ev_good' }))
    expect(await screen.findByRole('link', { name: 'Show in X-Ray' })).toHaveAttribute('href', `/xray/inc%201?evidence=${encodeURIComponent((evidenceRow as { id: string }).id)}`)
    unmount()
    render(<EvidenceChip id="ev_old" />)
    await userEvent.click(screen.getByRole('button', { name: 'ev_old' }))
    await screen.findByText('Connection pool wait timeout')
    expect(screen.queryByRole('link', { name: 'Show in X-Ray' })).not.toBeInTheDocument()
  })
  it('shows an error instead of invented content when the evidence is missing', async () => {
    mockApi({ 'GET /api/evidence/ev_nope': () => ({ status: 404, body: { detail: 'Evidence not found' } }) })
    render(<EvidenceChip id="ev_nope" invalidReason="not_in_incident" />)
    expect(screen.getByText(/invalid: not in incident/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'ev_nope' }))
    expect(await screen.findByText(/Could not load evidence: Evidence not found/)).toBeInTheDocument()
  })
})

describe('RunReport', () => {
  it('renders citations as links and flags invalid ones', () => {
    render(<RunReport run={baseRun({ answer, citation_errors: [{ ref: 'claim:0', evidence_id: 'ev_bad', reason: 'not_retrieved_in_run' }] })} />)
    expect(screen.getByRole('heading', { name: 'payment-api pool exhaustion' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'ev_good' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid citations (1)')
    expect(screen.getByText(/model's own estimate/)).toBeInTheDocument()
  })
  it('does not invent a diagnosis for a failed run', () => {
    render(<RunReport run={baseRun({ status: 'timed_out', failure_reason: 'model_timeout' })} />)
    expect(screen.getByText(/produced no diagnosis/)).toBeInTheDocument()
    expect(screen.getByText(/model timeout/)).toBeInTheDocument()
    expect(screen.queryByText(/PROBABLE ROOT CAUSE/)).not.toBeInTheDocument()
  })
  it('shows the served model, upstream provider and reported cost when the API returns them', () => {
    render(<RunReport run={baseRun({ provider: 'openrouter', model_id: 'vendor/m:free', served_models: ['vendor/m:free'], upstream_providers: ['Vendor'], cost_total: 0 })} />)
    expect(screen.getByLabelText('Served model')).toHaveTextContent('served by vendor/m:free via Vendor · reported cost 0')
  })
  it('omits the served-model line when the provider reported none', () => {
    render(<RunReport run={baseRun({ served_models: [] })} />)
    expect(screen.queryByLabelText('Served model')).not.toBeInTheDocument()
  })
  it('names a free-only policy failure as reported', () => {
    render(<RunReport run={baseRun({ status: 'failed', failure_reason: 'policy_violation' })} />)
    expect(screen.getByText(/policy violation/)).toBeInTheDocument()
  })
})

describe('ScoreCard', () => {
  it('shows unverified status and no score or verdict for unlabeled incidents', () => {
    render(<ScoreCard evaluation={evalBase()} />)
    expect(screen.getAllByText('Unverified').length).toBeGreaterThan(0)
    expect(screen.getByText('Not scored')).toBeInTheDocument()
    expect(screen.queryByText(/Verified against/)).not.toBeInTheDocument()
    expect(screen.getByText(/makes no statement about whether the diagnosis is correct/)).toBeInTheDocument()
  })
  it('shows score, cap, failures and revealed ground truth for labeled incidents', () => {
    render(<ScoreCard evaluation={evalBase({
      verification_status: 'verified', overall_score: 40, score_cap_applied: true, label_hash: 'x',
      failures: [{ code: 'WRONG_ROOT_CAUSE', severity: 'critical', message: 'Diagnosed root cause does not match the label.', refs: { steps: [3], evidence_ids: [] } }],
      score: { score_basis: 'labeled', score_note: 'Capped at 40 because of critical failure(s): WRONG_ROOT_CAUSE.', scored_metrics: [] },
      ground_truth: { case_id: 'case_001', kind: 'controlled-synthetic', expected_outcome: 'root_cause', root_cause: 'payment-api connection-pool exhaustion', note: 'Controlled synthetic label' },
    })} />)
    expect(screen.getByText('Verified against controlled label')).toBeInTheDocument()
    expect(screen.getByText('40.0')).toBeInTheDocument()
    expect(screen.getByText(/Capped at 40/)).toBeInTheDocument()
    expect(screen.getByText('WRONG_ROOT_CAUSE')).toBeInTheDocument()
    expect(screen.getByText(/Steps: #3/)).toBeInTheDocument()
    expect(screen.getByText(/Ground truth \(revealed after the run\)/)).toBeInTheDocument()
  })
})

const healthOk: Health = { status: 'ok', phase: 'm1', ai_investigator_available: true, ai_investigator_reason: null, evaluator_version: '1.0.0' }
const healthOff: Health = { ...healthOk, ai_investigator_available: false, ai_investigator_reason: 'Model not configured. Set: INCIDENTIQ_MODEL_API_KEY' }

describe('InvestigationStudio', () => {
  it('disables the start button and shows the API reason when no model is configured', async () => {
    mockApi({ 'GET /api/incidents/inc1/investigations': () => ({ body: { items: [] } }) })
    render(<InvestigationStudio incidentId="inc1" health={healthOff} />)
    expect(await screen.findByText(/No investigations yet/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Run investigation/ })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('INCIDENTIQ_MODEL_API_KEY')
  })

  it('starts a run through the API and renders the saved report and trace', async () => {
    const created = baseRun({ id: 'run_new', status: 'queued', started_at: null, finished_at: null })
    const done = baseRun({ id: 'run_new', answer })
    let started = false
    const calls = mockApi({
      'GET /api/incidents/inc1/investigations': () => ({ body: { items: started ? [done] : [] } }),
      'POST /api/incidents/inc1/investigations': () => { started = true; return { status: 202, body: created } },
      'GET /api/investigations/run_new': () => started ? { body: done } : { status: 404, body: { detail: 'Investigation not found' } },
      'GET /api/investigations/run_new/steps': () => ({ body: { items: [{ ordinal: 1, kind: 'tool_call', tool_name: 'search_evidence', arguments_json: '{"query":"pool"}', result_json: '{"count":2,"rows":[]}', result_truncated: 0, returned_evidence_ids: ['ev_good'], started_at: '2026-11-27T10:00:00Z', finished_at: '2026-11-27T10:00:01Z', error: null }] } }),
    })
    render(<InvestigationStudio incidentId="inc1" runId="run_new" health={healthOk} pollMs={50} />)
    await screen.findByText(/No investigations yet/)
    expect(screen.queryByRole('heading', { name: 'payment-api pool exhaustion' })).not.toBeInTheDocument()  // nothing shown before the run exists
    await userEvent.click(screen.getByRole('button', { name: /Run investigation/ }))
    expect(calls).toContain('POST /api/incidents/inc1/investigations')
    expect(pushMock).toHaveBeenCalledWith('/investigate/inc1/run_new')
    expect(await screen.findByRole('heading', { name: 'payment-api pool exhaustion' })).toBeInTheDocument()
    expect(await screen.findByText('2 row(s) returned')).toBeInTheDocument()
    expect(screen.getByText('search_evidence')).toBeInTheDocument()
  })

  it('shows the API error when starting fails (for example 409)', async () => {
    mockApi({
      'GET /api/incidents/inc1/investigations': () => ({ body: { items: [] } }),
      'POST /api/incidents/inc1/investigations': () => ({ status: 409, body: { detail: 'An investigation is already queued or running for this incident' } }),
    })
    render(<InvestigationStudio incidentId="inc1" health={healthOk} />)
    await userEvent.click(await screen.findByRole('button', { name: /Run investigation/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('already queued or running')
  })

  it('keeps the error for an unknown run id after the run list loads successfully (regression)', async () => {
    mockApi({
      'GET /api/incidents/inc1/investigations': () => ({ body: { items: [] } }),
      'GET /api/investigations/run_missing': () => ({ status: 404, body: { detail: 'Investigation not found' } }),
      'GET /api/investigations/run_missing/steps': () => ({ status: 404, body: { detail: 'Investigation not found' } }),
    })
    render(<InvestigationStudio incidentId="inc1" runId="run_missing" health={healthOk} />)
    expect(await screen.findByText(/No investigations yet/)).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Investigation not found')
  })

  it('polls while a run is active and stops once it reaches a final status', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const sequence = ['queued', 'running', 'running', 'succeeded'] as const
    let runFetches = 0
    mockApi({
      'GET /api/incidents/inc1/investigations': () => ({ body: { items: [baseRun({ id: 'run_p', status: 'queued', answer: null })] } }),
      'GET /api/investigations/run_p': () => {
        const status = sequence[Math.min(runFetches++, sequence.length - 1)]
        return { body: baseRun({ id: 'run_p', status, answer: status === 'succeeded' ? answer : null }) }
      },
      'GET /api/investigations/run_p/steps': () => ({ body: { items: [] } }),
    })
    render(<InvestigationStudio incidentId="inc1" runId="run_p" health={healthOk} pollMs={1000} />)
    expect((await screen.findAllByText('Queued')).length).toBeGreaterThan(0)
    await act(async () => { await vi.advanceTimersByTimeAsync(3500) })
    await waitFor(() => expect(screen.getAllByText('Succeeded').length).toBeGreaterThan(0))
    const settled = runFetches
    expect(settled).toBe(4)
    await act(async () => { await vi.advanceTimersByTimeAsync(10000) })
    expect(runFetches).toBe(settled)
  })
})

describe('EvaluationLab', () => {
  it('evaluates a saved run through the API and shows the stored result, with no score for unlabeled runs', async () => {
    const run = baseRun({ answer })
    const created = evalBase()
    let evaluated = false
    const calls = mockApi({
      'GET /api/incidents/inc1/investigations': () => ({ body: { items: [{ ...run, latest_evaluation: evaluated ? { id: 'eval_1', overall_score: null, verification_status: 'unverified', created_at: created.created_at, failures: [] } : null }] } }),
      'GET /api/investigations/run_1/evaluations': () => ({ body: { items: evaluated ? [created] : [] } }),
      'POST /api/investigations/run_1/evaluations': () => { evaluated = true; return { status: 201, body: created } },
      'GET /api/evaluations/eval_1': () => ({ body: created }),
    })
    render(<EvaluationLab incidentId="inc1" runId="run_1" />)
    expect(await screen.findByText(/has not been evaluated yet/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Evaluate run/ }))
    expect(calls).toContain('POST /api/investigations/run_1/evaluations')
    const card = await screen.findByText('Not scored')
    expect(card).toBeInTheDocument()
    expect(within(document.body).getAllByText('Unverified').length).toBeGreaterThan(0)
  })

  it('does not allow evaluating a run that is still active', async () => {
    mockApi({
      'GET /api/incidents/inc1/investigations': () => ({ body: { items: [baseRun({ status: 'running' })] } }),
      'GET /api/investigations/run_1/evaluations': () => ({ body: { items: [] } }),
    })
    render(<EvaluationLab incidentId="inc1" runId="run_1" />)
    expect(await screen.findByText(/has not finished/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Evaluate run/ })).toBeDisabled()
  })
})
