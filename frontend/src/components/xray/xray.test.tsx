import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Evidence } from '@/lib/api'
import { EventInspector, formatAttributes } from './EventInspector'
import { IncidentExplorer } from '../IncidentExplorer'
import { PAGE_SIZE, XRayScreen } from './XRayScreen'
import { linkCitations } from './xrayModel'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

let line = 0
const ev = (id: string, service: string, level: string, ts: string | null, message: string, o: Partial<Evidence> = {}): Evidence => ({
  id, incident_id: 'inc1', timestamp: ts, ts_utc: ts, service, level, message, kind: 'log', attributes: '{}', source_alias: 'app-logs', source_file: 'case.jsonl', source_line: ++line, ...o,
} as Evidence)

const MESSAGE = 'pool exhausted  (two spaces)\nsecond line <b>not html</b>'
const rows: Evidence[] = [
  ev('e1', 'db', 'ERROR', '2026-11-12T10:00:00Z', MESSAGE, { attributes: '{"host":"db-1","retries":3}', timestamp: '2026-11-12 10:00:00' }),
  ev('e2', 'api', 'WARN', '2026-11-12T10:00:30Z', 'slow upstream'),
  ev('w1', 'web', 'INFO', '2026-11-12T10:03:00Z', 'request a'),
  ev('w2', 'web', 'ERROR', '2026-11-12T10:03:02Z', 'request b failed'),
  ev('w3', 'web', 'INFO', '2026-11-12T10:03:03Z', 'request c'),
  ev('e3', 'api', 'INFO', '2026-11-12T10:05:00Z', 'recovered', { kind: 'metric' }),
  ev('e4', 'db', 'FATAL', '2026-11-12T10:10:00Z', 'db crashed'),
  ev('u1', 'cache', 'weird', null, 'no clock on this row', { timestamp: null }),
]

function stubApi(items: Evidence[], opts: { total?: number; fail?: boolean } = {}) {
  const calls: { url: string; method: string }[] = []
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: String(url), method: init?.method ?? 'GET' })
    if (opts.fail) throw new Error('boom')
    const u = new URL(String(url), 'http://x')
    if (u.pathname === '/api/incidents/inc1/evidence') {
      const offset = Number(u.searchParams.get('offset')), limit = Number(u.searchParams.get('limit'))
      const total = opts.total ?? items.length
      const page = items.slice(offset, offset + limit)
      return new Response(JSON.stringify({ items: page, total, limit, offset, truncated: offset + page.length < total && page.length > 0 }))
    }
    if (u.pathname === '/api/incidents/inc1/investigations') return new Response(JSON.stringify({ items: [] }))  // the Investigation Lens: no saved runs
    if (u.pathname === '/api/incidents/inc1') return new Response(JSON.stringify({ id: 'inc1', title: 'Checkout outage' }))
    return new Response('{}', { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, fetchMock }
}
const markers = () => [...document.querySelectorAll('[data-key]')]
const marker = (name: RegExp | string) => screen.getByRole('button', { name })

