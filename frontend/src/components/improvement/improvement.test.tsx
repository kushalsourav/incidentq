import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentVersions, Benchmark, Comparison, Proposal } from '@/lib/api'
import { hrefFor, parsePath } from '@/lib/nav'
import { AppProvider } from '../AppProvider'
import { ComparisonTable, ImprovementScreen } from './ImprovementScreen'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const versions: AgentVersions = {
  active_version: 'v1',
  items: [
    { version: 'v1', valid: true, config_hash: 'aaaaaaaaaaaa', prompt_hash: 'bbbbbbbbbbbb', limits: {}, tools: [], files: [], error: null },
    { version: 'v2', valid: true, config_hash: 'cccccccccccc', prompt_hash: 'dddddddddddd', limits: {}, tools: [], files: [], error: null },
    { version: 'v9', valid: false, config_hash: null, prompt_hash: null, limits: null, tools: null, files: [], error: 'JSONDecodeError: bad' },
  ],
  history: [],
}
const bm = (id: string, v: string, model = 'protocol-stub'): Benchmark => ({ id, created_at: '2026-11-27T10:00:00Z', finished_at: '2026-11-27T10:01:00Z', agent_version: v, agent_config_hash: 'h', status: 'completed', error: null, provider: 'openai_compatible', model_id: model, cases: [{ incident_id: 'sample_checkout', status: 'done', run_id: 'r', evaluation_id: 'e' }] })
const comparison: Comparison = {
  baseline: { id: 'b1', agent_version: 'v1', model_id: 'protocol-stub' }, candidate: { id: 'b2', agent_version: 'v2', model_id: 'protocol-stub' },
  cases: [{ incident_id: 'sample_checkout', outcome: 'unchanged', reasons: [], baseline: { incident_id: 'sample_checkout', status: 'done', run_id: 'r1', evaluation_id: 'e1', score: 100, root_cause_accuracy: 'pass', failures: [] }, candidate: { incident_id: 'sample_checkout', status: 'done', run_id: 'r2', evaluation_id: 'e2', score: 100, root_cause_accuracy: 'pass', failures: [] } },
    { incident_id: 'ctrl_healthy', outcome: 'regressed', reasons: ['new critical failure(s): INSUFFICIENT_EVIDENCE'], baseline: { incident_id: 'ctrl_healthy', status: 'done', run_id: 'r3', evaluation_id: 'e3', score: 90, failures: [] }, candidate: { incident_id: 'ctrl_healthy', status: 'done', run_id: 'r4', evaluation_id: 'e4', score: 40, failures: ['INSUFFICIENT_EVIDENCE'] } }],
  summary: { improved: 0, regressed: 1, unchanged: 1, incomparable: 0 },
  warnings: ['A benchmark used the protocol stub, which ignores the prompt. This comparison checks mechanics only.'], score_drop_threshold: 5,
}
const proposal: Proposal = {
  id: 'prop_1', created_at: '2026', updated_at: '2026', status: 'pending', source_run_id: 'run_1', source_evaluation_id: 'eval_1', source_agent_version: 'v1', incident_id: 'ctrl_healthy',
  failure_codes: ['INSUFFICIENT_EVIDENCE'], generator_version: '1.0.0', applied_version: null,
  body: { title: 'Address INSUFFICIENT_EVIDENCE in investigator v1', kind: 'templated suggestion', observed_weakness: ['claimed a cause'], suspected_reason: { text: ['treats any error as failure'], label: 'Hypothesis. Not verified.' },
    proposed_change: ['add insufficient_evidence criteria'], evidence: { steps: [2], evidence_ids: ['ev_x'] }, target_files: ['backend/agent_config/investigator.v2.json'], suggested_version: 'v2', regression_cases: ['ctrl_healthy'], unhandled_failure_codes: [] },
  history: [{ at: '2026', kind: 'created', actor: 'local-user', data: {} }],
}

