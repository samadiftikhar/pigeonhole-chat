import { expect, test, type Browser, type Page } from '@playwright/test'

async function join(browser: Browser, name: string) {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto('/')
  await page.getByLabel('Your name').fill(name)
  await page.getByRole('button', { name: 'Join' }).click()
  await expect(page.getByText('Connected', { exact: true })).toBeVisible()
  return page
}

async function openNewRoom(page: Page, name: string) {
  await page.getByLabel('New room').fill(name)
  await page.getByRole('button', { name: 'Create' }).click()
  await page.getByRole('button', { name }).click()
}

async function write(page: Page, text: string) {
  await page.getByRole('textbox', { name: /^Message/ }).fill(text)
  await page.keyboard.press('Enter')
}

const log = (page: Page) => page.getByRole('log')
const tray = (page: Page) => page.getByRole('region', { name: 'Waiting to send' })

test('two people chat, and the writer sees that it was read', async ({ browser }) => {
  const [ana, ben] = [await join(browser, 'Ana'), await join(browser, 'Ben')]
  await openNewRoom(ana, 'Lunch')
  await ben.getByRole('button', { name: 'Lunch' }).click()
  await expect(ben.getByText('Online now: Ana')).toBeVisible()

  await write(ana, 'Noodles?')
  await expect(log(ben).getByText('Noodles?')).toBeVisible()
  await expect(log(ana).getByText('Seen by Ben')).toBeVisible()
})

test('messages written offline wait in the tray, then arrive in order', async ({ browser }) => {
  const [ana, ben] = [await join(browser, 'Ana'), await join(browser, 'Ben')]
  await openNewRoom(ana, 'Train')
  await ben.getByRole('button', { name: 'Train' }).click()

  await ana.getByRole('button', { name: 'Go offline' }).click()
  await write(ana, 'In a tunnel')
  await write(ana, 'Still in the tunnel')
  await expect(tray(ana)).toContainText('2 messages saved here')
  await expect(log(ben).getByText('In a tunnel')).toHaveCount(0)

  await ana.getByRole('button', { name: 'Go online' }).click()
  await expect(tray(ana)).toHaveCount(0)
  await expect(log(ben).getByRole('listitem')).toContainText(['In a tunnel', 'Still in the tunnel'])
})

test('the page reopens without a network, with history and unsent messages', async ({ browser }) => {
  const ana = await join(browser, 'Ana')
  await write(ana, 'Saved before the network went')
  await expect(log(ana).getByText('Saved before the network went')).toBeVisible()
  await ana.evaluate(async () => {
    await navigator.serviceWorker.ready
    // Current browsers never load noModule scripts, so those are not cached.
    const scripts = [...document.scripts].filter(({ src, noModule }) => src && !noModule).map(({ src }) => src)
    while (!(await Promise.all(scripts.map((src) => caches.match(src)))).every(Boolean)) {
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
  })

  await ana.context().setOffline(true)
  await ana.reload()
  await expect(log(ana).getByText('Saved before the network went')).toBeVisible()
  await write(ana, 'Written with no network')
  // The tray reads from IndexedDB, so once it shows the message, the message is saved.
  await expect(tray(ana)).toContainText('Written with no network')
  await ana.reload()
  await expect(tray(ana)).toContainText('Written with no network')

  await ana.context().setOffline(false)
  await expect(tray(ana)).toHaveCount(0, { timeout: 20_000 })
  await expect(log(ana).getByText('Written with no network')).toBeVisible()
})
