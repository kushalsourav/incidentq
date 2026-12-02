import { expect, test } from '@playwright/test'
// Real browser and Next.js build. The slow server and the judge-mode refusals are simulated with route interception in the browser:
// the backend of this suite runs without judge mode, so these tests check what the page does, not what the backend decides
// (the backend side is covered by backend/tests/test_judge.py and test_keepalive.py).
test('a slow first answer shows "Waking the server…", then "Server ready"', async ({ page }) => {
  let pings = 0
  await page.route('**/ping', async route => {
    pings++
    if (pings === 1) await new Promise(r => setTimeout(r, 4_500))  // the host is waking up
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' })
  })
  await page.goto('/cases')
  const bar = page.getByRole('status').filter({ hasText: /Waking the server/ })
  await expect(bar).toBeVisible({ timeout: 8_000 })
  await expect(bar).toContainText('this can take up to a minute')
  await expect(page.getByRole('status').filter({ hasText: 'Server ready' })).toBeVisible({ timeout: 10_000 })
  await expect(page.getByRole('status').filter({ hasText: 'Server ready' })).toBeHidden({ timeout: 10_000 })
})
test('a quick answer shows nothing', async ({ page }) => {
  await page.goto('/cases')
  await page.waitForTimeout(3_500)
  await expect(page.getByRole('status').filter({ hasText: /Waking the server|Server ready/ })).toHaveCount(0)
})
test('the judge code is asked for once, kept for the tab, and sent with the write', async ({ page }) => {
  const seen: (string | undefined)[] = []
  await page.route('**/api/notifications/read-all', async route => {
    const code = route.request().headers()['x-judge-code']
    seen.push(code)
    if (code === 'let-me-in') await route.fulfill({ status: 200, contentType: 'application/json', body: '{"marked":0}' })
    else await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ detail: 'This needs the judge code.', judge: 'missing' }) })
  })
  await page.route('**/api/judge/check', async route => {
    const ok = route.request().headers()['x-judge-code'] === 'let-me-in'
    await route.fulfill({ status: ok ? 200 : 401, contentType: 'application/json', body: ok ? '{"ok":true}' : '{"detail":"That judge code is not right.","judge":"wrong"}' })
  })
  await page.goto('/notifications')
  await page.getByRole('button', { name: 'Mark all read' }).click()
  const dialog = page.getByRole('dialog', { name: 'Enter the judge code' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Live runs use free model quotas shared by all judges. Runs you start may disappear when the server restarts.')
  await dialog.getByLabel('Judge code').fill('wrong-code')
  await dialog.getByRole('button', { name: 'Continue' }).click()
  await expect(dialog.getByText('That code is not right.')).toBeVisible()
  await dialog.getByLabel('Judge code').fill('let-me-in')
  await dialog.getByRole('button', { name: 'Continue' }).click()
  await expect(dialog).toBeHidden()
  expect(seen).toEqual([undefined, 'let-me-in'])  // the refused write, then the same write with the code
  expect(await page.evaluate(() => sessionStorage.getItem('incidentiq-judge-code'))).toBe('let-me-in')
  await page.getByRole('button', { name: 'Mark all read' }).click()  // asked only once: the next write carries the code at once
  await expect(dialog).toBeHidden()
  await expect.poll(() => seen.length).toBe(3)
  expect(seen[2]).toBe('let-me-in')
  expect(await page.evaluate(() => localStorage.getItem('incidentiq-judge-code'))).toBeNull()
})
// ---- picking the model for a run ----
// The backend of this suite has no Gemini key. Only the model list is replaced (so the picker appears); the refusal comes from the real backend.
const MODELS = { default: 'auto', choices: [
  { id: 'auto', label: 'Automatic', available: true, detail: 'OpenRouter first. Gemini takes over when OpenRouter is rate limited.' },
  { id: 'openrouter', label: 'OpenRouter', available: true, provider: 'openrouter', model: 'protocol-stub', remaining: 500, configured: true },
  { id: 'gemini', label: 'Gemini', available: true, provider: 'google_ai_studio', model: 'gemini-3.5-flash-lite', remaining: 240, keys: 2, configured: true }] }
test('the model picker is hidden until Gemini keys are added', async ({ page }) => {
  await page.goto('/investigate/sample_checkout')
  await expect(page.getByRole('button', { name: 'Run investigation' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Model for the next run' })).toHaveCount(0)
})
test('Gemini can be picked for a run; the server refuses in plain words when it has no key, and Automatic sends no model', async ({ page }) => {
  await page.route('**/api/models', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(MODELS) }))
  const bodies: (string | null)[] = []
  page.on('request', r => { if (r.method() === 'POST' && r.url().includes('/investigations')) bodies.push(r.postData()) })
  await page.goto('/investigate/sample_checkout')
  const picker = page.getByRole('button', { name: 'Model for the next run' })
  await expect(picker).toContainText('Automatic: OpenRouter, then Gemini')
  await picker.click()
  await expect(page.getByRole('option')).toHaveCount(3)
  await page.getByRole('option', { name: /gemini-3.5-flash-lite/ }).click()
  await expect(page.getByText('Gemini is not the model the benchmarks measured.')).toBeVisible()
  await page.getByRole('button', { name: 'Run investigation' }).click()
  await expect(page.locator('main [role=alert]')).toHaveText('No Gemini key has been added on this machine.')
  expect(JSON.parse(bodies[0]!)).toEqual({ model: 'gemini' })
  await picker.click()
  await page.getByRole('option', { name: /Automatic/ }).click()
  await expect(page.getByText('Gemini is not the model the benchmarks measured.')).toHaveCount(0)
  expect(await page.evaluate(() => sessionStorage.getItem('incidentiq-model-choice'))).toBe('auto')
})
