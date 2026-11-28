import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Dataset, Incident, Notification, Source } from '@/lib/api'
import { hrefFor, parsePath } from '@/lib/nav'
import { AppProvider } from '../AppProvider'
import { ProvenanceDetails, sourceBadge } from '../Provenance'
import { NotificationsScreen } from './NotificationsScreen'
import { DatasetsPanel, SourcesScreen } from './SourcesScreen'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

type R = { status?: number; body: unknown }
function mockApi(routes: Record<string, (init?: RequestInit) => R>) {
  const calls: { key: string; body?: unknown }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`
    calls.push({ key, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const h = routes[key] ?? (key.startsWith('GET /api/notifications?limit=1') ? () => ({ body: { items: [], unread: 0 } }) : key === 'GET /health' ? () => ({ body: { ai_investigator_available: false } }) : key === 'GET /api/incidents' ? () => ({ body: { items: [] } }) : null)
    if (!h) return new Response(JSON.stringify({ detail: `unmocked ${key}` }), { status: 404 })
    const r = h(init)
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 })
  }))
  return calls
}

const inc = (over: Partial<Incident>): Incident => ({ id: 'i', title: 't', source_kind: 'user-upload', status: 'imported', severity: 'unknown', event_count: 1, created_at: '2026', ...over })

describe('routing', () => {
  it('maps the new screens', () => {
    expect(parsePath('/sources')).toEqual({ screen: 'sources' })
    expect(parsePath('/notifications')).toEqual({ screen: 'notifications' })
    expect(hrefFor({ screen: 'sources' })).toBe('/sources')
  })
})

describe('provenance', () => {
  it('labels every source kind and never guesses unknown ones', () => {
    expect(sourceBadge(inc({ source_kind: 'controlled-synthetic' }))).toBe('CONTROLLED SAMPLE')
    expect(sourceBadge(inc({ source_kind: 'public-dataset', provenance: { dataset: 'petshop' } }))).toBe('PUBLIC DATASET · PETSHOP')
    expect(sourceBadge(inc({ source_kind: 'live-cloudwatch' }))).toBe('LIVE · CLOUDWATCH')
    expect(sourceBadge(inc({ source_kind: 'something-new' }))).toBe('SOMETHING-NEW')
  })
  it('shows dataset, commit, license, citation and label notes from the stored record', () => {
    render(<ProvenanceDetails incident={inc({ source_kind: 'public-dataset', provenance: { dataset: 'loghub', authentic: true, path: 'BGL/BGL_2k.log_structured.csv', commit: 'dd61d0952749ee79', terms: 'research use',
      citation: ['Zhu et al.', 'Oliner & Stearley'], labels: 'No incident-level root cause', labels_excluded: 'The upstream Label column was removed', untimed_records: 0, upstream: 'https://github.com/logpai/loghub' } })} />)
    const p = screen.getByLabelText('Provenance')
    for (const t of ['Authentic source data', 'BGL/BGL_2k.log_structured.csv', 'dd61d09527', 'research use', 'Zhu et al. · Oliner & Stearley', 'Label column was removed']) expect(p).toHaveTextContent(t)
  })
  it('distinguishes controlled samples and uploads', () => {
    render(<ProvenanceDetails incident={inc({ source_kind: 'controlled-synthetic' })} />)
    expect(screen.getByLabelText('Provenance')).toHaveTextContent('Not real or production data')
  })
})

const ds = (over: Partial<Dataset> = {}): Dataset => ({ id: 'petshop', name: 'Amazon PetShop RCA dataset', upstream: 'https://github.com/x', commit: '2e96f937c4c044b8', license: 'CC-BY-4.0', citation: 'Hardt et al. 2024',
  content: 'metrics', labels: 'evaluator only', fetched: null, available_issues: 0, imported: 0, fetch_command: 'python3 scripts/datasets/fetch_petshop.py', ...over })

describe('DatasetsPanel', () => {
  it('explains how to fetch when data is absent and disables import', async () => {
    mockApi({ 'GET /api/datasets': () => ({ body: { items: [ds()] } }) })
    render(<DatasetsPanel onImported={vi.fn()} />)
    const card = await screen.findByLabelText('Dataset petshop')
    expect(card).toHaveTextContent('Not fetched on this machine')
    expect(card).toHaveTextContent('fetch_petshop.py')
    expect(within(card).getByRole('button', { name: 'Import' })).toBeDisabled()
  })
  it('imports and reports the real result', async () => {
    const onImported = vi.fn()
    mockApi({
      'GET /api/datasets': () => ({ body: { items: [ds({ fetched: { commit: 'c', fetched_at: '2026-11-27T10:00:00Z', files: 6 }, available_issues: 3 })] } }),
      'POST /api/datasets/petshop/import': () => ({ body: { created: ['a', 'b'], skipped: ['c'], errors: [] } }),
    })
    render(<DatasetsPanel onImported={onImported} />)
    await userEvent.click(within(await screen.findByLabelText('Dataset petshop')).getByRole('button', { name: 'Import' }))
    expect(await screen.findByRole('status')).toHaveTextContent('petshop: 2 incident(s) created, 1 already present, 0 error(s)')
    expect(onImported).toHaveBeenCalled()
  })
})

const src = (over: Partial<Source> = {}): Source => ({ id: 'src_1', kind: 'cloudwatch_logs', name: 'payments prod', config: { region: 'eu-west-1', log_group_name: '/aws/ecs/payments' }, enabled: true,
  poll_interval_s: 300, auto_investigate: false, created_at: '2026', cursor_ms: null, current_incident_id: null, freshness: 'never_synced', last_success_at: null, last_sync: null, syncing: false, ...over })

describe('SourcesScreen', () => {
  it('never shows an unsynced source as healthy, and reports a failing one', async () => {
    mockApi({ 'GET /api/datasets': () => ({ body: { items: [] } }),
      'GET /api/sources': () => ({ body: { items: [src(), src({ id: 'src_2', name: 'search', kind: 'opensearch', config: { url: 'https://s', index: 'logs-*', password_env: 'INCIDENTIQ_OPENSEARCH_PW', password_env_set: false }, freshness: 'failing', last_success_at: '2026-11-27T09:00:00Z' })], scheduler: false } }) })
    render(<AppProvider><SourcesScreen /></AppProvider>)
    const a = await screen.findByLabelText('Source payments prod')
    expect(a).toHaveTextContent('never synced (status unknown)')
    expect(a).not.toHaveTextContent('fresh')
    const b = screen.getByLabelText('Source search')
    expect(b).toHaveTextContent('failing')
    expect(b).toHaveTextContent('INCIDENTIQ_OPENSEARCH_PW NOT set')
    expect(screen.getByText('SCHEDULER OFF · SYNC MANUALLY')).toBeInTheDocument()
  })
  it('syncs on demand and shows the stored result, including errors', async () => {
    mockApi({ 'GET /api/datasets': () => ({ body: { items: [] } }), 'GET /api/sources': () => ({ body: { items: [src()], scheduler: false } }),
      'POST /api/sources/src_1/sync': () => ({ body: { id: 's', status: 'error', error_code: 'no_credentials', error: 'No AWS credentials found', fetched: 0, inserted: 0, new_anomalies: 0 } }),
      'GET /api/sources/src_1/syncs': () => ({ body: { items: [] } }) })
    render(<AppProvider><SourcesScreen /></AppProvider>)
    await userEvent.click(within(await screen.findByLabelText('Source payments prod')).getByRole('button', { name: 'Sync now' }))
    expect(await screen.findByText(/Sync failed \[no_credentials\]: No AWS credentials found/)).toBeInTheDocument()
  })
  it('submits a CloudWatch source without any credential fields and shows validation errors', async () => {
    const calls = mockApi({ 'GET /api/datasets': () => ({ body: { items: [] } }), 'GET /api/sources': () => ({ body: { items: [], scheduler: false } }),
      'POST /api/sources': () => ({ status: 422, body: { detail: 'region must be an AWS region such as eu-west-1' } }) })
    render(<AppProvider><SourcesScreen /></AppProvider>)
    await userEvent.type(await screen.findByLabelText('Source name'), 'prod')
    await userEvent.type(screen.getByLabelText('AWS region'), 'mars')
    await userEvent.type(screen.getByLabelText('Log group name'), '/aws/x')
    await userEvent.click(screen.getByRole('button', { name: 'Add source' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('region must be an AWS region')
    const body = calls.find(c => c.key === 'POST /api/sources')!.body as Record<string, unknown>
    expect(body).toMatchObject({ kind: 'cloudwatch_logs', name: 'prod', config: { region: 'mars', log_group_name: '/aws/x' } })
    expect(JSON.stringify(body)).not.toMatch(/secret|access_key|password"/i)
  })
})

describe('NotificationsScreen', () => {
  const n = (over: Partial<Notification>): Notification => ({ id: 'n1', created_at: '2026-11-27T10:00:00Z', kind: 'anomaly_detected', severity: 'high', title: '3 new anomalies in payments prod', body: {}, incident_id: 'live_src_1_1', source_id: 'src_1', run_id: null, read_at: null, ...over })
  it('lists notifications with links and marks them read', async () => {
    const calls = mockApi({ 'GET /api/notifications': () => ({ body: { items: [n({}), n({ id: 'n2', kind: 'sync_failed', severity: 'warning', title: 'Sync failed', body: { error: 'throttled' }, incident_id: null })], unread: 2 } }),
      'POST /api/notifications/n1/read': () => ({ body: { marked: 1 } }) })
    render(<AppProvider><NotificationsScreen /></AppProvider>)
    const list = await screen.findByLabelText('Notifications')
    expect(list).toHaveTextContent('3 new anomalies in payments prod')
    expect(list).toHaveTextContent('throttled')
    expect(within(list).getAllByRole('link', { name: 'incident' })[0]).toHaveAttribute('href', '/detection/live_src_1_1')
    await userEvent.click(within(list).getAllByRole('button', { name: 'Mark read' })[0])
    expect(calls.some(c => c.key === 'POST /api/notifications/n1/read')).toBe(true)
  })
  it('shows an empty state', async () => {
    mockApi({ 'GET /api/notifications': () => ({ body: { items: [], unread: 0 } }) })
    render(<AppProvider><NotificationsScreen /></AppProvider>)
    expect(await screen.findByText('No notifications.')).toBeInTheDocument()
  })
})