function mockApi(overrides: Record<string, (init?: RequestInit) => { status?: number; body: unknown; text?: string }> = {}) {
  const calls: { key: string; body?: unknown }[] = []
  const routes: Record<string, (init?: RequestInit) => { status?: number; body: unknown; text?: string }> = {
    'GET /health': () => ({ body: { status: 'ok', phase: 'm4', ai_investigator_available: true, ai_investigator_reason: null, evaluator_version: '1.0.0' } }),
    'GET /api/incidents': () => ({ body: { items: [] } }),
    'GET /api/agent-versions': () => ({ body: versions }),
    'GET /api/proposals': () => ({ body: { items: [proposal] } }),
    'GET /api/benchmarks': () => ({ body: { items: [bm('b2', 'v2'), bm('b1', 'v1')] } }),
    'GET /api/benchmarks/compare?baseline=b1&candidate=b2': () => ({ body: comparison }),
    'GET /api/proposals/prop_1': () => ({ body: proposal }),
    'GET /api/proposals/prop_1/kiro-task': () => ({ body: null, text: '# Improvement task prop_1\n## Acceptance criteria\n' }),
    ...overrides,
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`
    calls.push({ key, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const h = routes[key]
    if (!h) return new Response(JSON.stringify({ detail: `unmocked ${key}` }), { status: 404 })
    const r = h(init)
    return new Response(r.text ?? JSON.stringify(r.body), { status: r.status ?? 200 })
  }))
  return calls
}

const renderScreen = () => render(<AppProvider><ImprovementScreen /></AppProvider>)

describe('routing', () => {
  it('maps /improvements', () => {
    expect(parsePath('/improvements')).toEqual({ screen: 'improvements' })
    expect(hrefFor({ screen: 'improvements' })).toBe('/improvements')
  })
})

describe('ComparisonTable', () => {
  it('shows outcomes, reasons, the stub warning and links to stored evaluations', () => {
    render(<ComparisonTable comparison={comparison} />)
    const t = screen.getByLabelText('Benchmark comparison')
    expect(within(t).getByText('regressed', { selector: 'b' })).toBeInTheDocument()
    expect(t).toHaveTextContent('new critical failure(s): INSUFFICIENT_EVIDENCE')
    expect(within(t).getByRole('note')).toHaveTextContent('mechanics only')
    expect(within(t).getAllByRole('link', { name: 'evaluation' })[0]).toHaveAttribute('href', '/evaluation/sample_checkout/r1')
  })
})

describe('ImprovementScreen', () => {
  it('lists versions with active and broken states, and benchmarks labeled as stub runs', async () => {
    mockApi()
    renderScreen()
    const v1 = await screen.findByRole('row', { name: 'Version v1' })
    expect(within(v1).getByText('active')).toBeInTheDocument()
    expect(within(v1).queryByRole('button', { name: 'Activate…' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('row', { name: 'Version v9' })).getByText(/broken: JSONDecodeError/)).toBeInTheDocument()
    expect(within(screen.getByRole('row', { name: 'Version v9' })).getByRole('button', { name: 'Run benchmark' })).toBeDisabled()
    expect(screen.getByLabelText('Benchmarks')).toHaveTextContent('protocol stub: mechanics only')
  })

  it('shows the guard reasons when activation is blocked and offers a forced activation only with a reason', async () => {
    const calls = mockApi({
      'POST /api/agent-versions/v2/activate': init => {
        const b = JSON.parse(String(init?.body))
        return b.force ? { body: { active_version: 'v2', forced: true } } : { status: 409, body: { detail: { message: 'Promotion blocked: regressions:1', reasons: ['regressions:1'] } } }
      },
    })
    renderScreen()
    await userEvent.selectOptions(await screen.findByLabelText('Baseline benchmark'), 'b1')
    await userEvent.selectOptions(screen.getByLabelText('Candidate benchmark'), 'b2')
    expect(await screen.findByLabelText('Benchmark comparison')).toBeInTheDocument()
    await userEvent.click(within(screen.getByRole('row', { name: 'Version v2' })).getByRole('button', { name: 'Activate…' }))
    const blocked = await screen.findByRole('alert', { name: 'Promotion blocked' })
    expect(blocked).toHaveTextContent('1 case(s) regressed')
    const force = within(blocked).getByRole('button', { name: /Force/ })
    expect(force).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Promotion reason'), 'accepted risk for test')
    await userEvent.click(force)
    expect(await screen.findByRole('status')).toHaveTextContent('v2 is now active (forced past the guard)')
    const forced = calls.filter(c => c.key === 'POST /api/agent-versions/v2/activate').at(-1)!
    expect(forced.body).toEqual({ baseline_benchmark_id: 'b1', candidate_benchmark_id: 'b2', reason: 'accepted risk for test', force: true })
  })

  it('explains the model pinning guard reasons', async () => {
    mockApi({
      'POST /api/agent-versions/v2/activate': () => ({ status: 409, body: { detail: { message: 'Promotion blocked', reasons: ['router_model', 'served_model_mismatch', 'model_snapshot_mismatch'] } } }),
    })
    renderScreen()
    await userEvent.selectOptions(await screen.findByLabelText('Baseline benchmark'), 'b1')
    await userEvent.selectOptions(screen.getByLabelText('Candidate benchmark'), 'b2')
    await userEvent.click(within(screen.getByRole('row', { name: 'Version v2' })).getByRole('button', { name: 'Activate…' }))
    const blocked = await screen.findByRole('alert', { name: 'Promotion blocked' })
    expect(blocked).toHaveTextContent('router model id')
    expect(blocked).toHaveTextContent('more than one distinct model')
    expect(blocked).toHaveTextContent('dated model snapshot')
  })

  it('activates with a reason when nothing improved and reports what the server recorded (regression)', async () => {
    const calls = mockApi({
      'POST /api/agent-versions/v2/activate': init => {
        const b = JSON.parse(String(init?.body))
        return b.reason ? { body: { active_version: 'v2', forced: false, without_improvement: true } } : { status: 409, body: { detail: { message: 'Promotion blocked', reasons: ['no_improvement_needs_reason'] } } }
      },
    })
    renderScreen()
    await userEvent.click(within(await screen.findByRole('row', { name: 'Version v2' })).getByRole('button', { name: 'Activate…' }))
    const blocked = await screen.findByRole('alert', { name: 'Promotion blocked' })
    expect(within(blocked).queryByRole('button', { name: /Force/ })).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Promotion reason'), 'simpler prompt, same results')
    await userEvent.click(within(blocked).getByRole('button', { name: 'Activate with the reason above' }))
    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('v2 is now active (no case improved; recorded with your reason).')
    expect(status).not.toHaveTextContent('forced')
    expect(calls.filter(c => c.key.startsWith('POST /api/agent-versions')).at(-1)!.body).toMatchObject({ reason: 'simpler prompt, same results', force: false })
  })

  it('explains stub, model and incomparable blocks in words', async () => {
    mockApi({ 'POST /api/agent-versions/v2/activate': () => ({ status: 409, body: { detail: { message: 'blocked', reasons: ['stub_benchmark', 'model_mismatch', 'incomparable:2'] } } }) })
    renderScreen()
    await userEvent.click(within(await screen.findByRole('row', { name: 'Version v2' })).getByRole('button', { name: 'Activate…' }))
    const blocked = await screen.findByRole('alert', { name: 'Promotion blocked' })
    expect(blocked).toHaveTextContent('protocol stub, which ignores prompts')
    expect(blocked).toHaveTextContent('different models')
    expect(blocked).toHaveTextContent('2 case(s) could not be compared')
    expect(within(blocked).getByRole('button', { name: /Force/ })).toBeDisabled()
  })

  it('opens a proposal with its hypothesis label and Kiro task, and marks it applied', async () => {
    const calls = mockApi({ 'POST /api/proposals/prop_1/status': () => ({ body: { ...proposal, status: 'applied', applied_version: 'v2' } }) })
    renderScreen()
    await userEvent.click(await screen.findByRole('button', { name: /Address INSUFFICIENT_EVIDENCE/ }))
    const detail = await screen.findByLabelText('Proposal detail')
    expect(detail).toHaveTextContent('Hypothesis. Not verified.')
    expect(detail).toHaveTextContent('templated suggestion')
    expect(within(detail).getByLabelText('Kiro task')).toHaveTextContent('## Acceptance criteria')
    const select = within(detail).getByLabelText('Applied version')
    expect(within(select).queryByRole('option', { name: 'v1' })).not.toBeInTheDocument()  // the source version cannot implement its own fix
    expect(within(select).queryByRole('option', { name: 'v9' })).not.toBeInTheDocument()  // broken versions are not offered
    await userEvent.selectOptions(select, 'v2')
    await userEvent.click(within(detail).getByRole('button', { name: 'Mark applied' }))
    expect(calls.find(c => c.key === 'POST /api/proposals/prop_1/status')!.body).toEqual({ status: 'applied', applied_version: 'v2' })
  })

  it('disables benchmarks without a configured model and shows the reason', async () => {
    mockApi({ 'GET /health': () => ({ body: { status: 'ok', phase: 'm4', ai_investigator_available: false, ai_investigator_reason: 'Model not configured. Set: INCIDENTIQ_MODEL_API_KEY', evaluator_version: '1.0.0' } }) })
    renderScreen()
    expect(await screen.findByText(/Benchmarks need a model: Model not configured/)).toBeInTheDocument()
    expect(within(screen.getByRole('row', { name: 'Version v2' })).getByRole('button', { name: 'Run benchmark' })).toBeDisabled()
  })

  it('shows API errors instead of empty data', async () => {
    mockApi({ 'GET /api/agent-versions': () => ({ status: 500, body: { detail: 'database locked' } }) })
    renderScreen()
    expect(await screen.findByText('database locked')).toBeInTheDocument()
  })
})
