import { expect, test, type Page } from '@playwright/test'

// Real browser, Next.js build, FastAPI + SQLite.
// - PetShop: the committed, unmodified upstream subset (3 issues, CC-BY-4.0), copied to a temp dir.
// - OpenSearch: a FAKE server implementing only the documented _search shape, with invented documents.
// - Investigations use the protocol stub (model id "protocol-stub"); they verify UI mechanics, not reasoning.

test.describe.configure({ mode: 'serial' })
let page: Page

test.beforeAll(async ({ browser }) => { page = await browser.newPage() })
test.afterAll(async () => { await page.close() })

test('public datasets show provenance; PetShop imports, Loghub explains it is not fetched', async () => {
  await page.goto('/sources')
  const petshop = page.getByLabel('Dataset petshop')
  await expect(petshop).toContainText('CC-BY-4.0')
  await expect(petshop).toContainText('Hardt')
  await expect(petshop).toContainText('3 case(s) available')
  const loghub = page.getByLabel('Dataset loghub')
  await expect(loghub).toContainText('Not fetched on this machine')
  await expect(loghub.getByRole('button', { name: 'Import' })).toBeDisabled()
  await petshop.getByRole('button', { name: 'Import' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'petshop: 3 incident(s) created' })).toBeVisible()
})

test('imported PetShop incidents carry a public-dataset badge and provenance, and no ground truth', async () => {
  await page.goto('/incidents/petshop_high_traffic_test_issue_0')
  await expect(page.getByRole('link', { name: /PetShop high_traffic\/test issue_0/ })).toContainText('PUBLIC DATASET · PETSHOP')
  const prov = page.getByLabel('Provenance')
  await expect(prov).toContainText('Authentic source data')
  await expect(prov).toContainText('dataset/high_traffic/test/issue_0')
  await expect(prov).toContainText('CC-BY-4.0')
  await expect(page.locator('main')).not.toContainText('sleep(500')  // fault-injection command is evaluator-only
  await expect(page.getByText('Observed symptom (dataset target): PetSite latency Average anomalous')).toBeVisible()
})

test('evaluating a PetShop run names the dataset label as the verification source', async () => {
  await page.goto('/investigate/petshop_high_traffic_test_issue_0')
  await page.getByRole('button', { name: /Run investigation/ }).click()
  await expect(page).toHaveURL(/run_[0-9a-f]+$/)
  const runId = page.url().split('/').pop()!
  await expect(page.locator('.report-head').getByText(/Failed|Succeeded/)).toBeVisible({ timeout: 20_000 })
  await page.goto(`/evaluation/petshop_high_traffic_test_issue_0/${runId}`)
  await page.getByRole('button', { name: 'Evaluate run' }).click()
  await expect(page.locator('.vbadge')).toHaveText('Verified against petshop label')
})

test('an OpenSearch source is never shown healthy before its first sync, then syncs, detects and notifies', async () => {
  await page.goto('/sources')
  await page.getByLabel('Source kind').selectOption('opensearch')
  await page.getByLabel('Source name').fill('checkout logs (fake OpenSearch)')
  await page.getByLabel('OpenSearch URL').fill('http://127.0.0.1:4020')
  await page.getByLabel('Index').fill('logs-e2e')
  await page.getByLabel('Tiebreaker field').fill('event.id')
  await page.getByLabel('Service field').fill('service.name')
  await page.getByLabel('Level field').fill('log.level')
  await page.getByRole('button', { name: 'Add source' }).click()
  const src = page.getByLabel('Source checkout logs (fake OpenSearch)')
  await expect(src).toContainText('never synced (status unknown)')
  const bell = page.getByRole('link', { name: /^Notifications/ })
  const before = Number((await bell.textContent())?.trim() || '0')
  await src.getByRole('button', { name: 'Sync now' }).click()
  await expect(page.getByRole('status').filter({ hasText: /Sync ok: fetched 6, stored 6, [1-9]\d* new anomal/ })).toBeVisible()
  await expect(src).toContainText('fresh')
  await expect.poll(async () => Number((await bell.textContent())?.trim() || '0')).toBeGreaterThan(before)
  await src.getByText('Sync history').click()
  await expect(src.getByLabel('Sync history')).toContainText('ok · fetched 6, stored 6, duplicates 0')
})

