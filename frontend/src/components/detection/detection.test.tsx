import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Anomaly, CorrelationGroup, DetectionRun, HistoryEvent, IncidentDetail, TimeSeries } from '@/lib/api'
import { hrefFor, parsePath } from '@/lib/nav'
import { CorrelationPanel } from './CorrelationPanel'
import { DetectionPanel } from './DetectionPanel'
import { IncidentManagement } from './IncidentManagement'
import { TimeSeriesChart } from './TimeSeriesChart'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function mockFetch(handler: (url: string, init?: RequestInit) => { status?: number; body: unknown }) {
  const calls: { url: string; init?: RequestInit }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init })
    const { status = 200, body } = handler(url, init)
    return new Response(JSON.stringify(body), { status })
  }))
  return calls
}

const anomaly = (over: Partial<Anomaly> = {}): Anomaly => ({
  id: 'an_1', rule_id: 'error_burst', category: 'errors', severity: 'medium', service: 'payment-api', window_start: '2026-11-12T10:02:00Z', window_end: '2026-11-12T10:04:00Z',
  score: 3, summary: '3 severe events within 120 s', basis: 'threshold', details: { min_required: 3 }, evidence_ids: ['ev_a', 'ev_b'], evidence_total: 2, ...over,
})
const group: CorrelationGroup = {
  id: 'cg_1', anomaly_ids: ['an_0', 'an_1', 'an_2'], services: ['payment-api', 'checkout-api'], window_start: '2026-11-12T10:00:00Z', window_end: '2026-11-12T10:04:00Z',
  basis: ['time_proximity'], earliest_signal_anomaly_id: 'an_1', preceding_change_anomaly_ids: ['an_0'], statement: 'Correlation is temporal or identifier-based. It does not establish causation.',
  timeline: [
    { at: '2026-11-12T10:00:00Z', anomaly_id: 'an_0', rule_id: 'pattern:deployment', category: 'change', service: 'payment-api', summary: '1 change event(s)', evidence_ids: ['ev_d'] },
    { at: '2026-11-12T10:02:00Z', anomaly_id: 'an_1', rule_id: 'error_burst', category: 'errors', service: 'payment-api', summary: 'pool errors', evidence_ids: ['ev_a'] },
    { at: '2026-11-12T10:03:00Z', anomaly_id: 'an_2', rule_id: 'pattern:timeout', category: 'latency', service: 'checkout-api', summary: 'timeouts', evidence_ids: ['ev_c'] },
  ],
}
const run = (over: Partial<DetectionRun['result']> = {}): DetectionRun => ({
  id: 'det_1', incident_id: 'inc1', created_at: '2026-11-27T10:00:00Z', detector_version: '1.0.0', config_version: 'v1', config_hash: 'abcdef123456', included_incident_ids: ['inc1'],
  evidence_count: 6, anomaly_count: 1,
  result: { detector_version: '1.0.0', note: 'Anomalies are deterministic rule hits over stored evidence. They are not confirmed incidents and not diagnoses.', counts: { evidence: 6, logs: 6, metrics: 0, timed: 6, untimed: 0 },
    anomalies: [anomaly()], correlations: [], uncorrelated_anomaly_ids: ['an_1'], skipped: [{ rule_id: 'error_rate_baseline', reason: 'insufficient_history', observed: 6, required: 11, unit: '60s buckets' }], ...over },
})
const incident = (over: Partial<IncidentDetail> = {}): IncidentDetail => ({ id: 'inc1', title: 'Checkout timeout', source_kind: 'controlled-synthetic', status: 'detected', severity: 'high', event_count: 6, created_at: '2026', affected_services: [], merged_into: null, ...over })

describe('routing', () => {
  it('maps the detection route', () => {
    expect(parsePath('/detection/sample_checkout')).toEqual({ screen: 'detection', incidentId: 'sample_checkout' })
    expect(hrefFor({ screen: 'detection', incidentId: 'a b' })).toBe('/detection/a%20b')
  })
})

