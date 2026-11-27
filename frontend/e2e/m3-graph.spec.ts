import { expect, test, type Page } from '@playwright/test'

// Real browser, Next.js build, FastAPI + SQLite. The investigation run uses the protocol stub (model id "protocol-stub"),
// so the AI claims shown here are fixed stub replies used to exercise the graph UI, not model output.

test.describe.configure({ mode: 'serial' })
let page: Page

test.beforeAll(async ({ browser }) => { page = await browser.newPage() })
test.afterAll(async () => { await page.close() })

test('graph of a seeded case shows observed and correlated links with legend and causation banner', async () => {
  await page.goto('/graph/sample_checkout')
  const graph = page.getByRole('group', { name: 'Evidence graph' })
  await expect(graph).toBeVisible()
  await expect(page.getByRole('note').first()).toContainText('do not establish causation')
  const legend = page.getByRole('list', { name: 'Legend' })
  for (const t of ['Observed', 'Correlated', 'AI-inferred', 'Verified']) await expect(legend.getByText(t, { exact: true })).toBeVisible()
  await expect(graph.locator('[data-node="service"]')).toHaveCount(3)
  await expect(graph.locator('[data-node="evidence"]')).toHaveCount(6)
  await expect(graph.locator('[data-node="correlation"]')).toHaveCount(1)
  await expect(graph.locator('line[data-epistemic="correlated"]').first()).toBeAttached()
  await expect(page.getByText(/no observed service dependencies are drawn/)).toBeVisible()
})

test('clicking an evidence node opens the original stored record', async () => {
  await page.getByRole('button', { name: /evidence: Connection pool wait timeout/ }).click()
  const rec = page.getByLabel('Original evidence record')
  await expect(rec).toContainText('Connection pool wait timeout: all 20 connections occupied')
  await expect(rec).toContainText('case_001.jsonl:3')
})

test('clicking a correlation node shows the disclaimer, an anomaly shows its rule and cited evidence', async () => {
  await page.getByRole('button', { name: /correlation: Correlated/ }).click()
  await expect(page.getByLabel('Selected node').getByRole('note')).toContainText('does not establish causation')
  await page.getByRole('button', { name: /^anomaly: .*resource_exhaustion/ }).click()
  await expect(page.getByLabel('Selected node')).toContainText('pattern:resource_exhaustion')
  await expect(page.getByLabel('Selected node').locator('.chip').first()).toBeVisible()
})

test('after a saved investigation the graph shows AI-inferred claims, and verified after evaluation', async () => {
  await page.goto('/investigate/sample_checkout')
  await page.getByRole('button', { name: /Run investigation/ }).click()
  await expect(page).toHaveURL(/\/investigate\/sample_checkout\/run_[0-9a-f]+$/)
  const runId = page.url().split('/').pop()!
  await expect(page.locator('.report-head').getByText('Succeeded')).toBeVisible({ timeout: 20_000 })  // the new run itself, not an older list item
  await page.goto(`/graph/sample_checkout`)
  await page.getByLabel('Investigation run').selectOption({ index: 1 })  // newest run with an answer
  await expect(page.getByLabel('Investigation run')).not.toHaveValue('')
  const dx = page.getByRole('button', { name: /diagnosis: payment-api connection pool exhaustion/ })
  await expect(dx).toBeVisible()
  await dx.click()
  const panel = page.getByLabel('Selected node')
  await expect(panel).toContainText('AI claim from model protocol-stub')
  await expect(panel).toContainText('Not verified')
  await expect(page.locator('line[data-epistemic="inferred"]').first()).toBeAttached()
  await expect(page.getByRole('list', { name: 'Hypotheses' })).toContainText('unverified')
  // hide AI links
  await page.getByLabel('show AI-inferred links').uncheck()
  await expect(page.getByRole('button', { name: /diagnosis:/ })).toHaveCount(0)
  await page.getByLabel('show AI-inferred links').check()
  // evaluate, then the diagnosis is verified against the controlled label
  await page.goto(`/evaluation/sample_checkout/${runId}`)
  await page.getByRole('button', { name: 'Evaluate run' }).click()
  await expect(page.locator('.vbadge')).toHaveText('Verified against controlled label')
  await page.goto('/graph/sample_checkout')
  await page.getByRole('button', { name: /diagnosis: payment-api/ }).click()
  await expect(page.getByLabel('Selected node')).toContainText('matched this diagnosis to the controlled label')
  await expect(page.locator('line[data-epistemic="verified"]').first()).toBeAttached()
  await expect(page.getByRole('list', { name: 'Hypotheses' })).toContainText('verified against label')
  await page.getByRole('link', { name: 'Open run and trace' }).click()
  await expect(page).toHaveURL(new RegExp(`/investigate/sample_checkout/${runId}$`))
})

test('hypothesis highlight, filters and timeline', async () => {
  await page.goto('/graph/sample_checkout')
  await page.getByRole('list', { name: 'Hypotheses' }).getByRole('button', { name: 'Highlight in graph' }).first().click()
  await expect(page.getByRole('list', { name: 'Hypotheses' }).getByRole('button', { name: 'Clear highlight' })).toBeVisible()
  await page.getByLabel('Filter by service').selectOption('checkout-api')
  await expect(page.locator('[data-node="evidence"]')).toHaveCount(2)
  await page.getByLabel('Filter by service').selectOption('')
  await page.getByLabel('Minimum level').selectOption('ERROR')
  await expect(page.locator('[data-node="evidence"]')).toHaveCount(3)
  await page.getByLabel('Minimum level').selectOption('')
  const tl = page.getByRole('list', { name: 'Incident timeline' })
  await expect(tl).toContainText('investigation · inferred')
  await expect(tl).toContainText('correlation · correlated')
  await expect(page.getByText('Order in time is not evidence of causation.')).toBeVisible()
  await tl.getByRole('button', { name: /Deploy v2.1.3 completed/ }).click()
  await expect(page.getByLabel('Original evidence record')).toContainText('Deploy v2.1.3 completed')
})

test('observed service dependencies come from uploaded trace spans', async () => {
  const lines = [
    { timestamp: '2026-11-21T09:00:00Z', service: 'checkout', level: 'INFO', message: 'POST /pay', trace_id: 'tr1', span_id: 'a1' },
    { timestamp: '2026-11-21T09:00:01Z', service: 'payment', level: 'ERROR', message: 'pool wait timeout', trace_id: 'tr1', span_id: 'b1', parent_span_id: 'a1' },
  ]
  await page.goto('/incidents')
  await page.getByLabel('Incident title').fill('M3 spans fixture')
  await page.locator('#upload-file').setInputFiles({ name: 'spans.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from(lines.map(l => JSON.stringify(l)).join('\n') + '\n') })
  await page.getByRole('button', { name: 'Import evidence' }).click()
  await expect(page).toHaveURL(/\/incidents\/inc_[0-9a-f]+$/)
  const id = page.url().split('/').pop()!
  await page.goto(`/graph/${id}`)
  await expect(page.locator('line[data-edge="calls"][data-epistemic="observed"]')).toHaveCount(1)
  await page.getByRole('button', { name: 'service: checkout' }).click()
  await expect(page.getByLabel('Selected node')).toContainText('1 observed call link(s) from trace spans')
})

test('unknown incident shows an error', async () => {
  await page.goto('/graph/inc_missing')
  await expect(page.getByRole('alert').filter({ hasText: 'Incident not found' })).toBeVisible()
})