test('a second sync resumes from the cursor and deduplicates the boundary event; the monitoring incident is a live incident with detection', async () => {
  const src = page.getByLabel('Source checkout logs (fake OpenSearch)')
  await src.getByRole('button', { name: 'Sync now' }).click()
  await expect(page.getByRole('status').filter({ hasText: /Sync ok: fetched 1, stored 0, 0 new anomalies/ })).toBeVisible()
  await src.getByRole('link', { name: 'Open monitoring incident' }).click()
  await expect(page).toHaveURL(/\/detection\/live_src_[0-9a-f]+_1$/)
  await expect(page.getByRole('heading', { name: /Incident: Live: checkout logs/ })).toBeVisible()
  await expect(page.getByText(/live · opensearch/)).toBeVisible()
  await expect(page.getByLabel('Detection result')).toContainText(/pattern|error_burst/)
})

test('notifications list the anomaly with a link to the incident and can be marked read', async () => {
  await page.goto('/notifications')
  const list = page.getByLabel('Notifications', { exact: true })
  await expect(list).toContainText(/new anomal(y|ies) in checkout logs/)
  await list.getByRole('button', { name: 'Mark read' }).first().click()
  await page.getByRole('button', { name: 'Mark all read' }).click()
  await expect(page.getByRole('link', { name: 'Notifications, 0 unread' })).toBeVisible()
})

test('a source pointing at a host outside the allowlist is refused', async () => {
  await page.goto('/sources')
  await page.getByLabel('Source kind').selectOption('opensearch')
  await page.getByLabel('Source name').fill('evil')
  await page.getByLabel('OpenSearch URL').fill('https://evil.example.com')
  await page.getByLabel('Index').fill('logs')
  await page.getByRole('button', { name: 'Add source' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'not in INCIDENTIQ_OPENSEARCH_ALLOWED_HOSTS' })).toBeVisible()
  await expect(page.getByLabel('Source evil')).toHaveCount(0)
})

test('an OTLP/JSON trace upload shows an observed dependency in the graph', async () => {
  const otlp = { resourceSpans: [
    { resource: { attributes: [{ key: 'service.name', value: { stringValue: 'frontend' } }] }, scopeSpans: [{ spans: [{ traceId: '5b8efff798038103d269b633813fc60c', spanId: 'eee19b7ec3c1b174', name: 'GET /', kind: 2, startTimeUnixNano: '1700000000000000000', endTimeUnixNano: '1700000000300000000', status: {} }] }] },
    { resource: { attributes: [{ key: 'service.name', value: { stringValue: 'cart' } }] }, scopeSpans: [{ spans: [{ traceId: '5b8efff798038103d269b633813fc60c', spanId: 'eee19b7ec3c1b175', parentSpanId: 'eee19b7ec3c1b174', name: 'cart.get', kind: 3, startTimeUnixNano: '1700000000010000000', endTimeUnixNano: '1700000000290000000', status: { code: 2, message: 'redis timeout' } }] }] },
  ] }
  await page.goto('/incidents')
  await page.getByLabel('Incident title').fill('M5 OTLP fixture')
  await page.locator('#upload-file').setInputFiles({ name: 'traces.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(otlp)) })
  await page.getByRole('button', { name: 'Import evidence' }).click()
  await expect(page).toHaveURL(/\/incidents\/inc_[0-9a-f]+$/)
  await expect(page.getByText(/span cart.get \(client\) 280\.0 ms status=error: redis timeout/)).toBeVisible()
  const id = page.url().split('/').pop()!
  await page.goto(`/graph/${id}`)
  await expect(page.locator('line[data-edge="calls"][data-epistemic="observed"]')).toHaveCount(1)
})