describe('XRayScreen rendering', () => {
  it('draws a lane per service, severity markers with shape and text, and a UTC time axis, from the API data only', async () => {
    const { calls } = stubApi(rows)
    render(<XRayScreen incidentId="inc1" />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading evidence')
    await screen.findByRole('region', { name: 'Incident evidence timeline' })
    expect(screen.getByText(/Checkout outage/)).toBeInTheDocument()
    for (const [lane, n] of [['db', 2], ['api', 2], ['web', 3]] as const) expect(screen.getByRole('group', { name: `Lane ${lane}, ${n} events` })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: /Lane cache/ })).not.toBeInTheDocument()  // untimed rows never get a lane
    expect(marker(/^Error event, db, 10:00:00 UTC: pool exhausted/)).toHaveAttribute('data-shape', 'circle')
    expect(marker(/^Warn event, api/)).toHaveAttribute('data-shape', 'triangle')
    expect(marker(/^Fatal event, db/)).toHaveAttribute('data-shape', 'diamond')
    expect(marker(/^Info event, api/)).toHaveAttribute('data-shape', 'ring')
    expect(screen.getByText('TIME (UTC) →')).toBeInTheDocument()
    // Lane names now sit in a label column beside the plot (Task 21.2), so count the plot's own text (axis) together with the label column.
    expect(document.querySelectorAll('svg text, [data-testid="xray-lane-labels"] div').length).toBeGreaterThan(8)
    expect(screen.getByText(/proximity is not causation/)).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Marker legend' })).toHaveTextContent('filled diamond')
    expect(screen.getByLabelText('Summary')).toHaveTextContent('8 of 8')
    expect(calls.every(c => c.method === 'GET')).toBe(true)
    expect(calls.some(c => c.url.includes('/evidence?order=time&limit=500&offset=0'))).toBe(true)
  })

  it('shows an empty state for an incident without evidence', async () => {
    stubApi([])
    render(<XRayScreen incidentId="inc1" />)
    expect(await screen.findByText(/no evidence rows, so there is nothing to plot/)).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Incident evidence timeline' })).not.toBeInTheDocument()
  })

  it('does not plot rows without a timestamp and lists them as untimed', async () => {
    stubApi([ev('n1', 'svc', 'ERROR', null, 'first untimed'), ev('n2', 'svc', 'INFO', 'not a date', 'second untimed', { ts_utc: null })])
    render(<XRayScreen incidentId="inc1" />)
    expect(await screen.findByText(/None of the 2 loaded evidence rows has a usable timestamp/)).toBeInTheDocument()
    expect(markers()).toHaveLength(0)
    const list = screen.getByRole('region', { name: 'Untimed evidence' })
    await userEvent.click(within(list).getByRole('button', { name: /first untimed/ }))
    expect(screen.getByTestId('inspector-message')).toHaveTextContent('first untimed')
    expect(screen.getByText('none; this event is untimed')).toBeInTheDocument()
  })

  it('shows an error with a retry', async () => {
    stubApi(rows, { fail: true })
    render(<XRayScreen incidentId="inc1" />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load evidence')
    stubApi(rows)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('region', { name: 'Incident evidence timeline' })).toBeInTheDocument()
  })

  it('pages through the evidence and warns when it stops at the 2000 row cap', async () => {
    const many = Array.from({ length: 2500 }, (_, i) => ev(`m${i}`, 'svc', 'INFO', new Date(Date.UTC(2026, 10, 12, 10, 0, 0) + i * 1000).toISOString().slice(0, 19) + 'Z', `row ${i}`))
    const { calls } = stubApi(many)
    render(<XRayScreen incidentId="inc1" />)
    expect(await screen.findByText(/Showing 2000 of 2500 evidence rows/)).toBeInTheDocument()
    const offsets = calls.filter(c => c.url.includes('/evidence?')).map(c => Number(new URL(c.url, 'http://x').searchParams.get('offset')))
    expect(offsets).toEqual([0, PAGE_SIZE, 2 * PAGE_SIZE, 3 * PAGE_SIZE])
    expect(screen.getByLabelText('Summary')).toHaveTextContent('2000 of 2500')
  })
})

