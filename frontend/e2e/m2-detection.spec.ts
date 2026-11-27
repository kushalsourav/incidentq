import { expect, test, type Page } from '@playwright/test'

// Real browser, Next.js build, FastAPI + SQLite. No model is involved in detection. The uploaded file is a
// controlled test fixture created here, not production telemetry.

test.describe.configure({ mode: 'serial' })
let page: Page

const lines = [
  { timestamp: '2026-11-20T10:00:00Z', service: 'payment-api', level: 'INFO', message: 'Deploy v4.2.0 completed' },
  { timestamp: '2026-11-20T10:01:00Z', service: 'db', metric: 'connections_used_pct', value: 55, unit: '%' },
  { timestamp: '2026-11-20T10:02:00Z', service: 'db', metric: 'connections_used_pct', value: 96, unit: '%' },
  { timestamp: '2026-11-20T10:02:10Z', service: 'payment-api', level: 'ERROR', message: 'Connection pool exhausted: 20/20 in use', trace_id: 'tr-77' },
  { timestamp: '2026-11-20T10:02:40Z', service: 'payment-api', level: 'ERROR', message: 'Connection pool exhausted: 20/20 in use' },
  { timestamp: '2026-11-20T10:03:05Z', service: 'checkout-api', level: 'ERROR', message: 'Payment request timed out after 5000ms', trace_id: 'tr-77' },
  { timestamp: '2026-11-20T10:03:30Z', service: 'checkout-api', level: 'ERROR', message: 'Payment request timed out after 5000ms' },
]
const body = Buffer.from(lines.map(l => JSON.stringify(l)).join('\n') + '\n')

async function uploadFixture(title: string, buffer = body) {
  await page.goto('/incidents')
  await page.getByLabel('Incident title').fill(title)
  await page.locator('#upload-file').setInputFiles({ name: 'fixture.jsonl', mimeType: 'application/x-ndjson', buffer })
  await page.getByRole('button', { name: 'Import evidence' }).click()
  await expect(page).toHaveURL(/\/incidents\/inc_[0-9a-f]+$/)
  return page.url().split('/').pop()!
}

let primary = ''

test.beforeAll(async ({ browser }) => { page = await browser.newPage() })
test.afterAll(async () => { await page.close() })

test('upload with logs and metrics is detected automatically and shown with correlation', async () => {
  primary = await uploadFixture('M2 checkout outage fixture')
  await expect(page.getByRole('link', { name: /M2 checkout outage fixture/ })).toContainText('detected')
  await page.getByRole('link', { name: 'Detection', exact: true }).click()
  await expect(page).toHaveURL(new RegExp(`/detection/${primary}$`))
  await expect(page.getByRole('heading', { name: /Incident: M2 checkout outage fixture/ })).toBeVisible()
  const detection = page.getByLabel('Detection result')
  await expect(detection.getByText(/not confirmed incidents and not diagnoses/)).toBeVisible()
  await expect(detection.getByText(/connections_used_pct reached 96%/)).toBeVisible()
  await expect(detection.getByText(/change event\(s\) matching the 'deployment' pattern/)).toBeVisible()
  const group = page.getByRole('region', { name: 'Correlation group' }).first()
  await expect(group).toContainText('payment-api')
  await expect(group).toContainText('checkout-api')
  await expect(group.getByRole('note')).toContainText('does not establish causation')
  await expect(group).toContainText('earliest observed signal')
  await expect(group).toContainText('change before the first signal')
  await expect(page.locator('main')).not.toContainText(/root cause|caused by/i)
})

test('anomaly evidence chips resolve to the stored rows', async () => {
  const item = page.getByLabel('Detection result').getByTestId('anomaly').filter({ hasText: /connections_used_pct reached 96%/ })
  await item.locator('summary').click()
  const chip = item.locator('.chip').first()
  await chip.click()
  await expect(page.getByRole('region', { name: /Evidence ev_/ }).first()).toContainText('connections_used_pct=96%')
})