describe('DetectionPanel', () => {
  it('lists anomalies with evidence citations, skipped rules and the non-diagnosis note', async () => {
    render(<DetectionPanel run={run()} />)
    expect(screen.getByText(/not confirmed incidents and not diagnoses/)).toBeInTheDocument()
    expect(screen.getByText('3 severe events within 120 s')).toBeInTheDocument()
    expect(screen.getByText(/not enough history for a baseline, 6 of 11 60s buckets needed/)).toBeInTheDocument()
    await userEvent.click(screen.getByText('3 severe events within 120 s'))
    expect(screen.getByRole('button', { name: 'ev_a' })).toBeInTheDocument()
  })
  it('explains an empty result without claiming health', () => {
    render(<DetectionPanel run={run({ anomalies: [], skipped: [] })} />)
    expect(screen.getByText(/not proof the system is healthy/)).toBeInTheDocument()
  })
  it('labels change events as context, not failures', async () => {
    render(<DetectionPanel run={run({ anomalies: [anomaly({ id: 'an_c', rule_id: 'pattern:deployment', category: 'change', severity: 'low', summary: '1 change event(s)' })] })} />)
    await userEvent.click(screen.getByText('1 change event(s)'))
    expect(screen.getByText(/not evidence of a failure by itself/)).toBeInTheDocument()
  })
})

describe('CorrelationPanel', () => {
  it('shows services in order, the causation disclaimer, the earliest signal and the preceding change', () => {
    render(<CorrelationPanel groups={[group]} anomalies={[anomaly()]} />)
    const g = screen.getByRole('region', { name: 'Correlation group' })
    expect(within(g).getByText('payment-api → checkout-api')).toBeInTheDocument()
    expect(within(g).getByRole('note')).toHaveTextContent('does not establish causation')
    expect(within(g).getByRole('note')).toHaveTextContent('not a causal chain')
    expect(within(g).getByText('earliest observed signal')).toBeInTheDocument()
    expect(within(g).getByText('change before the first signal')).toBeInTheDocument()
    expect(g.textContent?.toLowerCase()).not.toContain('root cause')
  })
  it('explains when there is no correlation', () => {
    render(<CorrelationPanel groups={[]} anomalies={[]} />)
    expect(screen.getByText(/No correlation across services/)).toBeInTheDocument()
  })
})

const series = (over: Partial<TimeSeries> = {}): TimeSeries => ({
  bucket_seconds: 60, start: '2026-11-12T10:00:00Z', end: '2026-11-12T10:03:00Z', included_incident_ids: ['inc1'],
  buckets: [{ start: '2026-11-12T10:00:00Z', total: 2, errors: 0, warnings: 1 }, { start: '2026-11-12T10:01:00Z', total: 0, errors: 0, warnings: 0 }, { start: '2026-11-12T10:02:00Z', total: 3, errors: 2, warnings: 0 }],
  services: [], metrics: [{ service: 'db', metric: 'cpu_pct', unit: '%', points: [{ at: '2026-11-12T10:00:00Z', value: 40, evidence_id: 'ev_m1' }, { at: '2026-11-12T10:02:00Z', value: 97, evidence_id: 'ev_m2' }] }],
  untimed_log_events: 1, untimed_metric_points: 0, ...over,
})

describe('TimeSeriesChart', () => {
  it('draws bars and metric points from the API data and opens anomaly evidence', async () => {
    const { container } = render(<TimeSeriesChart series={series()} anomalies={[anomaly(), anomaly({ id: 'an_u', window_start: null, window_end: null })]} />)
    expect(container.querySelectorAll('circle')).toHaveLength(2)
    expect(screen.getAllByTestId('anomaly-window')).toHaveLength(1)  // the untimed anomaly is not placed on the axis
    expect(screen.getByText(/1 record\(s\) without timestamps are not shown/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Anomaly: 3 severe events/ }))
    const region = screen.getByRole('region', { name: 'Selected anomaly' })
    expect(within(region).getByRole('button', { name: 'ev_a' })).toBeInTheDocument()
  })
  it('shows an explanation instead of an empty chart', () => {
    render(<TimeSeriesChart series={series({ buckets: [], metrics: [], start: null, end: null, untimed_log_events: 3 })} anomalies={[]} />)
    expect(screen.getByRole('status')).toHaveTextContent('3 record(s) have no timestamp')
  })
})

