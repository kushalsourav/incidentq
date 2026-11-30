import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EvidenceGraph, Timeline } from '@/lib/api'
import { hrefFor, parsePath } from '@/lib/nav'
import { GraphCanvas } from './GraphCanvas'
import { GraphLegend, GraphScreen, HypothesisExplorer, TimelineView } from './GraphScreen'
import { claimSubgraph, layoutGraph, neighborhood } from './layout'
import { NodePanel } from './NodePanel'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const legend = { observed: 'stated by a record', correlated: 'not causation', inferred: 'AI claim', verified: 'matched a label' }
const graph: EvidenceGraph = {
  nodes: [
    { id: 'svc:db', kind: 'service', label: 'db', service: 'db', ref: 'service:db' },
    { id: 'svc:api', kind: 'service', label: 'api', service: 'api', ref: 'service:api' },
    { id: 'ev:e1', kind: 'evidence', label: 'pool exhausted', service: 'db', at: '2026-11-12T10:00:00Z', severity: 'ERROR', ref: 'evidence:e1' },
    { id: 'ev:e2', kind: 'evidence', label: 'timed out', service: 'api', at: '2026-11-12T10:01:00Z', severity: 'ERROR', ref: 'evidence:e2' },
    { id: 'an:a1', kind: 'anomaly', label: 'burst', service: 'db', at: '2026-11-12T10:00:00Z', severity: 'high', ref: 'anomaly:det_1/a1', rule_id: 'error_burst', details: { n: 3 }, basis: 'threshold' },
    { id: 'cg:g1', kind: 'correlation', label: 'Correlated: db, api', ref: 'correlation:det_1/g1', statement: 'Correlation is temporal. It does not establish causation.', services: ['db', 'api'], basis: ['time_proximity'] },
    { id: 'dx:run_1', kind: 'diagnosis', label: 'db pool exhaustion', ref: 'run:run_1/root_cause', epistemic: 'inferred', assessment: 'unverified', confidence: 0.7, model_id: 'gpt-x' },
    { id: 'hyp:run_1:0', kind: 'hypothesis', label: 'database down', ref: 'run:run_1/hypothesis:0', epistemic: 'inferred', stance: 'rejected', model_id: 'gpt-x' },
  ],
  edges: [
    { id: 'emitted_by:ev:e1->svc:db', relation: 'emitted_by', source: 'ev:e1', target: 'svc:db', epistemic: 'observed', label: 'emitted by', provenance: { source: 'evidence', id: 'e1', evidence_ids: ['e1'] } },
    { id: 'emitted_by:ev:e2->svc:api', relation: 'emitted_by', source: 'ev:e2', target: 'svc:api', epistemic: 'observed', label: 'emitted by', provenance: { source: 'evidence', id: 'e2', evidence_ids: ['e2'] } },
    { id: 'cites:an:a1->ev:e1', relation: 'cites', source: 'an:a1', target: 'ev:e1', epistemic: 'observed', label: 'rule matched', provenance: { source: 'detection_run', id: 'det_1', evidence_ids: ['e1'] } },
    { id: 'groups:cg:g1->an:a1', relation: 'groups', source: 'cg:g1', target: 'an:a1', epistemic: 'correlated', label: 'grouped', provenance: { source: 'detection_run', id: 'det_1' } },
    { id: 'co_occurs:svc:db->svc:api', relation: 'co_occurs', source: 'svc:db', target: 'svc:api', epistemic: 'correlated', label: 'first appeared before (not causal)', provenance: { source: 'detection_run', id: 'det_1' } },
    { id: 'supports:dx:run_1->ev:e1', relation: 'supports', source: 'dx:run_1', target: 'ev:e1', epistemic: 'inferred', label: 'cited as support', provenance: { source: 'investigation_run', id: 'run_1', evidence_ids: ['e1'] } },
    { id: 'contradicts:hyp:run_1:0->ev:e2', relation: 'contradicts', source: 'hyp:run_1:0', target: 'ev:e2', epistemic: 'inferred', label: 'cited against', provenance: { source: 'investigation_run', id: 'run_1', evidence_ids: ['e2'] } },
    { id: 'proposes:dx:run_1->hyp:run_1:0', relation: 'proposes', source: 'dx:run_1', target: 'hyp:run_1:0', epistemic: 'inferred', label: 'considered (rejected)', provenance: { source: 'investigation_run', id: 'run_1' } },
  ],
  legend, banner: 'Correlation and temporal order do not establish causation.', notes: [], filters: {},
  counts: { evidence_total: 2, evidence_matching_filters: 2, evidence_shown: 2, evidence_truncated: 0, nodes: 8, edges: 8 },
  sources: { detection_run_id: 'det_1', run_id: 'run_1', evaluation_id: null }, services: ['api', 'db'], included_incident_ids: ['inc1'],
}