describe('selection and inspector', () => {
  it('opens the exact stored row on click', async () => {
    stubApi(rows)
    render(<XRayScreen incidentId="inc1" />)
    await screen.findByRole('region', { name: 'Incident evidence timeline' })
    expect(screen.getByText(/Select an event on the canvas/)).toBeInTheDocument()
    await userEvent.click(marker(/^Error event, db/))
    expect(screen.getByTestId('inspector-message').textContent).toBe(MESSAGE)
    expect(marker(/^Error event, db/)).toHaveAttribute('aria-pressed', 'true')
    const insp = screen.getByRole('complementary', { name: 'Event inspector' })
    for (const t of ['2026-11-12 10:00:00', '2026-11-12T10:00:00Z', 'app-logs', 'case.jsonl:1', 'log', 'e1']) expect(insp).toHaveTextContent(t)
    expect(screen.getByTestId('inspector-attributes').textContent).toBe(JSON.stringify({ host: 'db-1', retries: 3 }, null, 2))
    expect(screen.getByRole('link', { name: 'Open in Evidence Graph' })).toHaveAttribute('href', '/graph/inc1?evidence=e1')
  })

  it('copies the evidence id', async () => {
    stubApi(rows)
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<XRayScreen incidentId="inc1" />)
    await screen.findByRole('region', { name: 'Incident evidence timeline' })
    await userEvent.click(marker(/^Warn event, api/))
    fireEvent.click(screen.getByRole('button', { name: 'Copy evidence id e2' }))
    expect(writeText).toHaveBeenCalledWith('e2')
    expect(await screen.findByText('Copied')).toBeInTheDocument()
  })

  it('selects and moves with the keyboard (roving tabindex), and Escape clears the selection and returns to the canvas', async () => {
    stubApi(rows)
    render(<XRayScreen incidentId="inc1" />)
    const canvas = await screen.findByRole('region', { name: 'Incident evidence timeline' })
    expect(markers().filter(m => m.getAttribute('tabindex') === '0')).toHaveLength(1)  // exactly one tab stop
    const first = marker(/^Error event, db/)
    expect(first).toHaveAttribute('tabindex', '0')
    act(() => first.focus())
    await userEvent.keyboard('{Enter}')
    expect(screen.getByTestId('inspector-message').textContent).toBe(MESSAGE)
    await userEvent.keyboard('{ArrowRight}')                       // next event in the db lane
    expect(marker(/^Fatal event, db/)).toHaveFocus()
    expect(marker(/^Fatal event, db/)).toHaveAttribute('tabindex', '0')
    expect(first).toHaveAttribute('tabindex', '-1')
    await userEvent.keyboard('{ArrowDown}')                         // nearest event in the lane below (api): the later one
    expect(marker(/^Info event, api/)).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(marker(/^Warn event, api/)).toHaveFocus()
    await userEvent.keyboard('{ArrowUp}')
    expect(marker(/^Error event, db/)).toHaveFocus()
    await userEvent.keyboard(' ')                                   // Space selects
    expect(marker(/^Error event, db/)).toHaveAttribute('aria-pressed', 'true')
    await userEvent.keyboard('{Escape}')
    expect(screen.getByText(/Select an event on the canvas/)).toBeInTheDocument()
    expect(marker(/^Error event, db/)).toHaveAttribute('aria-pressed', 'false')
    expect(canvas).toHaveFocus()
  })

  it('Escape from the inspector also clears the selection and returns focus to the canvas', async () => {
    stubApi(rows)
    render(<XRayScreen incidentId="inc1" />)
    const canvas = await screen.findByRole('region', { name: 'Incident evidence timeline' })
    await userEvent.click(marker(/^Warn event, api/))
    screen.getByRole('button', { name: 'Copy evidence id e2' }).focus()
    await userEvent.keyboard('{Escape}')
    expect(canvas).toHaveFocus()
    expect(screen.getByText(/Select an event on the canvas/)).toBeInTheDocument()
  })

  it('marks cited evidence and shows the citation check result in the inspector', async () => {
    stubApi(rows)
    const citations = linkCitations({
      id: 'run_1', status: 'succeeded', failure_reason: null, citation_errors: [{ ref: 'claim:0', evidence_id: 'e2', reason: 'wrong_incident' }], citations: [{ ref: 'root_cause', evidence_id: 'e1', valid: 1 }],
      answer: { status: 'diagnosed', summary: '', root_cause: 'x', root_cause_evidence_ids: ['e1'], hypotheses: [], claims: [{ text: 't', evidence_ids: ['e2'] }], next_checks: [], confidence: 0.5 },
    } as never, rows.map(r => r.id))
    render(<XRayScreen incidentId="inc1" citations={citations} sidePanel={<p>lens slot</p>} />)
    await screen.findByRole('region', { name: 'Incident evidence timeline' })
    expect(document.querySelector('[data-cited-ring="valid"]')).not.toBeNull()
    expect(document.querySelector('[data-cited-ring="invalid"]')).not.toBeNull()
    expect(screen.getByText('lens slot')).toBeInTheDocument()
    await userEvent.click(marker(/^Warn event, api/))
    expect(screen.getByText(/the citation check rejected it. Reason: wrong incident/)).toBeInTheDocument()
  })
})

describe('filters', () => {
  it('hides a service lane and its events when its chip is turned off, and restores it on reset', async () => {
    stubApi(rows)
    render(<XRayScreen incidentId="inc1" />)
    await screen.findByRole('region', { name: 'Incident evidence timeline' })
    await userEvent.click(within(screen.getByRole('group', { name: 'Services' })).getByRole('button', { name: 'api' }))
    expect(screen.queryByRole('group', { name: /Lane api/ })).not.toBeInTheDocument()
    expect(screen.getByText('6 of 8 loaded events match')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Reset filters/ }))
    expect(screen.getByRole('group', { name: /Lane api/ })).toBeInTheDocument()
    expect(screen.getByText('8 of 8 loaded events match')).toBeInTheDocument()
  })

  it('filters by severity, evidence kind and a UTC time range, and reports an invalid range', async () => {
    stubApi(rows)
    render(<XRayScreen incidentId="inc1" />)
    await screen.findByRole('region', { name: 'Incident evidence timeline' })
    await userEvent.click(within(screen.getByRole('group', { name: 'Severities' })).getByRole('button', { name: /Info/ }))
    expect(screen.queryByRole('button', { name: /^Info event/ })).not.toBeInTheDocument()
    expect(marker(/^Warn event/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Reset filters/ }))
    await userEvent.selectOptions(screen.getByLabelText('Evidence kind'), 'metric')
    expect(markers()).toHaveLength(1)
    expect(marker(/^Info event, api/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Reset filters/ }))
    fireEvent.change(screen.getByLabelText('From (UTC)'), { target: { value: '2026-11-12T10:04:00' } })
    expect(screen.queryByRole('button', { name: /^Error event, db/ })).not.toBeInTheDocument()
    expect(marker(/^Fatal event, db/)).toBeInTheDocument()
    expect(screen.getByRole('group', { name: /Lane db, 1 event$/ })).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('To (UTC)'), { target: { value: '2026-11-12T10:01:00' } })
    expect(screen.getByRole('alert')).toHaveTextContent('From is after To')
    expect(markers().length).toBeGreaterThan(1)  // an invalid range is not applied
  })

  it('says so when the filters leave nothing to plot', async () => {
    stubApi(rows)
    render(<XRayScreen incidentId="inc1" />)
    await screen.findByRole('region', { name: 'Incident evidence timeline' })
    await userEvent.selectOptions(screen.getByLabelText('Evidence kind'), 'metric')
    await userEvent.click(within(screen.getByRole('group', { name: 'Services' })).getByRole('button', { name: 'api' }))
    expect(screen.getByText('No timed events match the current filters.')).toBeInTheDocument()
  })
})

