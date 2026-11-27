import { expect, test, type Page } from '@playwright/test'

// Real browser, real Next.js build, real FastAPI + SQLite. The model provider is a protocol stub (model id "protocol-stub"),
// so these tests verify the UI workflow and persistence, NOT investigation quality.

test.describe.configure({ mode: 'serial' })

let page: Page
const backendRequests: string[] = []

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage()
  page.on('request', r => { if (/:(8000|8100)\//.test(r.url())) backendRequests.push(r.url()) })
})
test.afterAll(async () => { await page.close() })

test('home redirects to the incident explorer, lists controlled cases and filters evidence', async () => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/incidents$/)
  await expect(page.getByRole('heading', { name: /Observe the evidence/ })).toBeVisible()
  await expect(page.getByText('Local API connected')).toBeVisible()
  for (const t of ['Checkout timeout', 'Gateway 502 burst', 'Stale stock on storefront', 'Latency alert on reports-api']) await expect(page.getByRole('link', { name: new RegExp(t) })).toBeVisible()
  await page.getByRole('link', { name: /Stale stock on storefront/ }).click()
  await expect(page).toHaveURL(/\/incidents\/ctrl_misleading$/)
  await expect(page.getByText(/certificate has expired/).first()).toBeVisible()
  await page.getByLabel('Search evidence').fill('disk usage')
  await expect(page.getByText(/Disk usage on \/var\/log at 91%/)).toBeVisible()
  await expect(page.getByText(/certificate has expired/)).toHaveCount(0)
})

test('uploads a log through the UI and selects the new incident', async () => {
  await page.goto('/incidents')
  await page.getByLabel('Incident title').fill('E2E upload')
  await page.locator('#upload-file').setInputFiles({ name: 'mine.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from('{"service":"orders","level":"ERROR","message":"upstream 503 from inventory"}\n') })
  await page.getByRole('button', { name: 'Import evidence' }).click()
  await expect(page).toHaveURL(/\/incidents\/inc_[0-9a-f]+$/)
  await expect(page.getByText('upstream 503 from inventory')).toBeVisible()
  await expect(page.getByRole('link', { name: /E2E upload/ })).toContainText('USER UPLOAD')
})

test('runs an investigation, shows the saved trace and opens a clickable citation', async () => {
  await page.goto('/investigate/sample_checkout')
  const start = page.getByRole('button', { name: /Run investigation/ })
  await expect(start).toBeEnabled()
  await start.click()
  await expect(page).toHaveURL(/\/investigate\/sample_checkout\/run_[0-9a-f]+$/)
  await expect(page.getByText('Succeeded').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('heading', { name: 'payment-api connection pool exhaustion' })).toBeVisible()
  await expect(page.getByText(/protocol-stub/).first()).toBeVisible()
  await expect(page.getByText('search_evidence').first()).toBeVisible()
  await expect(page.getByText('2 row(s) returned')).toBeVisible()
  const chip = page.locator('.diagnosis .chip').first()
  await chip.click()
  await expect(page.getByRole('region', { name: /Evidence ev_/ }).getByText(/Database pool active connections|Connection pool wait timeout/)).toBeVisible()
})

test('a second start while idle is allowed and the run list keeps both runs after reload', async () => {
  await page.goto('/investigate/sample_checkout')
  await page.getByRole('button', { name: /Run investigation/ }).click()
  await expect(page.getByText('Succeeded').first()).toBeVisible({ timeout: 20_000 })
  await page.reload()
  await expect(page.locator('a.runitem')).toHaveCount(2)
})

test('evaluates a saved run, verifies against the label, and keeps append-only history', async () => {
  await page.goto('/evaluation/sample_checkout')
  await expect(page.getByText(/has not been evaluated yet/)).toBeVisible()
  await page.getByRole('button', { name: 'Evaluate run' }).click()
  await expect(page.locator('.vbadge')).toHaveText('Verified against controlled label')
  await expect(page.locator('.overall')).toContainText('100.0')
  await expect(page.getByText(/No failures detected/)).toBeVisible()
  await expect(page.getByText(/Ground truth \(revealed after the run\)/)).toBeVisible()
  await page.getByRole('button', { name: 'Re-evaluate' }).click()
  await expect(page.getByLabel('Evaluation history').getByRole('button')).toHaveCount(2)
  await page.reload()
  await expect(page.getByLabel('Evaluation history').getByRole('button')).toHaveCount(2)
  await expect(page.locator('.vbadge')).toHaveText('Verified against controlled label')
  await expect(page.getByText('Mean evaluation score').locator('..')).toContainText('100.0')
})

test('an investigation of an uploaded incident fails truthfully and evaluates as unverified', async () => {
  await page.goto('/incidents')
  await page.getByRole('link', { name: /E2E upload/ }).click()
  await expect(page).toHaveURL(/\/incidents\/inc_[0-9a-f]+$/)
  const id = page.url().split('/').pop()!
  await page.goto(`/investigate/${id}`)
  await page.getByRole('button', { name: /Run investigation/ }).click()
  // The stub cites ids from another incident, so citation validation must reject them.
  await expect(page.getByText('Failed').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(/uncited diagnosis/)).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'Invalid citations' })).toBeVisible()
  await page.getByRole('link', { name: /Evaluate this run/ }).click()
  await page.getByRole('button', { name: 'Evaluate run' }).click()
  await expect(page.getByText('Unverified', { exact: true }).first()).toBeVisible()
  await expect(page.getByText(/makes no statement about whether the diagnosis is correct/)).toBeVisible()
  await expect(page.getByText('UNSUPPORTED_DIAGNOSIS')).toBeVisible()
  await expect(page.getByText(/Ground truth/)).toHaveCount(0)
})

test('cancels a running investigation from the UI', async () => {
  await page.goto('/incidents')
  await page.getByLabel('Incident title').fill('SLOW cancel target')
  await page.locator('#upload-file').setInputFiles({ name: 'slow.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from('{"service":"a","level":"ERROR","message":"slow case line"}\n') })
  await page.getByRole('button', { name: 'Import evidence' }).click()
  await expect(page).toHaveURL(/\/incidents\/inc_[0-9a-f]+$/)
  const id = page.url().split('/').pop()!
  await page.goto(`/investigate/${id}`)
  await page.getByRole('button', { name: /Run investigation/ }).click()
  await expect(page.getByRole('button', { name: /Cancel/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Run investigation/ })).toBeDisabled()  // one active run per incident
  await page.getByRole('button', { name: /Cancel/ }).click()
  await expect(page.getByText('Cancelled').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText(/cancelled by user/)).toBeVisible()
  await expect(page.getByText(/This run produced no diagnosis/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Run investigation/ })).toBeEnabled()
})

test('unknown run and bad routes show error or not-found UI instead of crashing', async () => {
  await page.goto('/investigate/sample_checkout/run_missing')
  await expect(page.getByRole('alert').filter({ hasText: 'Investigation not found' })).toBeVisible()
  const res = await page.goto('/definitely-not-a-page')
  expect(res?.status()).toBe(404)
  await expect(page.getByText('Page not found')).toBeVisible()
})

test('the browser only ever talks to the Next.js origin', async () => {
  expect(backendRequests).toEqual([])
  const resp = await page.request.get('/docs')
  expect(resp.status()).toBe(404)
  const traversal = await page.request.get('/api/%2e%2e/docs')
  expect([400, 404]).toContain(traversal.status())
  expect((await page.request.fetch('/api/incidents', { method: 'DELETE' })).status()).toBe(405)
})
