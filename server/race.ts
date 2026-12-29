import { join, normalize } from 'node:path'
import type { ServerWebSocket } from 'bun'

interface Member {
  id: string
  name: string
  room: string | null
  second: number
  sent: number
}

const port = Number(process.env.PORT ?? 3003)
const dist = normalize(join(import.meta.dir, '..', 'dist', 'client'))
const roomSize = 4
const relayed = new Set(['hello', 'track', 'start', 'pose', 'finish'])
const perSecond = 60
const rooms = new Map<string, ServerWebSocket<Member>[]>()

function send(ws: ServerWebSocket<Member>, message: object) {
  ws.send(JSON.stringify(message))
}

function freshCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  for (;;) {
    let code = ''
    for (let i = 0; i < 4; i++) code += letters[Math.floor(Math.random() * letters.length)]
    if (!rooms.has(code)) return code
  }
}

function roster(members: ServerWebSocket<Member>[]) {
  return members.map((ws) => ({ id: ws.data.id, name: ws.data.name }))
}

function enter(ws: ServerWebSocket<Member>, code: string) {
  const members = rooms.get(code) ?? []
  members.push(ws)
  rooms.set(code, members)
  ws.data.room = code
  send(ws, { t: 'joined', code, id: ws.data.id, host: members[0]?.data.id, peers: roster(members) })
  for (const other of members)
    if (other !== ws) send(other, { t: 'peer', id: ws.data.id, name: ws.data.name })
}

function leave(ws: ServerWebSocket<Member>) {
  const code = ws.data.room
  if (!code) return
  ws.data.room = null
  const members = (rooms.get(code) ?? []).filter((other) => other !== ws)
  if (!members.length) {
    rooms.delete(code)
    return
  }
  rooms.set(code, members)
  for (const other of members) send(other, { t: 'gone', id: ws.data.id, host: members[0]?.data.id })
}

function cleanName(value: unknown) {
  const name = typeof value === 'string' ? value.replace(/[^\p{L}\p{N} _.-]/gu, '').trim() : ''
  return name.slice(0, 16) || 'Driver'
}

async function serveFile(pathname: string) {
  const path = normalize(join(dist, decodeURIComponent(pathname)))
  if (!path.startsWith(dist)) return new Response('Not found', { status: 404 })
  for (const candidate of [path, join(path, 'index.html')]) {
    const file = Bun.file(candidate)
    if (await file.exists()) return new Response(file)
  }
  const index = Bun.file(join(dist, 'index.html'))
  if (await index.exists()) return new Response(index)
  return new Response('Build the game first: bun run build', { status: 404 })
}

export const server = Bun.serve<Member>({
  port,
  hostname: '0.0.0.0',
  async fetch(request, server) {
    const url = new URL(request.url)
    if (url.pathname === '/ws') {
      const data: Member = {
        id: crypto.randomUUID().slice(0, 8),
        name: 'Driver',
        room: null,
        second: 0,
        sent: 0,
      }
      if (server.upgrade(request, { data })) return
      return new Response('WebSocket upgrade failed', { status: 400 })
    }
    return serveFile(url.pathname)
  },
  websocket: {
    maxPayloadLength: 16 * 1024,
    idleTimeout: 60,
    sendPings: true,
    message(ws, raw) {
      const second = Math.floor(Date.now() / 1000)
      if (ws.data.second !== second) {
        ws.data.second = second
        ws.data.sent = 0
      }
      if (++ws.data.sent > perSecond) return
      let message: Record<string, unknown>
      try {
        message = JSON.parse(String(raw))
      } catch {
        return
      }
      if (!message || typeof message !== 'object') return
      if (message.t === 'create' || message.t === 'join') {
        leave(ws)
        ws.data.name = cleanName(message.name)
        if (message.t === 'create') return enter(ws, freshCode())
        const code = typeof message.code === 'string' ? message.code.trim().toUpperCase() : ''
        const members = rooms.get(code)
        if (!members) return send(ws, { t: 'error', message: `No room called ${code || '?'}` })
        if (members.length >= roomSize)
          return send(ws, { t: 'error', message: 'That room is full' })
        return enter(ws, code)
      }
      if (message.t === 'leave') return leave(ws)
      const code = ws.data.room
      if (!code || !relayed.has(String(message.t))) return
      const text = JSON.stringify({ ...message, from: ws.data.id })
      for (const other of rooms.get(code) ?? []) if (other !== ws) other.send(text)
    },
    close(ws) {
      leave(ws)
    },
  },
})

console.log(`Race server on http://localhost:${server.port} (WebSocket /ws)`)
