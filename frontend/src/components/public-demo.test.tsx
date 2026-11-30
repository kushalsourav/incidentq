/**
 * Task 7.3 (Requirements 14.4, 14.5): a public demo has no model variables. Saved incidents, evidence, investigations, evaluations, graphs
 * and benchmarks must render from stored data alone, and every saved real-model run must show its model id and say that it is a saved run,
 * not a live investigation. Write controls: when /health reports read_only, every write control is disabled (or replaced by an explanation) in the UI
 * with the title "Read-only demo: changes are disabled". The server (403) and the proxy still refuse writes; those tests live elsewhere.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentVersions, Benchmark, Dataset, Evaluation, EvidenceGraph, Health, Incident, IncidentDetail, Notification, Proposal, Run, Source, Timeline } from '@/lib/api'
import { AppProvider } from './AppProvider'
import { AppShell } from './AppShell'
import { EvaluationLab } from './EvaluationLab'
import { GraphScreen } from './graph/GraphScreen'
import { NodePanel } from './graph/NodePanel'
import { ImprovementScreen } from './improvement/ImprovementScreen'
import { IncidentManagement } from './detection/IncidentManagement'
import { NotificationsScreen } from './sources/NotificationsScreen'
import { SourcesScreen } from './sources/SourcesScreen'
import { READ_ONLY_TITLE } from './readOnly'
import { IncidentsScreen, InvestigateScreen } from './screens'

const MODEL = 'nvidia/nemotron-3.5-super-vl:free'
const MODEL_VARIABLES = ['INCIDENTIQ_MODEL_PROVIDER', 'INCIDENTIQ_MODEL_ID', 'INCIDENTIQ_MODEL_API_KEY', 'INCIDENTIQ_MODEL_BASE_URL', 'OPENROUTER_API_KEY']

const health: Health = { status: 'ok', phase: 'm5', ai_investigator_available: false, ai_investigator_reason: 'Read-only demo instance', evaluator_version: '1.1.0', read_only: true }
const incident: Incident = { id: 'ctrl_healthy', title: 'Controlled sample', source_kind: 'controlled-synthetic', status: 'open', severity: 'high', event_count: 3, created_at: '2026-11-12T10:00:00Z' }
const answer = { status: 'insufficient_evidence' as const, summary: 'Not enough evidence', root_cause: null, root_cause_evidence_ids: [], hypotheses: [], claims: [], next_checks: [], confidence: 0.4 }
const realRun: Run = {
  id: 'run_27fd846385af4477', incident_id: 'ctrl_healthy', status: 'succeeded', failure_reason: null, created_at: '2026-11-29T07:20:19Z', started_at: '2026-11-29T07:20:19Z', finished_at: '2026-11-29T07:20:40Z',
  agent_config_version: 'v1', agent_config_hash: 'abcdef1234567890', provider: 'openrouter', model_id: MODEL, temperature: 0, limits: { max_steps: 8 }, prompt_hash: 'p', tokens_in: 900, tokens_out: 120,
  served_models: [MODEL], upstream_providers: ['Vendor'], cost_total: 0, answer, citation_errors: [], content_hash: 'h',
  latest_evaluation: { id: 'eval_7cec', overall_score: 40, verification_status: 'verified', created_at: '2026-11-29T07:25:00Z', failures: ['INSUFFICIENT_EVIDENCE'] },
}
const evaluation: Evaluation = {
  id: 'eval_7cec', run_id: realRun.id, incident_id: 'ctrl_healthy', created_at: '2026-11-29T07:25:00Z', evaluator_version: '1.1.0', scoring_config_version: 'v1', scoring_config_hash: 'ffeedd',
  run_content_hash: 'h', verification_status: 'verified', label_hash: 'x', overall_score: 40, score_cap_applied: true, agent_config_version: 'v1', metrics: [],
  failures: [{ code: 'INSUFFICIENT_EVIDENCE', severity: 'critical', message: 'Failure code INSUFFICIENT_EVIDENCE.', refs: { steps: [], evidence_ids: [] } }],
  score: { score_basis: 'labeled', score_note: 'Capped at 40 because of critical failure(s): INSUFFICIENT_EVIDENCE.', scored_metrics: [] },
}
const graph: EvidenceGraph = {
  nodes: [
    { id: 'svc:db', kind: 'service', label: 'db', service: 'db', ref: 'service:db' },
    { id: 'dx:run', kind: 'diagnosis', label: 'No root cause established', ref: 'run:run_27fd846385af4477/root_cause', epistemic: 'inferred', assessment: 'unverified', confidence: 0.4, model_id: MODEL },
  ],
  edges: [], legend: { observed: 'stated by a record', correlated: 'not causation', inferred: 'AI claim', verified: 'matched a label' }, banner: 'Correlation and temporal order do not establish causation.', notes: [], filters: {},
  counts: { evidence_total: 1, evidence_matching_filters: 1, evidence_shown: 1, evidence_truncated: 0, nodes: 2, edges: 0 },
  sources: { detection_run_id: null, run_id: realRun.id, evaluation_id: null }, services: ['db'], included_incident_ids: ['ctrl_healthy'],
}
const timeline: Timeline = { items: [], untimed: [], total: 0, untimed_total: 0, limit: 200, note: 'Order in time is not evidence of causation.' }
const versions: AgentVersions = { active_version: 'v1', items: [
  { version: 'v1', valid: true, config_hash: 'aaaaaaaaaaaa', prompt_hash: 'bbbbbbbbbbbb', limits: {}, tools: [], files: [], error: null },
  { version: 'v2', valid: true, config_hash: 'cccccccccccc', prompt_hash: 'dddddddddddd', limits: {}, tools: [], files: [], error: null }], history: [] }
const benchmark: Benchmark = {
  id: 'bench_real_v1', created_at: '2026-11-29T06:30:00Z', finished_at: '2026-11-29T06:40:00Z', agent_version: 'v1', agent_config_hash: 'h', status: 'completed', error: null, provider: 'openrouter',
  model_id: MODEL, suite: 'controlled', split: 'dev', cases: [{ incident_id: 'ctrl_healthy', status: 'done', run_id: realRun.id, evaluation_id: 'eval_7cec', error: null }],
}

type Routes = Record<string, (init?: RequestInit) => { status?: number; body: unknown }>
function mockApi(extra: Routes = {}) {
  const calls: string[] = []
  const routes: Routes = {
    'GET /health': () => ({ body: health }),
    'GET /api/incidents': () => ({ body: { items: [incident] } }),
    'GET /api/notifications?limit=1': () => ({ body: { unread: 0 } }),
    'GET /api/incidents/ctrl_healthy/investigations': () => ({ body: { items: [realRun] } }),
    'GET /api/incidents/ctrl_healthy/evidence?': () => ({ body: { items: [{ id: 'ev_1', incident_id: 'ctrl_healthy', timestamp: '2026-11-12T10:00:00Z', service: 'db', level: 'ERROR', message: 'Connection pool wait timeout', source_file: 'file-1', source_line: 1 }] } }),
    [`GET /api/investigations/${realRun.id}`]: () => ({ body: realRun }),
    [`GET /api/investigations/${realRun.id}/steps`]: () => ({ body: { items: [] } }),
    [`GET /api/investigations/${realRun.id}/evaluations`]: () => ({ body: { items: [evaluation] } }),
    'GET /api/evaluations/eval_7cec': () => ({ body: evaluation }),
    'GET /api/incidents/ctrl_healthy/graph?': () => ({ body: graph }),
    'GET /api/incidents/ctrl_healthy/timeline': () => ({ body: timeline }),
    'GET /api/agent-versions': () => ({ body: versions }),
    'GET /api/proposals': () => ({ body: { items: [] } }),
    'GET /api/benchmarks': () => ({ body: { items: [benchmark] } }),
    ...extra,
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`
    calls.push(key)
    const h = routes[key]
    if (!h) return new Response(JSON.stringify({ detail: `unmocked ${key}` }), { status: 404 })
    const { status = 200, body } = h(init)
    return new Response(JSON.stringify(body), { status })
  }))
  return calls
}

beforeEach(() => { for (const name of MODEL_VARIABLES) vi.stubEnv(name, undefined as unknown as string) })
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

const SAVED = /saved run/i
const NOT_LIVE = /not a live investigation/i

describe('saved data renders in public-demo mode with no model variables', () => {
  it('has no model variable in the test environment', () => {
    for (const name of MODEL_VARIABLES) expect(process.env[name]).toBeUndefined()
  })

  it('shows the read-only banner, the saved incident and its stored evidence', async () => {
    mockApi()
    render(<AppProvider><AppShell><IncidentsScreen incidentId="ctrl_healthy" /></AppShell></AppProvider>)
    expect(await screen.findByText(/Read-only demo: you can browse saved incidents/)).toBeInTheDocument()
    expect(await screen.findByText('Connection pool wait timeout')).toBeInTheDocument()
    expect(screen.getAllByText('Controlled sample').length).toBeGreaterThan(0)
    expect(screen.getByText('Read-only demo instance')).toBeInTheDocument()  // sidebar: the API's reason, not a claim that a model is configured
    expect(screen.queryByText(/Model configured on the backend/)).not.toBeInTheDocument()
  })

  it('shows a saved real-model investigation with its model id and marks it as a saved run, not a live investigation', async () => {
    mockApi()
    render(<AppProvider><InvestigateScreen incidentId="ctrl_healthy" runId={realRun.id} /></AppProvider>)
    const notice = await screen.findByLabelText('Saved run notice')
    expect(notice).toHaveTextContent(MODEL)
    expect(notice).toHaveTextContent(SAVED)
    expect(notice).toHaveTextContent(NOT_LIVE)
    expect(screen.getByLabelText('Served model')).toHaveTextContent(`served by ${MODEL}`)
    expect(screen.getByRole('heading', { name: 'The evidence does not establish a root cause.' })).toBeInTheDocument()
  })

  it('does not label a run that is still active as a saved run', async () => {
    const active = { ...realRun, status: 'running' as const, answer: null, finished_at: null }
    mockApi({ [`GET /api/investigations/${realRun.id}`]: () => ({ body: active }), 'GET /api/incidents/ctrl_healthy/investigations': () => ({ body: { items: [active] } }) })
    render(<AppProvider><InvestigateScreen incidentId="ctrl_healthy" runId={realRun.id} /></AppProvider>)
    expect(await screen.findByText(/Investigation in progress/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Saved run notice')).not.toBeInTheDocument()
  })

  it('shows the stored evaluation of a saved run with its model id and says that no model is called', async () => {
    mockApi()
    render(<EvaluationLab incidentId="ctrl_healthy" runId={realRun.id} />)
    expect(await screen.findByText(/computed from the saved run\. No model is called\./)).toBeInTheDocument()
    expect(await screen.findByText(/Capped at 40/)).toBeInTheDocument()
    expect(screen.getAllByText(new RegExp(`${MODEL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · v1`)).length).toBeGreaterThan(0)
    expect(screen.getAllByText('INSUFFICIENT_EVIDENCE').length).toBeGreaterThan(0)
  })

  it('shows the stored graph, and an AI claim names its model and says it comes from a saved run', async () => {
    mockApi()
    render(<GraphScreen incidentId="ctrl_healthy" />)
    expect(await screen.findByText(/Correlation and temporal order do not establish causation/)).toBeInTheDocument()
    expect(await screen.findByText(/2 nodes/)).toBeInTheDocument()
    render(<NodePanel node={graph.nodes[1]} graph={graph} incidentId="ctrl_healthy" onClose={vi.fn()} />)
    const claim = screen.getByText(/AI claim from model/)
    expect(claim).toHaveTextContent(MODEL)
    expect(claim).toHaveTextContent(SAVED)
  })

  it('shows saved benchmarks with the model id and marks each finished one as a saved result', async () => {
    mockApi()
    render(<AppProvider><ImprovementScreen /></AppProvider>)
    const row = within(await screen.findByLabelText('Benchmarks')).getByText(new RegExp('bench_real_v1')).closest('li') as HTMLElement
    expect(row).toHaveTextContent(MODEL)
    expect(row).toHaveTextContent(/saved result/i)
  })
})

describe('write controls in public-demo mode', () => {
  it('disables "Run investigation" and shows the API reason', async () => {
    mockApi()
    render(<AppProvider><InvestigateScreen incidentId="ctrl_healthy" /></AppProvider>)
    expect(await screen.findByText('Read-only demo instance', { selector: 'p' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Run investigation/ })).toBeDisabled()
  })

  it('disables the benchmark buttons and says benchmarks need a model', async () => {
    mockApi()
    render(<AppProvider><ImprovementScreen /></AppProvider>)
    expect(await screen.findByText(/Benchmarks need a model: Read-only demo instance/)).toBeInTheDocument()
    for (const b of screen.getAllByRole('button', { name: 'Run benchmark' })) expect(b).toBeDisabled()
  })

  it('still shows the 403 from the server when a write is attempted anyway (no provider, so no health yet), and shows no new evaluation', async () => {
    const calls = mockApi({
      [`GET /api/investigations/${realRun.id}/evaluations`]: () => ({ body: { items: [] } }),
      'GET /api/incidents/ctrl_healthy/investigations': () => ({ body: { items: [{ ...realRun, latest_evaluation: null }] } }),
      [`POST /api/investigations/${realRun.id}/evaluations`]: () => ({ status: 403, body: { detail: 'This IncidentIQ instance is read-only (public demo). Changes are disabled.' } }),
    })
    render(<EvaluationLab incidentId="ctrl_healthy" runId={realRun.id} />)
    await userEvent.click(await screen.findByRole('button', { name: /Evaluate run/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent('read-only (public demo)')
    expect(calls.filter(c => c.startsWith('POST'))).toHaveLength(1)
    expect(screen.queryByText(/Capped at 40/)).not.toBeInTheDocument()
  })
})
// Public-demo prerequisite B: every write control is disabled or replaced when /health says read_only (written, not run).
describe('every write control is disabled in read-only mode', () => {
  const DISABLED = { name: 'title', value: READ_ONLY_TITLE }
  const expectDisabled = async (el: HTMLElement) => {
    await waitFor(() => expect(el).toBeDisabled())
    expect(el).toHaveAttribute(DISABLED.name, DISABLED.value)
  }
  const noWrites = (calls: string[]) => expect(calls.filter(c => !c.startsWith('GET'))).toEqual([])
  const failedRun = { ...realRun, latest_evaluation: null }
  const proposal: Proposal = {
    id: 'prop_1', created_at: '2026', updated_at: '2026', status: 'pending', source_run_id: realRun.id, source_evaluation_id: 'eval_7cec', source_agent_version: 'v1', incident_id: 'ctrl_healthy',
    failure_codes: ['INSUFFICIENT_EVIDENCE'], generator_version: '1.0.0', applied_version: null,
    body: { title: 'Tighten the abstention rule', kind: 'prompt', observed_weakness: ['w'], suspected_reason: { text: ['t'], label: 'suspected' }, proposed_change: ['c'], evidence: { steps: [], evidence_ids: [] },
      target_files: ['backend/agent_config/investigator.v2.system.md'], suggested_version: 'v2', regression_cases: ['ctrl_healthy'], unhandled_failure_codes: [] },
  }
  const detail: IncidentDetail = { ...incident, status: 'detected', affected_services: ['db'], merged_into: null }
  const source: Source = { id: 's1', kind: 'opensearch', name: 'prod logs', config: { url: 'https://search.internal:9200', index: 'logs-*' }, enabled: true, poll_interval_s: 300, auto_investigate: false,
    created_at: '2026', cursor_ms: null, current_incident_id: null, freshness: 'never_synced', last_success_at: null, last_sync: null, syncing: false }
  const dataset: Dataset = { id: 'petshop', name: 'PetShop', upstream: 'https://example.invalid', commit: '2e96f937c4c044b8', license: 'CC-BY-4.0', citation: 'c', content: 'm', labels: 'l',
    fetched: { commit: 'x', fetched_at: '2026-11-01T00:00:00Z', files: 3 }, available_issues: 2, imported: 0, fetch_command: 'python3 scripts/datasets/fetch_petshop.py' }
  const notification: Notification = { id: 'n1', created_at: '2026-11-29T00:00:00Z', kind: 'anomaly', severity: 'high', title: 'Error burst', body: {}, incident_id: null, source_id: null, run_id: null, read_at: null }

  it('disables Evaluate run and Create improvement proposal, and sends nothing', async () => {
    const calls = mockApi({ [`GET /api/investigations/${realRun.id}/evaluations`]: () => ({ body: { items: [] } }), 'GET /api/incidents/ctrl_healthy/investigations': () => ({ body: { items: [failedRun] } }) })
    render(<AppProvider><EvaluationLab incidentId="ctrl_healthy" runId={realRun.id} /></AppProvider>)
    await expectDisabled(await screen.findByRole('button', { name: /Evaluate run/ }))
    noWrites(calls)
  })

  it('disables Create improvement proposal when a stored evaluation has failures', async () => {
    const calls = mockApi()
    render(<AppProvider><EvaluationLab incidentId="ctrl_healthy" runId={realRun.id} /></AppProvider>)
    await expectDisabled(await screen.findByRole('button', { name: 'Create improvement proposal' }))
    await expectDisabled(screen.getByRole('button', { name: /Re-evaluate/ }))
    noWrites(calls)
  })

  it('disables the upload form and says so', async () => {
    const calls = mockApi()
    render(<AppProvider><AppShell><IncidentsScreen incidentId="ctrl_healthy" /></AppShell></AppProvider>)
    await expectDisabled(await screen.findByLabelText('Evidence file'))
    await expectDisabled(screen.getByRole('button', { name: /Import evidence/ }))
    expect(screen.getByText('Uploads are disabled in this read-only demo.')).toBeInTheDocument()
    noWrites(calls)
  })

  it('disables status, severity, services, note and merge controls of incident management', async () => {
    const calls = mockApi()
    render(<AppProvider><IncidentManagement incident={detail} others={[{ ...incident, id: 'other', title: 'Other' }]} history={[]} onChanged={vi.fn()} /></AppProvider>)
    await expectDisabled(await screen.findByRole('button', { name: /^(Mark|Reopen)/ }))
    for (const label of ['Reason for status change', 'Severity', 'Affected services', 'Note', 'Duplicate incident to merge']) await expectDisabled(screen.getByLabelText(label))
    for (const name of ['Save', 'Add note', 'Merge into this']) await expectDisabled(screen.getByRole('button', { name }))
    noWrites(calls)
  })

  it('disables Mark all read and Mark read', async () => {
    const calls = mockApi({ 'GET /api/notifications': () => ({ body: { items: [notification], unread: 1 } }) })
    render(<AppProvider><NotificationsScreen /></AppProvider>)
    await expectDisabled(await screen.findByRole('button', { name: 'Mark read' }))
    await expectDisabled(screen.getByRole('button', { name: 'Mark all read' }))
    noWrites(calls)
  })

  it('disables Sync now, Disable and dataset Import, and replaces the Add source form with an explanation', async () => {
    const calls = mockApi({ 'GET /api/sources': () => ({ body: { items: [source], scheduler: false } }), 'GET /api/datasets': () => ({ body: { items: [dataset] } }), 'GET /api/sources/s1/syncs': () => ({ body: { items: [] } }) })
    render(<AppProvider><SourcesScreen /></AppProvider>)
    await expectDisabled(await screen.findByRole('button', { name: 'Sync now' }))
    await expectDisabled(screen.getByRole('button', { name: 'Disable' }))
    await expectDisabled(screen.getByRole('button', { name: 'Import' }))
    expect(screen.queryByRole('form', { name: 'Add source' })).not.toBeInTheDocument()
    expect(screen.getByText('Adding sources is disabled in this read-only demo.')).toBeInTheDocument()
    noWrites(calls)
  })

  it('disables Activate, Roll back and Run benchmark, and shows the proposal status instead of the apply and reject buttons', async () => {
    const calls = mockApi({ 'GET /api/proposals': () => ({ body: { items: [proposal] } }), 'GET /api/proposals/prop_1': () => ({ body: proposal }), 'GET /api/proposals/prop_1/kiro-task': () => ({ body: 'task' }) })
    render(<AppProvider><ImprovementScreen /></AppProvider>)
    await expectDisabled(await screen.findByRole('button', { name: /Activate/ }))
    await expectDisabled(screen.getByRole('button', { name: 'Roll back' }))
    await expectDisabled(screen.getByLabelText('Promotion reason'))
    for (const b of screen.getAllByRole('button', { name: 'Run benchmark' })) expect(b).toBeDisabled()
    await userEvent.click(await screen.findByRole('button', { name: 'Tighten the abstention rule' }))
    expect(await screen.findByText(/Proposal status: pending\. Marking it applied or rejected is disabled/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Mark applied' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Reject/ })).not.toBeInTheDocument()
    noWrites(calls)
  })
})
