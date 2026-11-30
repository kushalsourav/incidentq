import { expect, test, type Page } from '@playwright/test'
// Real browser, Next.js build, FastAPI + SQLite (throwaway database). X-Ray reads saved evidence only: no model call is made.
test.describe.configure({ mode: 'serial' })
let page: Page
const nonGet: string[] = []
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage()
  page.on('request', r => { if (/:(8000|8100|3100)\/api\//.test(r.url()) && r.method() !== 'GET') nonGet.push(`${r.method()} ${r.url()}`) })
})
test.afterAll(async () => { await page.close() })

test('X-Ray opens from the incident explorer, plots one lane per service and selects an event by click', async () => {
  await page.goto('/incidents/sample_checkout')
  await page.getByRole('main').getByRole('link', { name: 'X-Ray', exact: true }).click()  // not the sidebar 'Incident X-Ray' link: its href is /incidents until the incident list has loaded (Task 21.3)
  await expect(page).toHaveURL(/\/xray\/sample_checkout$/)
  await expect(page.getByRole('region', { name: 'Incident evidence timeline' })).toBeVisible()
  for (const lane of ['payment-api', 'checkout-api', 'db']) await expect(page.getByRole('group', { name: new RegExp(`^Lane ${lane}, `) })).toBeVisible()
  await expect(page.getByText(/proximity is not causation/)).toBeVisible()
  await page.getByRole('button', { name: /^Error event, payment-api/ }).click()
  const inspector = page.getByRole('complementary', { name: 'Event inspector' })
  await expect(inspector.getByTestId('inspector-message')).toHaveText('Connection pool wait timeout: all 20 connections occupied')
  await expect(inspector).toContainText('case_001.jsonl:3')
  await expect(inspector).toContainText('2026-11-12T10:02:00Z')
})

test('keyboard selection works and Escape returns focus to the canvas', async () => {
  await page.goto('/xray/sample_checkout')
  const first = page.locator('[data-key][tabindex="0"]')
  await expect(first).toHaveCount(1)
  await first.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('complementary', { name: 'Event inspector' }).getByTestId('inspector-message')).not.toBeEmpty()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Space')
  await expect(page.locator('[data-key][aria-pressed="true"]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.getByText(/Select an event on the canvas/)).toBeVisible()
  await expect(page.getByRole('region', { name: 'Incident evidence timeline' })).toBeFocused()
})

test('the inspector opens the same evidence in the graph, and the graph links back to X-Ray', async () => {
  await page.goto('/xray/sample_checkout')
  await page.getByRole('button', { name: /^Error event, payment-api/ }).click()
  await page.getByRole('link', { name: 'Open in Evidence Graph' }).click()
  await expect(page).toHaveURL(/\/graph\/sample_checkout\?evidence=/)
  const panel = page.getByLabel('Selected node')
  await expect(panel.getByLabel('Original evidence record')).toContainText('Connection pool wait timeout: all 20 connections occupied')
  await panel.getByRole('link', { name: 'Open in X-Ray' }).click()
  await expect(page).toHaveURL(/\/xray\/sample_checkout\?evidence=/)
  await expect(page.getByTestId('inspector-message')).toHaveText('Connection pool wait timeout: all 20 connections occupied')
})

test('an unknown ?evidence id gets a clear notice and X-Ray made no write requests', async () => {
  await page.goto('/xray/sample_checkout?evidence=not-a-real-id')
  await expect(page.getByText(/was not found in the loaded evidence/)).toBeVisible()
  expect(nonGet).toEqual([])
})

test('the Investigation and Trust lenses read a saved run: cited events are ringed and a chip selects the same event', async () => {
  // The run is created through the protocol-stub model in the throwaway e2e database. The X-Ray page itself only reads.
  const started = await page.request.post('/api/incidents/sample_checkout/investigations')
  const runId = (await started.json()).id as string
  await expect.poll(async () => (await (await page.request.get(`/api/investigations/${runId}`)).json()).status, { timeout: 20_000 }).toBe('succeeded')
  nonGet.length = 0
  await page.goto('/xray/sample_checkout')
  await page.getByRole('tab', { name: /^Investigation/ }).click()  // Task 21.2: the lenses are tabs of one side panel
  const lens = page.getByRole('region', { name: 'Investigation Lens' })
  await expect(lens.getByText('payment-api connection pool exhaustion')).toBeVisible()
  await expect(lens).toContainText('Saved run, not live')
  await expect(lens).toContainText(runId)
  await expect(lens).toContainText('protocol-stub')
  await expect(page.locator('[data-cited-ring="valid"]').first()).toBeVisible()
  await expect(page.getByRole('list', { name: 'Marker legend' })).toContainText('Cited by the saved run')
  await lens.getByRole('button', { name: /^Select evidence ev_.* on the canvas$/ }).first().click()
  await expect(page.getByRole('tab', { name: /^Investigation/ })).toHaveAttribute('aria-selected', 'true')  // the user keeps their place
  await expect(page.getByRole('group', { name: 'Selected event' })).toBeVisible()
  await page.getByRole('button', { name: 'Open full inspector' }).click()
  await expect(page.getByTestId('inspector-message')).not.toBeEmpty()
  await expect(page.locator('[data-key][aria-pressed="true"]')).toHaveCount(1)
  await page.getByRole('tab', { name: /^Trust/ }).click()
  const trust = page.getByRole('region', { name: 'Trust Lens' })
  await expect(trust).toContainText('No evaluation yet')
  await expect(trust).toContainText('self-reported by the model, not independently verified')
  await expect(trust.getByRole('button')).toHaveCount(0)
  expect(nonGet).toEqual([])
})

// ---- Task 20.8: complete user path, keyboard-only path, dense data and untimed data (all on the throwaway e2e database, stub model only) ----
type Row = { id: string; message: string; service: string; level: string; ts_utc: string | null; source_file: string; source_line: number }
const evidenceOf = async (incidentId: string) => ((await (await page.request.get(`/api/incidents/${incidentId}/evidence?order=time&limit=500`)).json()).items as Row[])
async function upload(title: string, lines: object[]) {
  const res = await page.request.post('/api/incidents/upload', { multipart: { title, file: { name: 'xray.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from(lines.map(l => JSON.stringify(l)).join('\n') + '\n') } } })
  expect(res.status()).toBe(201)
  return (await res.json()).id as string
}

test('complete path: explorer, incident, X-Ray, mouse selection shows the stored row, cited events are ringed, a cited id selects the same event, Escape and back clear it', async () => {
  // A saved run through the protocol stub (no real model). X-Ray itself never starts one.
  const started = await page.request.post('/api/incidents/sample_checkout/investigations')
  const runId = (await started.json()).id as string
  await expect.poll(async () => (await (await page.request.get(`/api/investigations/${runId}`)).json()).status, { timeout: 20_000 }).toBe('succeeded')
  const cited = ((await (await page.request.get(`/api/investigations/${runId}`)).json()).answer.root_cause_evidence_ids as string[])
  expect(cited.length).toBeGreaterThan(0)
  const stored = await evidenceOf('sample_checkout')
  nonGet.length = 0

  // Incident Explorer -> incident -> X-Ray
  await page.goto('/incidents')
  await page.getByRole('link', { name: /Checkout timeout/ }).click()
  await expect(page).toHaveURL(/\/incidents\/sample_checkout$/)
  await page.getByRole('main').getByRole('link', { name: 'X-Ray', exact: true }).click()  // not the sidebar 'Incident X-Ray' link: its href is /incidents until the incident list has loaded (Task 21.3)
  await expect(page).toHaveURL(/\/xray\/sample_checkout$/)
  const canvas = page.getByRole('region', { name: 'Incident evidence timeline' })
  await expect(canvas).toBeVisible()

  // Mouse selection of an event that the saved run does NOT cite as its first id, so the later chip click is a visible change.
  const otherId = stored.map(r => r.id).find(id => !cited.includes(id) && id !== cited[0]) as string
  const marker = page.locator(`[data-event-id="${otherId}"]`)
  await marker.click()
  await expect(marker).toHaveAttribute('aria-pressed', 'true')
  const inspector = page.getByRole('complementary', { name: 'Event inspector' })
  const row = stored.find(r => r.id === otherId) as Row
  await expect(inspector.getByTestId('inspector-message')).toHaveText(row.message)
  await expect(inspector.getByText(row.id, { exact: true })).toBeVisible()
  await expect(inspector).toContainText(`${row.source_file}:${row.source_line}`)
  await expect(inspector).toContainText(row.service)
  if (row.ts_utc) await expect(inspector).toContainText(row.ts_utc.replace('+00:00', 'Z'))

  // The cited events of the saved run are ringed and named in the legend and in the markers' accessible names.
  await page.getByRole('tab', { name: /^Investigation/ }).click()
  const lens = page.getByRole('region', { name: 'Investigation Lens' })
  await expect(lens).toContainText(runId)
  await expect(lens).toContainText('Saved run, not live')
  for (const id of cited) await expect(page.locator(`[data-event-id="${id}"] [data-cited-ring]`)).toHaveCount(1)
  await expect(page.getByRole('list', { name: 'Marker legend' })).toContainText('Cited by the saved run')

  // A cited id in the Investigation Lens selects the same event on the canvas and in the inspector.
  const chipId = cited[0]
  await lens.getByRole('button', { name: `Select evidence ${chipId} on the canvas` }).first().click()
  const chipRow = stored.find(r => r.id === chipId) as Row
  const summary = page.getByRole('group', { name: 'Selected event' })  // the chip keeps the Investigation tab open and summarises the event
  await expect(summary).toContainText(chipId)
  await summary.getByRole('button', { name: 'Open full inspector' }).click()
  await expect(inspector.getByText(chipId, { exact: true })).toBeVisible()
  await expect(inspector.getByTestId('inspector-message')).toHaveText(chipRow.message)
  await expect(page.locator(`[data-event-id="${chipId}"]`)).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator(`[data-event-id="${otherId}"]`)).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('[data-key][aria-pressed="true"]')).toHaveCount(1)

  // Escape clears the selection and returns focus to the canvas.
  await page.keyboard.press('Escape')
  await expect(page.getByText(/Select an event on the canvas/)).toBeVisible()
  await expect(page.locator('[data-key][aria-pressed="true"]')).toHaveCount(0)
  await expect(canvas).toBeFocused()

  // Browser back: leave for the graph through the inspector link, come back, and the page opens with no selection.
  await page.locator(`[data-event-id="${chipId}"]`).click()
  await inspector.getByRole('link', { name: 'Open in Evidence Graph' }).click()
  await expect(page).toHaveURL(/\/graph\/sample_checkout\?evidence=/)
  await page.goBack()
  await expect(page).toHaveURL(/\/xray\/sample_checkout$/)
  await expect(page.getByText(/Select an event on the canvas/)).toBeVisible()
  await expect(page.locator('[data-key][aria-pressed="true"]')).toHaveCount(0)
  await expect(canvas).toBeVisible()
  expect(nonGet).toEqual([])
})

test('keyboard only: Tab reaches the canvas, arrows move, Enter selects, Escape clears (no mouse)', async () => {
  await page.goto('/xray/sample_checkout')
  await expect(page.getByRole('region', { name: 'Incident evidence timeline' })).toBeVisible()
  await expect(page.locator('[data-key]').first()).toBeVisible()
  await page.locator('body').press('Tab')  // focus starts at the document; no pointer input is used from here on
  const focusedKey = () => page.evaluate(() => (document.activeElement?.closest('[data-key]') as HTMLElement | null)?.dataset.key ?? null)
  let key: string | null = null
  for (let i = 0; i < 80 && !key; i++) { key = await focusedKey(); if (!key) await page.keyboard.press('Tab') }
  expect(key, 'Tab reaches a canvas marker').not.toBeNull()
  const start = key
  await page.keyboard.press('ArrowDown')
  const afterDown = await focusedKey()
  expect(afterDown).not.toBe(start)  // moved to another lane
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Home')
  await expect(page.locator('[data-key][aria-pressed="true"]')).toHaveCount(0)  // moving never selects
  await page.keyboard.press('Enter')
  const inspector = page.getByRole('complementary', { name: 'Event inspector' })
  await expect(inspector.getByTestId('inspector-message')).not.toBeEmpty()
  await expect(page.locator('[data-key][aria-pressed="true"]')).toHaveCount(1)
  const pressedId = await page.locator('[data-key][aria-pressed="true"]').getAttribute('data-event-id')
  const row = (await evidenceOf('sample_checkout')).find(r => r.id === pressedId) as Row
  await expect(inspector.getByTestId('inspector-message')).toHaveText(row.message)
  await page.keyboard.press('Escape')
  await expect(page.getByText(/Select an event on the canvas/)).toBeVisible()
  await expect(page.locator('[data-key][aria-pressed="true"]')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Incident evidence timeline' })).toBeFocused()
})

test('dense incident (150 events): clusters appear and every member stays reachable', async () => {
  const t = (s: number) => new Date(Date.UTC(2026, 10, 12, 10, 0, 0) + s * 1000).toISOString().replace('.000Z', 'Z')
  const lines = [
    ...Array.from({ length: 130 }, (_, i) => ({ timestamp: t(i), service: 'bulk-api', level: i % 20 === 0 ? 'ERROR' : 'INFO', message: `request ${i} handled` })),
    ...Array.from({ length: 20 }, (_, i) => ({ timestamp: t(i * 6), service: 'bulk-db', level: 'WARN', message: `slow query ${i}` })),
  ]
  const id = await upload('E2E dense X-Ray', lines)
  const stored = await evidenceOf(id)
  expect(stored.length).toBe(150)
  await page.goto(`/xray/${id}`)
  await expect(page.getByRole('group', { name: /^Lane bulk-api, 130 events/ })).toBeVisible()
  await expect(page.getByRole('group', { name: /^Lane bulk-db, 20 events/ })).toBeVisible()
  const clusters = page.locator('[data-kind="cluster"]')
  const nClusters = await clusters.count()
  expect(nClusters).toBeGreaterThan(0)
  let reached = await page.locator('[data-kind="event"]').count()
  expect(reached).toBeLessThan(150)  // some events are grouped
  const members = page.getByRole('region', { name: 'Cluster members' })
  for (let i = 0; i < nClusters; i++) {
    await clusters.nth(i).click()
    await expect(members).toBeVisible()
    const n = Number(/Cluster of (\d+) events/.exec((await clusters.nth(i).getAttribute('aria-label')) ?? '')?.[1])
    await expect(members.locator('li button')).toHaveCount(n)
    reached += n
  }
  expect(reached).toBe(150)  // every stored event is either a marker or a listed cluster member
  // The last member of the last opened cluster selects an event that the API returned.
  await members.locator('li button').last().click()
  const shown = await page.getByRole('complementary', { name: 'Event inspector' }).locator('code').filter({ hasText: /^ev_/ }).first().textContent()
  expect(stored.map(r => r.id)).toContain(shown)
})

test('events without a timestamp go to the untimed bucket, off the canvas, and stay selectable', async () => {
  const id = await upload('E2E untimed X-Ray', [
    { timestamp: '2026-11-12T10:00:00Z', service: 'api', level: 'ERROR', message: 'timed one' },
    { timestamp: '2026-11-12T10:05:00Z', service: 'db', level: 'WARN', message: 'timed two' },
    { service: 'cache', level: 'ERROR', message: 'no clock A' },
    { service: 'cache', level: 'INFO', message: 'no clock B' },
  ])
  const stored = await evidenceOf(id)
  const untimed = stored.filter(r => !r.ts_utc)
  expect(untimed.length).toBe(2)
  await page.goto(`/xray/${id}`)
  await expect(page.locator('dl[aria-label="Summary"]')).toContainText(/Untimed events\s*2/)
  await expect(page.locator('[data-key]')).toHaveCount(2)  // only the timed events are plotted
  await expect(page.getByRole('group', { name: /^Lane cache/ })).toHaveCount(0)
  await page.getByRole('button', { name: /Untimed evidence \(2\)/ }).click()
  await page.getByRole('button', { name: /no clock A/ }).click()
  const inspector = page.getByRole('complementary', { name: 'Event inspector' })
  await expect(inspector.getByTestId('inspector-message')).toHaveText('no clock A')
  await expect(inspector).toContainText('none; this event is untimed')
  await expect(inspector).toContainText(untimed.find(r => r.message === 'no clock A')!.id)
})