describe('routing', () => {
  it('maps the graph route', () => {
    expect(parsePath('/graph/inc1')).toEqual({ screen: 'graph', incidentId: 'inc1' })
    expect(hrefFor({ screen: 'graph', incidentId: 'a/b' })).toBe('/graph/a%2Fb')
  })
})

describe('layout', () => {
  it('is deterministic, orders service columns by first appearance and puts claims in the bottom layer', () => {
    const a = layoutGraph(graph), b = layoutGraph(JSON.parse(JSON.stringify(graph)))
    expect(a).toEqual(b)
    expect(a.columns.slice(0, 2)).toEqual(['db', 'api'])  // db first appears at 10:00, api at 10:01
    expect(a.positions['svc:db'].x).toBeLessThan(a.positions['svc:api'].x)
    expect(a.positions['ev:e1'].y).toBeGreaterThan(a.positions['svc:db'].y)
    expect(a.positions['dx:run_1'].y).toBeGreaterThan(a.positions['cg:g1'].y)
    expect(Object.keys(a.positions).sort()).toEqual(graph.nodes.map(n => n.id).sort())
  })
  it('computes neighborhoods and claim subgraphs', () => {
    expect(neighborhood(graph.edges, 'ev:e1')).toEqual(new Set(['ev:e1', 'emitted_by:ev:e1->svc:db', 'svc:db', 'cites:an:a1->ev:e1', 'an:a1', 'supports:dx:run_1->ev:e1', 'dx:run_1']))
    expect(claimSubgraph(graph.edges, 'hyp:run_1:0')).toEqual(new Set(['hyp:run_1:0', 'contradicts:hyp:run_1:0->ev:e2', 'ev:e2']))
  })
})

describe('GraphCanvas', () => {
  it('renders every node as a keyboard-selectable button and styles edges by epistemic class', async () => {
    const onSelect = vi.fn()
    const { container } = render(<GraphCanvas graph={graph} selected={null} highlight={null} onSelect={onSelect} />)
    expect(screen.getAllByRole('button', { name: /^(service|evidence|anomaly|correlation|diagnosis|hypothesis):/ })).toHaveLength(8)
    const lines = [...container.querySelectorAll('line[data-edge]')]
    expect(lines).toHaveLength(8)
    expect(lines.find(l => l.getAttribute('data-epistemic') === 'correlated')!.getAttribute('stroke-dasharray')).toBe('6 4')
    expect(lines.find(l => l.getAttribute('data-epistemic') === 'inferred')!.getAttribute('stroke-dasharray')).toBe('2 4')
    expect(lines.find(l => l.getAttribute('data-epistemic') === 'observed')!.getAttribute('stroke-dasharray')).toBeNull()
    screen.getByRole('button', { name: 'evidence: pool exhausted' }).focus()
    await userEvent.keyboard('{Enter}')
    expect(onSelect).toHaveBeenCalledWith('ev:e1')
  })
  it('dims everything outside a highlighted subgraph', () => {
    render(<GraphCanvas graph={graph} selected={null} highlight={claimSubgraph(graph.edges, 'hyp:run_1:0')} onSelect={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'hypothesis: database down' }).getAttribute('opacity')).toBe('1')
    expect(screen.getByRole('button', { name: 'service: db' }).getAttribute('opacity')).toBe('0.18')
  })
})

describe('legend and hypothesis explorer', () => {
  it('explains each epistemic class', () => {
    render(<GraphLegend legend={legend} />)
    const l = screen.getByRole('list', { name: 'Legend' })
    for (const t of ['Observed', 'Correlated', 'AI-inferred', 'Verified']) expect(within(l).getByText(t)).toBeInTheDocument()
    expect(l).toHaveTextContent('not causation')
  })
  it('lists claims with stance and evidence and toggles highlighting', async () => {
    const onToggle = vi.fn()
    render(<HypothesisExplorer graph={graph} active={null} onToggle={onToggle} />)
    expect(screen.getByText('unverified')).toBeInTheDocument()
    expect(screen.getByText('rejected')).toBeInTheDocument()
    await userEvent.click(screen.getAllByRole('button', { name: 'Highlight in graph' })[1])
    expect(onToggle).toHaveBeenCalledWith('hyp:run_1:0')
  })
  it('says when there are no claims', () => {
    render(<HypothesisExplorer graph={{ ...graph, nodes: graph.nodes.filter(n => n.kind !== 'diagnosis' && n.kind !== 'hypothesis') }} active={null} onToggle={vi.fn()} />)
    expect(screen.getByText(/No investigation claims/)).toBeInTheDocument()
  })
})

