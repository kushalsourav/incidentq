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
  await page.getByRole('link', { name: 'X-Ray' }).first().click()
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
  const lens = page.getByRole('region', { name: 'Investigation Lens' })
  await expect(lens.getByText('payment-api connection pool exhaustion')).toBeVisible()
  await expect(lens).toContainText('Saved run, not live')
  await expect(lens).toContainText(runId)
  await expect(lens).toContainText('protocol-stub')
  await expect(page.locator('[data-cited-ring="valid"]').first()).toBeVisible()
  await expect(page.getByRole('list', { name: 'Marker legend' })).toContainText('Cited by the saved run')
  await lens.getByRole('button', { name: /^Select evidence ev_.* on the canvas$/ }).first().click()
  await expect(page.getByTestId('inspector-message')).not.toBeEmpty()
  await expect(page.locator('[data-key][aria-pressed="true"]')).toHaveCount(1)
  const trust = page.getByRole('region', { name: 'Trust Lens' })
  await expect(trust).toContainText('No evaluation yet')
  await expect(trust).toContainText('self-reported by the model, not independently verified')
  await expect(trust.getByRole('button')).toHaveCount(0)
  expect(nonGet).toEqual([])
})