describe('IncidentManagement', () => {
  const hist: HistoryEvent[] = [{ id: 2, at: '2026-11-27T10:01:00Z', kind: 'status_changed', actor: 'detector', data: { from: 'imported', to: 'detected', reason: 'detection run det_1' } },
    { id: 1, at: '2026-11-27T10:00:00Z', kind: 'created', actor: 'system', data: { source_kind: 'user-upload', event_count: 3 } }]

  it('offers only valid transitions and posts the chosen one with a reason', async () => {
    const calls = mockFetch(() => ({ body: { status: 'investigating' } }))
    const onChanged = vi.fn()
    render(<IncidentManagement incident={incident()} others={[]} history={hist} onChanged={onChanged} />)
    expect(screen.getByRole('button', { name: 'Mark investigating' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Mark resolved|Mark diagnosed/ })).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Reason for status change'), 'paging on-call')
    await userEvent.click(screen.getByRole('button', { name: 'Mark investigating' }))
    expect(calls[0].url).toBe('/api/incidents/inc1/status')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ status: 'investigating', reason: 'paging on-call' })
    expect(onChanged).toHaveBeenCalled()
    expect(screen.getByText(/Status imported → detected: detection run det_1/)).toBeInTheDocument()
  })

  it('shows a reopen action for resolved incidents and server errors for rejected changes', async () => {
    mockFetch(() => ({ status: 409, body: { detail: "Cannot change status from 'resolved' to 'investigating'. Allowed: investigating" } }))
    render(<IncidentManagement incident={incident({ status: 'resolved' })} others={[]} history={[]} onChanged={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Reopen as investigating' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot change status')
  })

  it('saves services, adds a note and merges a duplicate', async () => {
    const calls = mockFetch(() => ({ body: {} }))
    const others = [incident({ id: 'inc2', title: 'Duplicate alert' }), incident({ id: 'inc3', title: 'Already merged', status: 'merged' })]
    render(<IncidentManagement incident={incident()} others={others} history={[]} onChanged={vi.fn()} />)
    await userEvent.type(screen.getByLabelText('Affected services'), 'payment-api, checkout-api')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(JSON.parse(String(calls.at(-1)!.init?.body))).toEqual({ services: ['payment-api', 'checkout-api'] })
    await userEvent.type(screen.getByLabelText('Note'), 'Raised pool size')
    await userEvent.click(screen.getByRole('button', { name: 'Add note' }))
    expect(calls.at(-1)!.url).toBe('/api/incidents/inc1/notes')
    const select = screen.getByLabelText('Duplicate incident to merge')
    expect(within(select).queryByText(/Already merged/)).not.toBeInTheDocument()
    await userEvent.selectOptions(select, 'inc2')
    await userEvent.click(screen.getByRole('button', { name: 'Merge into this' }))
    expect(calls.at(-1)!.url).toBe('/api/incidents/inc1/merge')
    expect(JSON.parse(String(calls.at(-1)!.init?.body))).toEqual({ source_incident_id: 'inc2' })
  })

  it('makes a merged incident read-only', () => {
    render(<IncidentManagement incident={incident({ status: 'merged', merged_into: 'inc9' })} others={[]} history={[]} onChanged={vi.fn()} />)
    expect(screen.getByText(/It is read-only/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Mark/ })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Severity')).toBeDisabled()
    expect(screen.queryByLabelText('Duplicate incident to merge')).not.toBeInTheDocument()
  })
})
