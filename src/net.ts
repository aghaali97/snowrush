import {
  type Client,
  type Server,
  type Room,
  type Snapshot,
  type Fx,
  type Push,
  PUSH_MS,
  SNAP_MS,
  validSnap,
} from '../shared/protocol'
function endpoint() {
  const server = new URLSearchParams(location.search).get('server')
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  if (!server && location.hostname.endsWith('.github.io')) return null
  if (!server) return protocol + '//' + location.host + '/ws'
  const url = new URL(server.includes('://') ? server : protocol + '//' + server)
  return (url.protocol === 'https:' || url.protocol === 'wss:' ? 'wss:' : 'ws:') + '//' + url.host + '/ws'
}
export class Net {
  readonly soloOnly = location.hostname.endsWith('.github.io') && !new URLSearchParams(location.search).get('server')
  pushReady = 0
  id = ''
  online = false
  rtt = 0
  room: Room | null = null
  buffers = new Map<string, Snapshot[]>()
  private socket?: WebSocket
  private retry = 0
  private timer = 0
  private pingTimer = 0
  private offset = 0
  private token = ''
  private sent = 0
  private samples = 0
  private lastPong = 0
  private stopped = false
  constructor(
    private changed: () => void,
    private error: (msg: string) => void,
    private fx: (id: string, fx: Fx, value: number) => void,
    private pushed: (m: Push) => void,
  ) {
    this.connect()
  }
  now() {
    return Date.now() + this.offset
  }
  send(m: Client) {
    if (this.socket?.readyState === WebSocket.OPEN && this.socket.bufferedAmount < 32000)
      this.socket.send(JSON.stringify(m))
  }
  private ping() {
    this.send({ type: 'ping', t: Date.now(), rtt: this.rtt })
  }
  private connect() {
    if (this.stopped) return
    let ws: WebSocket
    try {
      const url = endpoint()
      if (!url) return // Pages serves the solo game, not the room server.
      ws = this.socket = new WebSocket(url)
    } catch {
      this.error('Invalid server address')
      return
    }
    ws.onmessage = (e) => {
      let m: Server
      try {
        m = JSON.parse(e.data)
      } catch {
        return
      }
      const t = Date.now()
      switch (m.type) {
        case 'hello': {
          const old = this.token
          this.id = m.id
          this.token = m.token
          this.online = true
          this.retry = 0
          this.offset = m.now - t
          this.samples = 0
          this.lastPong = t
          if (this.room && old) this.send({ type: 'resume', token: old })
          this.ping()
          this.changed()
          this.pingTimer = window.setInterval(() => {
            if (Date.now() - this.lastPong > 17000) ws.close()
            else this.ping()
          }, 2300)
          break
        }
        case 'pong': {
          this.lastPong = t
          this.rtt = Math.max(0, t - m.t)
          const d = m.now + this.rtt / 2 - t
          this.offset += (!this.samples++ ? 1 : 0.22) * (d - this.offset)
          this.changed()
          break
        }
        case 'push':
          if (this.room?.stage === 'run' && m.t >= this.room.go && this.now() - m.t < 750) {
            if (m.from === this.id) this.pushReady = m.t + PUSH_MS
            this.pushed(m)
          }
          break
        case 'room':
          if (this.room?.go !== m.room?.go) this.pushReady = 0
          if (this.room?.go !== m.room?.go) this.buffers.clear()
          this.room = m.room
          for (const id of this.buffers.keys())
            if (!this.room?.players.some((p) => p.id === id)) this.buffers.delete(id)
          this.changed()
          break
        case 'frame':
          for (const s of m.riders) {
            const p = this.room?.players.find((v) => v.id === s.id)
            if (!p || !validSnap(s)) continue
            p.progress = s.progress
            p.score = s.score
            if (s.id === this.id) continue
            let list = this.buffers.get(s.id)
            if (!list) this.buffers.set(s.id, (list = []))
            const last = list.at(-1)
            if (last && last.t >= s.t) continue
            if (last && Math.hypot(last.px - s.px, last.py - s.py, last.pz - s.pz) > 20) list.length = 0
            list.push(s)
            if (list.length > 16) list.shift()
          }
          break
        case 'event':
          if (m.id !== this.id) this.fx(m.id, m.fx, m.value)
          break
        case 'error':
          if (m.message.startsWith('Session expired')) {
            this.room = null
            this.buffers.clear()
            this.changed()
          }
          this.error(m.message)
          break
      }
    }
    ws.onclose = () => {
      clearInterval(this.pingTimer)
      this.online = false
      this.changed()
      if (!this.stopped)
        this.timer = window.setTimeout(() => this.connect(), Math.min(12000, 550 * 2 ** this.retry++))
    }
    ws.onerror = () => ws.close()
  }
  snapshot(s: Snapshot) {
    const t = performance.now()
    if (this.online && t - this.sent >= SNAP_MS - 5) {
      this.sent = t
      this.send({ type: 'snap', s })
    }
  }
  leave() {
    this.send({ type: 'leave' })
    this.room = null
    this.buffers.clear()
    this.changed()
  }
  dispose() {
    this.stopped = true
    clearInterval(this.pingTimer)
    clearTimeout(this.timer)
    this.socket?.close()
    this.buffers.clear()
  }
}
