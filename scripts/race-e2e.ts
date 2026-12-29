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
      raceBar: document.querySelector('.race-bar, .race-dots') !== null,
      entry: document.querySelector('a[href="/race"]') !== null,
      raceStyles: [...document.styleSheets].some((sheet) => sheet.href?.includes('race')),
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
    result.entry &&
    !result.raceStyles &&
    !result.onFrame &&
    !result.racing &&
    result.width !== 'race' &&
    after === before
  )
}

const physics = (page: Page) =>
  page.evaluate(() => {
    const engine = Reflect.get(window, 'voyage')
    const race = Reflect.get(window, 'race')
    return {
      s: engine.physics.s as number,
      x: engine.physics.x as number,
      speed: engine.physics.speed as number,
      rivals: [...race.rivals.values()].map(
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
  const parkedFrom = await physics(solo)
  await solo.keyboard.down('KeyW')
  await solo.waitForTimeout(3000)
  await solo.keyboard.up('KeyW')
  const parkedTo = await physics(solo)
  console.log('lobby', parkedFrom.s, parkedTo.s)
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
  await solo.locator('.minimap .race-dots').screenshot({ path: `${out}/ai-minimap.png` })
  const onMap = await solo.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.minimap .race-dots')
    const pixels = canvas?.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data
    const marks: { x: number; s: number; color: string }[] = [
      ...Reflect.get(window, 'race').rivals.values(),
    ].map((rival) => ({ x: rival.shown.x, s: rival.shown.s, color: rival.look.color }))
    const colors = marks.map((mark) => mark.color)
    const covered = marks.map((mark, index) =>
      marks.some(
        (other, later) => later > index && Math.hypot(other.x - mark.x, other.s - mark.s) < 32,
      ),
    )
    return colors.map((color, index) => {
      const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16))
      let count = 0
      for (let at = 0; pixels && at < pixels.length; at += 4)
        if (
          Math.abs((pixels[at] ?? 0) - (r ?? 0)) < 12 &&
          Math.abs((pixels[at + 1] ?? 0) - (g ?? 0)) < 12 &&
          Math.abs((pixels[at + 2] ?? 0) - (b ?? 0)) < 12
        )
          count++
      return { count, covered: covered[index] }
    })
  })
  console.log('rival dots on map (pixels per colour)', onMap)
  await solo.evaluate(() => {
    const engine = Reflect.get(window, 'voyage')
    const start = Reflect.get(window, 'race').start
    const near = start.s0 + start.length - 60
    engine.physics.reset(near, 0)
    engine.physics.wall = engine.frontier.restart(near)
  })
  await solo.waitForFunction(
    () => {
      const engine = Reflect.get(window, 'voyage')
      return (
        Reflect.get(window, 'race').phase === 'finished' &&
        engine.override &&
        Math.abs(engine.physics.speed) < 0.3
      )
    },
    null,
    { timeout: 240000 },
  )
  const drift = await solo.evaluate(() => {
    const engine = Reflect.get(window, 'voyage')
    const road = engine.world.road(engine.physics.s)
    const turn = engine.physics.yaw - road.yaw
    return Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn)))
  })
  await solo.screenshot({ path: `${out}/finish-drift.png` })
  console.log('finish heading (rad)', drift)
  await solo.getByRole('button', { name: 'Restart' }).click()
  const restarted = await solo.evaluate(() => {
    const engine = Reflect.get(window, 'voyage')
    const race = Reflect.get(window, 'race')
    return {
      phase: race.phase,
      rivals: race.rivals.size,
      fromStart: engine.physics.s - race.start.s0,
      override: engine.override !== undefined,
      times: [...race.racers.values()].every(
        (racer: { time: number | null }) => racer.time === null,
      ),
    }
  })
  await solo.getByRole('button', { name: 'Stop race' }).click()
  const stopped = await solo.evaluate(() => {
    const engine = Reflect.get(window, 'voyage')
    const race = Reflect.get(window, 'race')
    return {
      phase: race.phase,
      rivals: race.rivals.size,
      held: engine.gridHold,
      lobby: document.querySelector('.race-panel') !== null,
    }
  })
  console.log('restart', restarted, 'stop', stopped)
  const checks = {
    lobbyParked: Math.abs(parkedTo.s - parkedFrom.s) < 0.5,
    finishDrift: drift > 0.6 && drift < 2,
    restartWorks:
      restarted.phase === 'countdown' &&
      restarted.rivals === 3 &&
      Math.abs(restarted.fromStart) < 6 &&
      !restarted.override &&
      restarted.times,
    stopWorks: stopped.phase === 'lobby' && stopped.rivals === 0 && stopped.held && stopped.lobby,
    mapShowsAll: onMap.length === 3 && onMap.every((dot) => dot.covered || dot.count > 5),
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

if (process.env.MODE === 'city') {
  const solo = await open('Asha')
  const stored = await saved(solo)
  await solo.getByRole('button', { name: /Race the AI/ }).click()
  await solo.getByRole('button', { name: '3 AI' }).click()
  await solo.getByRole('button', { name: 'Gurugram · Cyber Hub' }).click()
  await solo.getByRole('button', { name: 'Start the race' }).waitFor()
  await solo.waitForFunction(
    () => !document.querySelector<HTMLButtonElement>('.primary-button')?.disabled,
  )
  await solo.getByRole('button', { name: 'Start the race' }).click()
  await solo.locator('.race-hud').waitFor()
  const city = await solo.evaluate(() => {
    const engine = Reflect.get(window, 'voyage')
    return {
      patched: Object.hasOwn(engine.world, 'road'),
      scene: engine.scene.getObjectByName('city') !== undefined,
      credit: document.querySelector('.race-credit')?.textContent ?? '',
    }
  })
  await solo.screenshot({ path: `${out}/cyberhub-start.png` })
  await solo.waitForFunction(() => !document.querySelector('.race-countdown'), null, {
    timeout: 120000,
  })
  const before = await physics(solo)
  await solo.keyboard.down('KeyW')
  await solo.waitForFunction(
    (from) => Reflect.get(window, 'voyage').physics.s > from + 200,
    before.s,
    { timeout: 240000 },
  )
  const after = await physics(solo)
  await solo.screenshot({ path: `${out}/cyberhub-racing.png` })
  await solo.keyboard.up('KeyW')
  for (const [s, name] of [
    [470, 'cyberhub-hub'],
    [1060, 'cyberhub-cybercity'],
  ] as const) {
    await solo.evaluate((at) => {
      const engine = Reflect.get(window, 'voyage')
      engine.physics.reset(at, -3)
      engine.physics.wall = engine.frontier.restart(at)
      engine.view.center()
      engine.view.snap()
    }, s)
    await solo.waitForTimeout(4000)
    await solo.screenshot({ path: `${out}/${name}.png` })
  }
  await solo.evaluate(() => {
    const engine = Reflect.get(window, 'voyage')
    const start = Reflect.get(window, 'race').start
    const near = start.s0 + start.length - 60
    engine.physics.reset(near, 0)
    engine.physics.wall = engine.frontier.restart(near)
  })
  await solo.keyboard.down('KeyW')
  await solo.waitForFunction(
    () => {
      const engine = Reflect.get(window, 'voyage')
      return (
        Reflect.get(window, 'race').phase === 'finished' &&
        engine.override &&
        Math.abs(engine.physics.speed) < 0.3
      )
    },
    null,
    { timeout: 240000 },
  )
  await solo.keyboard.up('KeyW')
  await solo.screenshot({ path: `${out}/cyberhub-finish.png` })
  console.log('city', city, 'before', before, 'after', after)
  const checks = {
    realRoad: city.patched,
    cityBuilt: city.scene,
    credited: city.credit.includes('OpenStreetMap'),
    aiShown: after.rivals.length === 3,
    aiDrives: after.rivals.every((rival, index) => rival.s - (before.rivals[index]?.s ?? 0) > 60),
    iDrive: after.s - before.s > 200,
    finished: true,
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
await host.getByRole('button', { name: 'Start the race' }).click({ noWaitAfter: true })
await Promise.all(
  [host, guest].map((page) => page.locator('.race-hud').waitFor({ timeout: 180000 })),
)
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
await Promise.all(
  [host, guest].map((page, index) =>
    page.waitForFunction(
      (from) => Reflect.get(window, 'voyage').physics.s > from + 30,
      grid[index]?.s ?? 0,
      { timeout: 240000 },
    ),
  ),
)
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
