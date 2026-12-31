import http from 'node:http'
import { randomBytes, randomInt } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { WebSocket, WebSocketServer } from 'ws'
import {
  type Client,
  type Server,
  type Snapshot,
  type Room,
  type Player,
  CODE_CHARS,
  MAX_PLAYERS,
  GRACE,
  SNAP_MS,
  SEED,
  defaults,
  cleanName,
  cleanColor,
  validOptions,
  validSnap,
  clamp,
  bounds,
  State,
  PUSH_MS,
  canPush,
} from '../shared/protocol'

const rooms = new Map<string, Room>(),
  root = path.resolve('dist')
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
}
const server = http.createServer(async (req, res) => {
  const end = (n: number, body: string | Buffer, mime = 'text/plain') => {
    res.writeHead(n, {
      'content-type': mime,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-cache',
    })
    res.end(body)
  }
  if (!['GET', 'HEAD'].includes(req.method || '')) return end(405, 'Method not allowed')
  try {
    const u = decodeURIComponent((req.url || '').split('?')[0])
    if (u === '/health')
      return end(200, JSON.stringify({ status: 'ok', rooms: rooms.size }), 'application/json')
    if (!u.startsWith('/') || /[\\:\0]/.test(u) || u.split('/').includes('..')) return end(403, 'Forbidden')
    let f = path.resolve(root, '.' + (u === '/' ? '/index.html' : u))
    if (!f.startsWith(root + path.sep)) return end(403, 'Forbidden')
    let data
    try {
      data = await readFile(f)
    } catch {
      if (path.extname(f)) return end(404, 'Missing file')
      f = path.join(root, 'index.html')
      data = await readFile(f)
    }
    end(200, data, types[path.extname(f)] || 'application/octet-stream')
  } catch {
    end(400, 'Bad request')
  }
})
const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false })
server.on('upgrade', (req, socket, head) => {
  if (req.url?.split('?')[0] !== '/ws') return socket.destroy()
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
})
type Peer = {
  pushAt?: number
  protectedUntil?: number
  ws: WebSocket
  p: Player
  room?: Room
  s?: Snapshot
  token: string
  alive: boolean
  last: number
  count: number
  lastFx: number
}
const peers = new Map<string, Peer>()
const lost = new Map<string, { room: Room; p: Player; s?: Snapshot; go: number; until: number }>()
function send(c: Peer | undefined, m: Server) {
  if (c && c.ws.readyState === WebSocket.OPEN && c.ws.bufferedAmount < 100000) c.ws.send(JSON.stringify(m))
}
function broadcast(r: Room, m: Server) {
  for (const p of r.players) send(peers.get(p.id), m)
}
function sync(r: Room) {
  broadcast(r, { type: 'room', room: r })
}
function error(c: Peer, message: string) {
  send(c, { type: 'error', message })
}
function check(r: Room) {
  if (r.stage === 'run' && (r.players.every((p) => p.finishMs != null) || Date.now() >= r.deadline)) {
    r.stage = 'results'
    sync(r)
  }
}
function leave(c: Peer, disconnect = false) {
  const r = c.room
  if (!r) return
  r.players = r.players.filter((p) => p.id !== c.p.id)
  if (!r.players.length) rooms.delete(r.code)
  else {
    if (disconnect) lost.set(c.token, { p: c.p, room: r, s: c.s, until: Date.now() + 25000, go: r.go })
    if (c.p.id === r.host) r.host = r.players[0].id
    check(r)
    sync(r)
  }
  c.room = undefined
  c.s = undefined
  if (!disconnect) send(c, { type: 'room', room: null })
}
function reset(r: Room, run: boolean) {
  r.stage = run ? 'run' : 'lobby'
  r.go = run ? Date.now() + 3500 : 0
  r.deadline = run ? r.go + 720000 : 0
  for (const p of r.players) {
    p.progress = p.score = 0
    delete p.finishMs
    p.ready = run
    const c = peers.get(p.id)!
    c.s = undefined
    c.lastFx = 0
    c.pushAt = c.protectedUntil = 0
  }
  sync(r)
}
function accept(c: Peer, r: Room, s: Snapshot) {
  const now = Date.now(),
    old = c.s,
    { start, end } = bounds(r.options.track)
  if (r.stage !== 'run' || c.p.finishMs != null || now < r.go - 4000) return
  const dt = clamp((now - Math.max(r.go, old?.t ?? r.go)) / 1000, 0, 1)
  const z = clamp(
    s.pz,
    Math.max(start, (old?.pz ?? start) - 0.2),
    Math.min(end, (old?.pz ?? start) + dt * 35 + 0.035, start + Math.max(0, now - r.go) * 0.035),
  )
  const progress = (z - start) / (end - start)
  const limit = (n: number, prev: number | undefined, v: number) =>
    prev == null ? clamp(n, -2500, 600) : clamp(n, prev - v * dt - 0.15, prev + v * dt + 0.15)
  const score = Math.round(clamp(s.score, c.p.score, c.p.score + 2500000))
  c.p.score = score
  c.p.progress = progress
  c.s = {
    id: c.p.id,
    t: now,
    px: limit(s.px, old?.px, 25),
    py: limit(s.py, old?.py, 48),
    pz: z,
    vx: clamp(s.vx, -22, 22),
    vy: clamp(s.vy, -45, 30),
    vz: clamp(s.vz, 0, 34),
    yaw: s.yaw,
    pitch: s.pitch,
    roll: s.roll,
    state: now < r.go ? State.START_GATE : s.state === State.FINISHED ? State.GROUNDED : s.state,
    surf: s.surf,
    boostTier: s.boostTier,
    trickId: s.trickId,
    uberId: s.uberId,
    uberPhase: s.uberPhase,
    score,
    combo: s.combo,
    mult: s.mult,
    progress,
    lean: s.lean,
    crouch: s.crouch,
  }
  if (z >= end - 0.05) {
    c.p.finishMs = c.s.finishMs = now - r.go
    c.s.state = State.FINISHED
    if (r.options.mode === 'Race') r.deadline = Math.min(r.deadline, now + GRACE)
    broadcast(r, { type: 'event', id: c.p.id, fx: 'finish', value: c.p.finishMs })
    check(r)
    sync(r)
  }
}
function receive(c: Peer, m: Client) {
  const now = Date.now()
  if (!m || typeof m !== 'object') throw Error()
  if (m.type === 'ping') {
    if (!Number.isFinite(m.t) || !Number.isFinite(m.rtt)) throw Error()
    c.p.ping = Math.round(clamp(m.rtt, 0, 9999))
    return send(c, { type: 'pong', t: m.t, now })
  }
  if (m.type === 'leave') return leave(c)
  if (m.type === 'resume' && !c.room) {
    const prev = lost.get(m.token)
    lost.delete(m.token)
    if (
      !prev ||
      prev.until < now ||
      rooms.get(prev.room.code) !== prev.room ||
      prev.room.go !== prev.go ||
      prev.room.players.length >= MAX_PLAYERS
    )
      return error(c, 'Session expired. Rejoin the room.')
    c.room = prev.room
    c.p = { ...prev.p, id: c.p.id }
    c.s = prev.s && { ...prev.s, id: c.p.id }
    c.room.players.push(c.p)
    return sync(c.room)
  }
  if (m.type === 'create' || m.type === 'join' || m.type === 'quick') {
    if (c.room) return error(c, 'Leave the current room first.')
    let r =
      m.type === 'quick'
        ? [...rooms.values()].find((v) => v.stage === 'lobby' && v.players.length < MAX_PLAYERS)
        : undefined
    if (m.type === 'join') {
      r = rooms.get(String(m.code).toUpperCase())
      if (!r) return error(c, 'Room not found. Check the five characters.')
      if (r.players.length >= MAX_PLAYERS || r.stage !== 'lobby')
        return error(c, 'Room full or already riding.')
    }
    if (!r) {
      let code = ''
      do {
        code = Array.from({ length: 5 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join('')
      } while (rooms.has(code))
      r = {
        code,
        host: c.p.id,
        players: [],
        options: { ...defaults },
        seed: SEED,
        stage: 'lobby',
        go: 0,
        deadline: 0,
      }
      rooms.set(code, r)
    }
    c.p = {
      id: c.p.id,
      name: cleanName(m.name),
      color: cleanColor(m.color),
      score: 0,
      progress: 0,
      ping: c.p.ping,
      ready: false,
    }
    c.room = r
    r.players.push(c.p)
    return sync(r)
  }
  const r = c.room
  if (!r) return
  if (m.type === 'push') {
    const a = c.s
    if (
      r.stage !== 'run' ||
      r.options.interaction !== 'Soft Bump' ||
      now < r.go ||
      now >= r.deadline ||
      c.p.finishMs != null ||
      now < (c.pushAt ?? 0) ||
      !a ||
      !canPush(a.state) ||
      now - a.t > 450
    )
      return
    let target: Peer | undefined,
      nearest = 2.65
    for (const p of r.players) {
      const peer = peers.get(p.id),
        b = peer?.s
      if (
        !peer ||
        peer === c ||
        !b ||
        p.finishMs != null ||
        !canPush(b.state) ||
        now - b.t > 450 ||
        now < (peer.protectedUntil ?? 0)
      )
        continue
      const distance = Math.hypot(a.px - b.px, a.py - b.py, a.pz - b.pz)
      if (distance < nearest) {
        target = peer
        nearest = distance
      }
    }
    if (!target?.s) return error(c, 'Ride closer to a friend on the snow')
    c.pushAt = now + PUSH_MS
    target.protectedUntil = now + 1300
    const direction = Math.sign(target.s.px - a.px) || (target.p.id > c.p.id ? 1 : -1)
    broadcast(r, { type: 'push', from: c.p.id, to: target.p.id, direction, t: now })
    return
  }
  if (m.type === 'snap') {
    if (!validSnap(m.s)) throw Error()
    return accept(c, r, m.s)
  }
  if (m.type === 'event') {
    if (
      r.stage === 'run' &&
      now - c.lastFx > 70 &&
      Number.isFinite(m.value) &&
      ['bank', 'ring', 'super', 'bail'].includes(m.fx)
    ) {
      c.lastFx = now
      broadcast(r, { type: 'event', id: c.p.id, fx: m.fx, value: clamp(m.value, 0, 1e10) })
    }
    return
  }
  if (m.type === 'ready' && r.stage === 'lobby') {
    c.p.ready = m.ready === true
    return sync(r)
  }
  if (r.host !== c.p.id) return error(c, 'Only the host can do that.')
  if (m.type === 'options' && r.stage === 'lobby' && validOptions(m.options)) {
    const { track, mode, stats, interaction } = m.options
    r.options = { track, mode, stats, interaction }
    return sync(r)
  }
  if (m.type === 'start' && r.stage === 'lobby') {
    if (r.players.filter((p) => p.ready).length < 2) return error(c, 'Two riders must be ready.')
    return reset(r, true)
  }
  if (r.stage === 'results' && (m.type === 'rematch' || m.type === 'lobby'))
    return reset(r, m.type === 'rematch')
  error(c, 'Action unavailable.')
}
wss.on('connection', (ws) => {
  const id = randomBytes(5).toString('hex'),
    token = randomBytes(18).toString('hex')
  const c: Peer = {
    ws,
    p: { id, name: 'Rider', color: '#ff5425', ping: 0, ready: false, score: 0, progress: 0 },
    token,
    alive: true,
    last: Date.now(),
    count: 0,
    lastFx: 0,
  }
  peers.set(id, c)
  send(c, { type: 'hello', id, token, now: Date.now() })
  ws.on('message', (data, binary) => {
    if (Date.now() - c.last >= 1000) {
      c.last = Date.now()
      c.count = 0
    }
    if (binary || ++c.count > 65) return ws.close(1008, 'Rate or format')
    try {
      receive(c, JSON.parse(data.toString()))
    } catch {
      ws.close(1008, 'Invalid payload')
    }
  })
  ws.on('pong', () => (c.alive = true))
  ws.on('error', () => ws.terminate())
  ws.on('close', () => {
    leave(c, true)
    peers.delete(id)
  })
})
setInterval(() => {
  for (const r of rooms.values())
    if (r.stage === 'run') {
      check(r)
      const riders = r.players.flatMap((p) => peers.get(p.id)?.s ?? [])
      if (riders.length) broadcast(r, { type: 'frame', riders })
    }
}, SNAP_MS)
setInterval(() => {
  for (const r of rooms.values()) if (r.stage === 'lobby') sync(r)
  for (const [key, v] of lost) if (v.until < Date.now()) lost.delete(key)
}, 3000)
setInterval(() => {
  for (const c of peers.values()) {
    if (!c.alive) c.ws.terminate()
    else {
      c.alive = false
      c.ws.ping()
    }
  }
}, 15000)
server.listen(Number(process.env.PORT || 3001), '0.0.0.0', () =>
  console.log('Frostline listening', server.address(), process.pid),
)