describe('NodePanel', () => {
  it('opens the original evidence record from the API', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ id: 'e1', incident_id: 'inc1', timestamp: '2026-11-12T10:00:00Z', ts_utc: '2026-11-12T10:00:00Z', service: 'db', level: 'ERROR', message: 'Connection pool wait timeout', source_file: 'case_001.jsonl', source_line: 3, attributes: '{"host":"h1"}' }))))
    render(<NodePanel node={graph.nodes[2]} graph={graph} incidentId="inc1" onClose={vi.fn()} />)
    const rec = await screen.findByLabelText('Original evidence record')
    expect(rec).toHaveTextContent('Connection pool wait timeout')
    expect(rec).toHaveTextContent('case_001.jsonl:3')
    expect(rec).toHaveTextContent('"host": "h1"')
  })
  it('links an evidence node to the same event in X-Ray', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ id: 'e1', incident_id: 'inc 1', timestamp: null, ts_utc: null, service: 'db', level: 'ERROR', message: 'm', source_file: 'f', source_line: 1, attributes: '{}' }))))
    render(<NodePanel node={graph.nodes[2]} graph={graph} incidentId="inc 1" onClose={vi.fn()} />)
    expect(screen.getByRole('link', { name: 'Open in X-Ray' })).toHaveAttribute('href', '/xray/inc%201?evidence=e1')
    await screen.findByLabelText('Original evidence record')
  })
  it('labels AI claims and links to the run and evaluation', () => {
    render(<NodePanel node={graph.nodes[6]} graph={graph} incidentId="inc1" onClose={vi.fn()} />)
    expect(screen.getByText(/AI claim from model gpt-x/)).toBeInTheDocument()
    expect(screen.getByText(/Not verified/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open run and trace' })).toHaveAttribute('href', '/investigate/inc1/run_1')
    expect(screen.getByRole('link', { name: 'Open evaluation' })).toHaveAttribute('href', '/evaluation/inc1/run_1')
  })
  it('shows the causation disclaimer for correlations', () => {
    render(<NodePanel node={graph.nodes[5]} graph={graph} incidentId="inc1" onClose={vi.fn()} />)
    expect(screen.getByRole('note')).toHaveTextContent('does not establish causation')
  })
})

describe('TimelineView', () => {
  const timeline: Timeline = { items: [
    { at: '2026-11-12T10:00:00Z', type: 'evidence', epistemic: 'observed', ref: 'evidence:e1', label: 'pool exhausted', evidence_id: 'e1', service: 'db' },
    { at: '2026-11-12T10:05:00Z', type: 'investigation', epistemic: 'inferred', ref: 'run:run_1', label: 'Investigation succeeded (gpt-x)', run_id: 'run_1' },
  ], untimed: [{ at: null, type: 'evidence', epistemic: 'observed', ref: 'evidence:e9', label: 'no time', evidence_id: 'e9' }], total: 2, untimed_total: 1, limit: 200, note: 'Order in time is not evidence of causation.' }
  it('lists items with their class, the causation note, and selects evidence', async () => {
    const onSelect = vi.fn()
    render(<TimelineView timeline={timeline} onSelectEvidence={onSelect} />)
    expect(screen.getByText('Order in time is not evidence of causation.')).toBeInTheDocument()
    expect(screen.getByText('investigation · inferred')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'pool exhausted' }))
    expect(onSelect).toHaveBeenCalledWith('e1')
    expect(screen.getByText('1 item(s) without timestamps')).toBeInTheDocument()
  })
})
describe('GraphScreen ?evidence=<id>', () => {
  const timeline: Timeline = { items: [], untimed: [], total: 0, untimed_total: 0, limit: 200, note: 'Order in time is not evidence of causation.' }
  const stub = () => vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const u = String(url)
    if (u.includes('/graph')) return new Response(JSON.stringify(graph))
    if (u.includes('/timeline')) return new Response(JSON.stringify(timeline))
    if (u.includes('/investigations')) return new Response(JSON.stringify({ items: [] }))
    return new Response(JSON.stringify({ id: 'e2', incident_id: 'inc1', timestamp: null, ts_utc: null, service: 'api', level: 'ERROR', message: 'timed out', source_file: 'f', source_line: 1, attributes: '{}' }))
  }))
  it('selects the named evidence node and links back to X-Ray', async () => {
    stub()
    render(<GraphScreen incidentId="inc1" evidenceId="e2" />)
    const panel = await screen.findByLabelText('Selected node')
    expect(panel).toHaveTextContent('evidence:e2')
    expect(await within(panel).findByRole('link', { name: 'Open in X-Ray' })).toHaveAttribute('href', '/xray/inc1?evidence=e2')
    expect(screen.getByRole('button', { name: 'evidence: timed out' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('link', { name: 'X-Ray' })).toHaveAttribute('href', '/xray/inc1')
  })
  it('says so when the evidence is not drawn in the graph, and selects nothing', async () => {
    stub()
    render(<GraphScreen incidentId="inc1" evidenceId="missing" />)
    expect(await screen.findByText(/Evidence missing is not drawn in this graph/)).toBeInTheDocument()
    expect(screen.queryByLabelText('Selected node')).not.toBeInTheDocument()
  })
  it('leaves the selection empty without the parameter', async () => {
    stub()
    render(<GraphScreen incidentId="inc1" />)
    await screen.findByRole('group', { name: 'Evidence graph' })
    expect(screen.queryByLabelText('Selected node')).not.toBeInTheDocument()
  })
})
