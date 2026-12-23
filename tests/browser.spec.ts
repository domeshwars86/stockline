import { test, expect, type Page } from '@playwright/test'
const password = process.env.TEST_PASSWORD!
const errors: string[] = []
function monitor(page: Page) {
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !/401|net::ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push(m.text())
  })
  page.on('response', (r) => {
    if (r.status() >= 400 && r.status() !== 401) errors.push(r.status() + ' ' + r.url())
  })
  page.on('requestfailed', (r) => {
    if (!/ABORTED|INTERNET_DISCONNECTED|ERR_FAILED/.test(r.failure()?.errorText || '')) errors.push(r.url())
  })
}
async function login(page: Page, path = '/') {
  await page.goto(path)
  await page.getByLabel('User ID').fill('tester')
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByLabel('Password', { exact: true }).press('Enter')
  await expect(page.getByText('Live', { exact: true })).toBeVisible()
}
async function snap(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  await page.screenshot({ path: 'evidence/' + name + '.png', animations: 'disabled' })
}
test('sign in, real-time inventory, sale inspection, navigation, recovery and logout', async ({
  page,
  browser,
}) => {
  const other = await browser.newPage({ baseURL: 'http://127.0.0.1:37123' })
  monitor(page)
  monitor(other)
  await test.step('denied access, sign-in states and empty stock', async () => {
    expect((await page.request.get('/api/ledger')).status()).toBe(401)
    await page.goto('/')
    await expect(page.getByLabel('User ID')).toBeVisible()
    await snap(page, 'login')
    await page.getByLabel('User ID').fill('tester')
    await page.getByLabel('Password', { exact: true }).fill('wrong')
    await page.getByText('Show', { exact: true }).click()
    await expect(page.locator('#password')).toHaveAttribute('type', 'text')
    await page.getByText('Hide', { exact: true }).click()
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect(page.getByRole('alert')).toContainText('Incorrect')
    await Promise.all([login(page), login(other, '/?transport=poll')])
    await expect(page.getByText('No stock yet')).toBeVisible()
    await snap(page, 'empty')
  })
  await test.step('one authenticated run updates two independent contexts', async () => {
    await page.getByRole('button', { name: 'Run 9 events' }).click()
    await expect(page.getByText(/[1-8] of 9 posted/)).toBeVisible()
    await expect(other.getByText('9 of 9 posted')).toBeVisible({ timeout: 30000 })
    await expect(page.getByText('9 of 9 posted')).toBeVisible()
    for (const p of [page, other]) {
      await expect(p.locator('.summary')).toContainText('₹11,939.00')
      await expect(p.locator('aside')).toContainText('₹3,075.00')
      await expect(p.locator('aside')).toContainText('₹2,400.00')
      await expect(p.locator('aside')).toContainText('₹675.00')
      await expect(p.locator('aside')).toContainText('80% of units')
    }
    await page.reload()
    await expect(page.locator('aside')).toContainText('All 25 units traced')
    for (const [width, height] of [
      [1440, 900],
      [1366, 768],
      [768, 1024],
      [390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await snap(page, 'overview-' + width)
    }
  })
  await test.step('mobile navigation, keyboard sheet, search and pagination', async () => {
    await page.getByRole('button', { name: 'Menu' }).click()
    await page.getByRole('button', { name: 'Ledger', exact: true }).click()
    await expect(page.locator('tbody tr')).toHaveCount(5)
    await snap(page, 'ledger-390')
    const button = page.getByRole('button', { name: /Inspect sale .* of 25/ })
    await button.focus()
    await button.press('Enter')
    await expect(page.getByRole('dialog')).toContainText('20% of units')
    await snap(page, 'sheet-390')
    await page.keyboard.press('Escape')
    await expect(button).toBeFocused()
    await button.click()
    await page.getByRole('button', { name: 'Close sale breakdown' }).click()
    await page.getByText('Older', { exact: true }).click()
    await expect(page.locator('tbody tr')).toHaveCount(4)
    await page.getByText('Newer', { exact: true }).click()
    await page.getByRole('button', { name: 'Purchases', exact: true }).click()
    await expect(page.locator('.purchase')).toHaveCount(5)
    await page.getByRole('button', { name: 'Rejected', exact: true }).click()
    await expect(page.getByText('No matching transactions.')).toBeVisible()
    await page.getByRole('button', { name: 'All', exact: true }).click()
    await expect(page.locator('tbody tr')).toHaveCount(5)
    await page.getByRole('button', { name: 'Sales', exact: true }).click()
    await expect(page.locator('tbody tr')).toHaveCount(3)
    await page.getByLabel('Search ledger').fill('PRD002')
    await expect(page.locator('tbody tr')).toHaveCount(1)
    await page.getByLabel('Search ledger').fill('none')
    await expect(page.getByText('No matching transactions.')).toBeVisible()
    await page.getByLabel('Search ledger').fill('')
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByRole('button', { name: /Inspect sale .* of 60/ }).click()
    await expect(page.locator('aside')).toContainText('₹6,200.00')
    await snap(page, 'ledger-1440')
  })
  await test.step('product filters, scoped repeat, pinned selection, reconnect', async () => {
    await page.getByRole('button', { name: 'Overview' }).click()
    await page.getByLabel('Filter by PRD002').click()
    await expect(page.locator('.transactions tbody tr')).toHaveCount(2)

    await page.locator('.chip').click()
    await page.getByRole('button', { name: 'View ledger' }).click()
    await page.getByText('Older', { exact: true }).click()
    await expect(page.locator('tbody tr')).toHaveCount(4)
    await other.getByRole('button', { name: 'Run 9 events' }).click()
    await expect(other.getByText('Demo run 02')).toBeVisible()
    await expect(other.getByText('9 of 9 posted')).toBeVisible({ timeout: 30000 })
    await expect(other.locator('.summary')).toContainText('₹11,939.00')
    await expect(page.getByText('New records · Show latest')).toBeVisible()
    await expect(page.locator('tbody tr')).toHaveCount(4)
    await page.getByText('New records · Show latest').click()
    await page.getByRole('button', { name: 'Overview' }).click()
    await expect(page.locator('.summary')).toContainText('₹23,878.00')
    await expect(page.locator('aside')).toContainText('₹6,200.00')
    await page.getByLabel('Totals and ledger scope').selectOption({ index: 1 })
    await expect(page.locator('.summary')).toContainText('₹11,939.00')
    await page.setViewportSize({ width: 390, height: 844 })
    await snap(page, 'repeat-390')
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.context().setOffline(true)
    await expect(page.getByText('Offline', { exact: true })).toBeVisible()
    await page.context().setOffline(false)
    await expect(page.getByText('Live', { exact: true })).toBeVisible()
  })
  await test.step('session invalidation and diagnostics', async () => {
    await page.getByRole('button', { name: 'Sign out' }).click()
    await expect(page.getByLabel('User ID')).toBeVisible()
    expect((await page.request.get('/api/overview')).status()).toBe(401)
    await other.context().clearCookies()
    await other.getByRole('button', { name: 'Ledger', exact: true }).click()
    await expect(other.getByText('Session expired. Please sign in again.')).toBeVisible()
    await other.close()
    expect(errors).toEqual([])
  })
})