describe('clusters', () => {
  it('groups close events into a counted marker whose members all stay selectable', async () => {
    stubApi(rows)
    render(<XRayScreen incidentId="inc1" />)
    await screen.findByRole('region', { name: 'Incident evidence timeline' })
    const cluster = marker(/^Cluster of 3 events in web/)
    expect(cluster).toHaveTextContent('3')
    expect(screen.queryByRole('button', { name: /^Info event, web/ })).not.toBeInTheDocument()
    await userEvent.click(cluster)
    const members = screen.getByRole('region', { name: 'Cluster members' })
    const buttons = within(members).getAllByRole('button').filter(b => b.hasAttribute('aria-pressed'))
    expect(buttons).toHaveLength(3)
    await userEvent.click(within(members).getByRole('button', { name: /request b failed/ }))
    expect(screen.getByTestId('inspector-message')).toHaveTextContent('request b failed')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: 'Cluster members' })).not.toBeInTheDocument()
  })

  it('opens a cluster with Enter from the keyboard', async () => {
    stubApi(rows)
    render(<XRayScreen incidentId="inc1" />)
    await screen.findByRole('region', { name: 'Incident evidence timeline' })
    act(() => marker(/^Cluster of 3 events in web/).focus())
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('region', { name: 'Cluster members' })).toBeInTheDocument()
  })
})

describe('?evidence=<id> on load', () => {
  it('selects and focuses the named event', async () => {
    stubApi(rows)
    render(<XRayScreen incidentId="inc1" evidenceId="e3" />)
    await screen.findByRole('region', { name: 'Incident evidence timeline' })
    expect(await screen.findByTestId('inspector-message')).toHaveTextContent('recovered')
    expect(marker(/^Info event, api/)).toHaveFocus()
  })
  it('opens the cluster that contains the event', async () => {
    stubApi(rows)
    render(<XRayScreen incidentId="inc1" evidenceId="w2" />)
    expect(await screen.findByRole('region', { name: 'Cluster members' })).toBeInTheDocument()
    expect(screen.getByTestId('inspector-message')).toHaveTextContent('request b failed')
  })
  it('selects an untimed event from the untimed list', async () => {
    stubApi(rows)
    render(<XRayScreen incidentId="inc1" evidenceId="u1" />)
    expect(await screen.findByTestId('inspector-message')).toHaveTextContent('no clock on this row')
    expect(await screen.findByRole('button', { name: /no clock on this row/ })).toHaveFocus()
  })
  it('says when the id is not among the loaded evidence', async () => {
    stubApi(rows)
    render(<XRayScreen incidentId="inc1" evidenceId="nope" />)
    expect(await screen.findByText(/was not found in the loaded evidence/)).toHaveTextContent('nope')
    expect(screen.getByText(/Select an event on the canvas/)).toBeInTheDocument()
  })
})

describe('EventInspector', () => {
  it('prints empty and non-JSON attributes honestly', () => {
    expect(formatAttributes('{}')).toEqual({ text: '{}', note: null })
    expect(formatAttributes('not json').note).toMatch(/not valid JSON/)
    expect(formatAttributes(undefined).note).toMatch(/did not return/)
    render(<EventInspector evidence={rows[1]} incidentId="inc1" />)
    expect(screen.getByTestId('inspector-attributes').textContent).toBe('{}')
  })
})

describe('navigation entry points', () => {
  it('the incident explorer links the active incident to its X-Ray', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ items: [] }))))
    const incident = { id: 'inc 1', title: 'Checkout outage', source_kind: 'sample', status: 'imported', severity: 'high', event_count: 3, created_at: '2026-11-12T10:00:00Z' }
    render(<IncidentExplorer incidents={[incident]} activeId="inc 1" onError={vi.fn()} onUploaded={vi.fn()} />)
    expect(screen.getByRole('link', { name: 'X-Ray' })).toHaveAttribute('href', '/xray/inc%201')
    expect(screen.getByRole('link', { name: 'Detection' })).toBeInTheDocument()
    expect(await screen.findByText('No evidence matches the filter.')).toBeInTheDocument()
  })
})
