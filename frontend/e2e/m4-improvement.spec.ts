import { expect, test, type Page } from '@playwright/test'

// Real browser, Next.js build, FastAPI + SQLite. Investigations and benchmarks use the protocol stub (model id
// "protocol-stub"), which ignores prompts; comparisons therefore show "unchanged" and only verify the mechanics.

test.describe.configure({ mode: 'serial' })
let page: Page

test.beforeAll(async ({ browser }) => { page = await browser.newPage() })
test.afterAll(async () => { await page.close() })

test('a failing evaluation becomes an improvement proposal with a Kiro task', async () => {
  await page.goto('/investigate/ctrl_healthy')
  await page.getByRole('button', { name: /Run investigation/ }).click()
  await expect(page).toHaveURL(/\/investigate\/ctrl_healthy\/run_[0-9a-f]+$/)
  const runId = page.url().split('/').pop()!
  await expect(page.locator('.report-head').getByText('Failed')).toBeVisible({ timeout: 20_000 })
  await page.goto(`/evaluation/ctrl_healthy/${runId}`)
  await page.getByRole('button', { name: 'Evaluate run' }).click()
  await expect(page.getByText('INSUFFICIENT_EVIDENCE').first()).toBeVisible()
  await page.getByRole('button', { name: 'Create improvement proposal' }).click()
  await page.getByRole('link', { name: /Open the Improvement Loop/ }).click()
  await expect(page).toHaveURL(/\/improvements$/)
  await page.getByLabel('Proposals').getByRole('button', { name: /Address .*INSUFFICIENT_EVIDENCE/ }).first().click()
  const detail = page.getByLabel('Proposal detail')
  await expect(detail).toContainText('Hypothesis. Not verified.')
  await expect(detail).toContainText('templated suggestion')
  await detail.getByText('Kiro task (Markdown)').click()
  await expect(detail.getByLabel('Kiro task')).toContainText('## Acceptance criteria')
  await expect(detail.getByLabel('Kiro task')).not.toContainText('ground_truth')
})

test('benchmarks run for two versions and the comparison is labeled mechanics-only', async () => {
  await page.goto('/improvements')
  await expect(page.getByRole('row', { name: 'Version v1' })).toContainText('active')
  await expect(page.getByRole('row', { name: 'Version v2' })).toContainText('loadable')
  const list = page.getByLabel('Benchmarks')
  for (const [i, v] of ['v1', 'v2'].entries()) {
    await page.getByRole('row', { name: `Version ${v}` }).getByRole('button', { name: 'Run benchmark' }).click()
    await expect(page.getByRole('status').filter({ hasText: `Benchmark for ${v} started` })).toBeVisible()
    await expect(page.getByRole('row', { name: 'Version v2' }).getByRole('button', { name: 'Run benchmark' })).toBeDisabled()  // one at a time
    await expect(list.getByText('completed')).toHaveCount(i + 1, { timeout: 40_000 })
  }
  await expect(list).toContainText('protocol stub: mechanics only')
  const options = await page.getByLabel('Baseline benchmark').locator('option').allTextContents()
  const v1 = options.findIndex(o => o.startsWith('v1')), v2 = options.findIndex(o => o.startsWith('v2'))
  await page.getByLabel('Baseline benchmark').selectOption({ index: v1 })
  await page.getByLabel('Candidate benchmark').selectOption({ index: v2 })
  const cmp = page.getByLabel('Benchmark comparison')
  await expect(cmp).toContainText('4 unchanged')
  await expect(cmp.getByRole('note')).toContainText('mechanics only')
})

test('the guard refuses stub benchmarks as evidence; only a recorded force promotes; rollback restores v1', async () => {
  await page.getByRole('row', { name: 'Version v2' }).getByRole('button', { name: 'Activate…' }).click()
  const blocked = page.getByRole('alert', { name: 'Promotion blocked' })
  await expect(blocked).toContainText('protocol stub, which ignores prompts')
  await expect(blocked.getByRole('button', { name: /Force/ })).toBeDisabled()
  // apply the proposal to v2 first, so rollback can mark it rolled back
  await page.getByLabel('Proposals').getByRole('button', { name: /Address/ }).first().click()
  await page.getByLabel('Applied version').selectOption('v2')
  await page.getByRole('button', { name: 'Mark applied' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Proposal marked applied' })).toBeVisible()
  await page.getByRole('row', { name: 'Version v2' }).getByRole('button', { name: 'Activate…' }).click()
  await page.getByLabel('Promotion reason').fill('E2E: forced to exercise rollback; stub evidence only')
  await page.getByRole('alert', { name: 'Promotion blocked' }).getByRole('button', { name: /Force/ }).click()
  await expect(page.getByRole('status').filter({ hasText: 'v2 is now active (forced past the guard).' })).toBeVisible()
  await expect(page.getByRole('row', { name: 'Version v2' })).toContainText('active')
  await page.getByRole('button', { name: 'Roll back' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Rolled back' })).toBeVisible()
  await expect(page.getByRole('row', { name: 'Version v1' })).toContainText('active')
  await page.getByText(/Version history/).click()
  const hist = page.getByLabel('Version history')
  await expect(hist).toContainText('rolled_back v1')
  await expect(hist).toContainText('forced v2: E2E: forced to exercise rollback')
  await expect(hist).toContainText('promotion_blocked v2')
  await expect(page.getByLabel('Proposals')).toContainText('rolled_back')
})

test('new investigations use the active version (v1 after rollback)', async () => {
  await page.goto('/investigate/sample_checkout')
  await page.getByRole('button', { name: /Run investigation/ }).click()
  await expect(page.locator('.report-head').getByText('Succeeded')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.report-head')).toContainText('agent config v1')
})
