import { mkdir } from 'node:fs/promises'
import { chromium, type Page } from 'playwright-core'
import { browserExecutable } from './browser'

const base = process.env.RACE_URL ?? 'http://localhost:3002/'
const out = '.review/race'
await mkdir(out, { recursive: true })

const browser = await chromium.launch({
  executablePath: browserExecutable(),
  headless: process.env.HEADED !== '1',
  args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
})

async function open(name: string) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 760 } })
  const page = await context.newPage()
  page.on('pageerror', (error) => console.log(`[${name}] page error:`, error.message))
  page.on('console', (message) => {
    if (message.type() === 'error') console.log(`[${name}] console:`, message.text())
  })
  await page.goto(new URL('race', base).href)
  await page.getByPlaceholder('Driver').waitFor({ timeout: 400000 })
  await page.getByPlaceholder('Driver').fill(name)
  return page
}

const saved = (page: Page) => page.evaluate(() => localStorage.getItem('slow-voyage-settings'))

async function freeDriveUntouched(page: Page, before: string | null) {
  const free = await page.context().newPage()
  await free.goto(base)
  await free.waitForFunction(() => Reflect.get(window, 'voyage'), null, { timeout: 400000 })
  const result = await free.evaluate(() => {
    const engine = Reflect.get(window, 'voyage')
    return {
      raceBar: document.querySelector('.race-bar') !== null,
      onFrame: engine.onFrame !== undefined,
      racing: engine.racing as boolean,
      width: engine.settings.roadWidth as string,
    }
  })
  const after = await saved(free)
  await free.close()
  console.log('free drive', result, { before, after })
  return (
    !result.raceBar &&
    !result.onFrame &&
    !result.racing &&
    result.width !== 'race' &&
    after === before
  )
}

const physics = (page: Page) =>
  page.evaluate(() => {
    const engine = Reflect.get(window, 'voyage')
    return {
      s: engine.physics.s as number,
      x: engine.physics.x as number,
      speed: engine.physics.speed as number,
      rivals: [...engine.rivals.values()].map(
        (rival: {
          shown: { s: number; x: number }
          look: { vehicle: string; engineCar: string; supercarModel: string }
        }) => ({
          s: rival.shown.s,
          x: rival.shown.x,
          car: `${rival.look.vehicle}:${rival.look.engineCar}:${rival.look.supercarModel}`,
        }),
      ),
      width: engine.settings.roadWidth as string,
      seed: engine.settings.seed as number,
    }
  })

if (process.env.MODE === 'ai') {
  const solo = await open('Asha')
  const stored = await saved(solo)
  await solo.getByRole('button', { name: /Race the AI/ }).click()
  await solo.getByRole('button', { name: '3 AI' }).click()
  await solo.getByRole('button', { name: 'Start the race' }).click()
  await solo.locator('.race-hud').waitFor()
  await solo.waitForFunction(() => !document.querySelector('.race-countdown'), null, {
    timeout: 120000,
  })
  const before = await physics(solo)
  await solo.keyboard.down('KeyW')
  await solo.waitForFunction(
    (from) => Reflect.get(window, 'voyage').physics.s > from + 60,
    before.s,
    { timeout: 120000 },
  )
  const after = await physics(solo)
  console.log('before', before, 'after', after)
  await solo.screenshot({ path: `${out}/ai-racing.png` })
  const checks = {
    raceWidth: after.width === 'race',
    aiShown: after.rivals.length === 3,
    differentCars: new Set(after.rivals.map((rival) => rival.car)).size === 3,
    aiDrives: after.rivals.every((rival, index) => rival.s - (before.rivals[index]?.s ?? 0) > 20),
    iDrive: after.s - before.s > 20,
    freeDriveUntouched: await freeDriveUntouched(solo, stored),
  }
  console.log(checks)
  await browser.close()
  process.exit(Object.values(checks).every(Boolean) ? 0 : 1)
}

const [host, guest] = await Promise.all([open('Asha'), open('Ben')])
const stored = await saved(host)
await host.getByRole('button', { name: 'Create a room' }).click()
const code = (await host.locator('.race-code strong').textContent())?.trim() ?? ''
console.log('room', code)
await guest.getByPlaceholder('CODE').fill(code)
await guest.getByRole('button', { name: 'Join', exact: true }).click()
await host.locator('.race-drivers li').nth(1).waitFor()
await guest.locator('.race-drivers li').nth(1).waitFor()
console.log('drivers', await host.locator('.race-drivers li').allTextContents())
await host.screenshot({ path: `${out}/lobby.png` })
await host.getByRole('button', { name: 'Start the race' }).click()
await Promise.all([host, guest].map((page) => page.locator('.race-hud').waitFor()))
await host.screenshot({ path: `${out}/countdown.png` })
const grid = await Promise.all([physics(host), physics(guest)])
console.log('grid', grid)
await Promise.all(
  [host, guest].map((page) =>
    page.waitForFunction(() => !document.querySelector('.race-countdown'), null, {
      timeout: 120000,
    }),
  ),
)
await host.keyboard.down('KeyW')
await guest.keyboard.down('KeyW')
await host.waitForTimeout(8000)
const [a, b] = await Promise.all([physics(host), physics(guest)])
console.log('host', a)
console.log('guest', b)
await host.screenshot({ path: `${out}/host-racing.png` })
await guest.screenshot({ path: `${out}/guest-racing.png` })
const checks = {
  sameSeed: a.seed === b.seed,
  raceWidth: a.width === 'race' && b.width === 'race',
  moving: a.speed > 5 && b.speed > 5,
  hostSeesGuest: a.rivals.length === 1 && Math.abs((a.rivals[0]?.s ?? 0) - b.s) < 30,
  guestSeesHost: b.rivals.length === 1 && Math.abs((b.rivals[0]?.s ?? 0) - a.s) < 30,
  freeDriveUntouched: await freeDriveUntouched(host, stored),
}
console.log(checks)
await browser.close()
if (!Object.values(checks).every(Boolean)) process.exit(1)
