import { afterAll, expect, test } from 'bun:test'

process.env.PORT = '0'
const { server } = await import('./race')
afterAll(() => server.stop(true))

type Message = Record<string, unknown>

function client() {
  const socket = new WebSocket(`ws://localhost:${server.port}/ws`)
  const inbox: Message[] = []
  const waiters: ((message: Message) => void)[] = []
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    const waiter = waiters.shift()
    if (waiter) waiter(message)
    else inbox.push(message)
  })
  const next = () =>
    new Promise<Message>((resolve) => {
      const queued = inbox.shift()
      if (queued) resolve(queued)
      else waiters.push(resolve)
    })
  const open = new Promise((resolve) => socket.addEventListener('open', resolve))
  const send = (message: object) => socket.send(JSON.stringify(message))
  return { socket, next, open, send }
}

test('rooms are created, joined, relayed and handed over', async () => {
  const host = client()
  const guest = client()
  await Promise.all([host.open, guest.open])
  host.send({ t: 'create', name: 'Asha<script>' })
  const created = await host.next()
  expect(created.t).toBe('joined')
  expect(String(created.code)).toMatch(/^[A-Z2-9]{4}$/)
  guest.send({ t: 'join', code: String(created.code).toLowerCase(), name: 'Ben' })
  const joined = await guest.next()
  expect(joined.t).toBe('joined')
  expect((joined.peers as unknown[]).length).toBe(2)
  expect(joined.host).toBe(created.id)
  const peer = await host.next()
  expect(peer).toMatchObject({ t: 'peer', id: joined.id, name: 'Ben' })
  guest.send({ t: 'joined', id: 'fake', host: 'fake', peers: [] })
  guest.send({ t: 'gone', id: created.id })
  guest.send({ t: 'pose', p: [1, 2, 3] })
  expect(await host.next()).toMatchObject({ t: 'pose', p: [1, 2, 3], from: joined.id })
  host.socket.close()
  expect(await guest.next()).toMatchObject({ t: 'gone', id: created.id, host: joined.id })
  guest.socket.close()
})

test('unknown rooms and full rooms are refused', async () => {
  const lost = client()
  await lost.open
  lost.send({ t: 'join', code: 'ZZZZ', name: 'Lost' })
  expect(await lost.next()).toMatchObject({ t: 'error' })
  const members = [client(), client(), client(), client(), client()]
  await Promise.all(members.map((member) => member.open))
  const [first, ...rest] = members
  if (!first) throw new Error('no clients')
  first.send({ t: 'create', name: 'A' })
  const { code } = await first.next()
  const answers: Message[] = []
  for (const member of rest) {
    member.send({ t: 'join', code, name: 'B' })
    answers.push(await member.next())
  }
  expect(answers.map((answer) => answer.t)).toEqual(['joined', 'joined', 'joined', 'error'])
  for (const member of [lost, ...members]) member.socket.close()
})

test('a flood from one driver is cut off at the per-second budget', async () => {
  const flooder = client()
  const watcher = client()
  await Promise.all([flooder.open, watcher.open])
  flooder.send({ t: 'create', name: 'Flood' })
  const { code } = await flooder.next()
  watcher.send({ t: 'join', code, name: 'Watch' })
  await watcher.next()
  await flooder.next()
  for (let i = 0; i < 500; i++) flooder.send({ t: 'pose', p: [i] })
  flooder.socket.close()
  const seen: Message[] = []
  for (;;) {
    const message = await watcher.next()
    if (message.t === 'gone') break
    seen.push(message)
  }
  expect(seen.length).toBeGreaterThan(0)
  expect(seen.length).toBeLessThan(120)
  watcher.socket.close()
})