test('time-series chart is drawn from the API and anomaly windows are clickable', async () => {
  const chart = page.getByRole('img', { name: /Evidence over time/ })
  await expect(chart).toBeVisible()
  await expect(chart.locator('circle')).toHaveCount(2)  // two metric points
  await expect(page.getByLabel('Metric series')).toHaveValue('db/connections_used_pct')
  const windows = page.getByTestId('anomaly-window')
  expect(await windows.count()).toBeGreaterThan(2)
  await windows.first().click()
  await expect(page.getByRole('region', { name: 'Selected anomaly' })).toBeVisible()
  await page.getByLabel('Bucket size').selectOption('300')
  await expect(chart).toBeVisible()
})

test('re-running detection adds a run and keeps the earlier one', async () => {
  await page.getByRole('button', { name: 'Run detection' }).click()
  await expect(page.getByLabel('Detection runs').getByRole('button')).toHaveCount(2)
})

test('lifecycle: valid transitions only, diagnosed is manual, resolve and reopen, all recorded in history', async () => {
  const history = page.getByLabel('Incident history')
  await expect(page.getByRole('button', { name: 'Mark investigating' })).toBeVisible()
  await expect(page.getByRole('button', { name: /Mark resolved/ })).toHaveCount(0)
  await page.getByLabel('Reason for status change').fill('on-call engaged')
  await page.getByRole('button', { name: 'Mark investigating' }).click()
  await expect(history).toContainText('Status detected → investigating: on-call engaged')
  for (const s of ['diagnosed', 'reviewed', 'resolved']) {
    await page.getByRole('button', { name: `Mark ${s}` }).click()
    await expect(history).toContainText(`→ ${s}`)
  }
  await page.getByRole('button', { name: 'Reopen as investigating' }).click()
  await expect(history).toContainText('Reopened (resolved → investigating)')
  await page.getByLabel('Severity').selectOption('critical')
  await expect(history).toContainText('Severity high → critical')
  await page.getByLabel('Affected services').fill('payment-api, checkout-api, db')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(history).toContainText('Affected services: payment-api, checkout-api, db')
  await page.getByLabel('Note').fill('Pool size 20 is below peak demand; verify with load test')
  await page.getByRole('button', { name: 'Add note' }).click()
  await expect(history).toContainText('Note: Pool size 20 is below peak demand')
  await page.reload()
  await expect(page.getByLabel('Incident history')).toContainText('Note: Pool size 20 is below peak demand')
  await expect(page.getByLabel('Severity')).toHaveValue('critical')
})

test('merging a duplicate keeps its evidence, freezes it and includes it in the target analysis', async () => {
  const dup = await uploadFixture('M2 duplicate alert', Buffer.from(JSON.stringify({ timestamp: '2026-11-20T10:03:40Z', service: 'gateway', level: 'ERROR', message: 'Upstream checkout-api returned 503' }) + '\n'))
  await page.goto(`/detection/${primary}`)
  await page.getByLabel('Duplicate incident to merge').selectOption(dup)
  await page.getByRole('button', { name: 'Merge into this' }).click()
  await expect(page.getByLabel('Incident history')).toContainText(`Merged duplicate ${dup}`)
  await page.getByRole('button', { name: 'Run detection' }).click()
  await expect(page.getByLabel('Detection result')).toContainText('includes 1 merged incident(s)')
  await expect(page.getByLabel('Detection result')).toContainText('gateway')
  await page.goto(`/detection/${dup}`)
  await expect(page.getByText(/It is read-only/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Run detection' })).toBeDisabled()
  await expect(page.getByRole('link', { name: 'Investigate' })).toHaveCount(0)
  await page.goto(`/incidents/${dup}`)
  await expect(page.getByText('Upstream checkout-api returned 503')).toBeVisible()  // evidence not moved or deleted
})

test('unknown incident shows an error state', async () => {
  await page.goto('/detection/inc_does_not_exist')
  await expect(page.getByRole('alert').filter({ hasText: 'Incident not found' })).toBeVisible()
})
