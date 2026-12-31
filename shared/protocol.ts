export const MAX_PLAYERS = 8,
  CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
  SEED = 38173
export const PEAK = 2000,
  LENGTH = 3 * PEAK,
  SNAP_MS = 55,
  GRACE = 45000
export enum State {
  START_GATE,
  GROUNDED,
  PRESS,
  AIR,
  GRIND,
  HANDPLANT,
  STUMBLE,
  BAIL,
  FINISHED,
}
export enum Surface {
  Packed,
  Deep,
  Hardpack,
  Ice,
  Slush,
  Crust,
  Rock,
  Concrete,
  Rail,
  Wood,
}
export enum Condition {
  Dry,
  Carved,
  Wet,
}
export enum Trick {
  None,
  Indy,
  Mute,
  Method,
  NoseTail,
  Stall,
  NosePress,
  TailPress,
  Slide,
  Plant,
  Spin,
  Flip,
  Cork,
}
export const tracks = ['All-Peak Run', 'Peak 3 · Summit', 'Peak 2 · Mid-Mountain', 'Peak 1 · Valley'] as const
export function bounds(track: number) {
  return { start: track ? PEAK * (track - 1) : 0, end: track ? PEAK * track : LENGTH }
}
export type Options = {
  track: number
  mode: 'Race' | 'Freestyle Jam'
  stats: 'Equalized' | 'Custom Lodge'
  interaction: 'Ghost' | 'Soft Bump'
}
export const defaults: Options = { track: 0, mode: 'Race', stats: 'Equalized', interaction: 'Ghost' }
export type Identity = { name: string; color: string }
export type Player = Identity & {
  id: string
  ready: boolean
  ping: number
  finishMs?: number
  score: number
  progress: number
}
export type Room = {
  code: string
  host: string
  players: Player[]
  options: Options
  seed: number
  stage: 'lobby' | 'run' | 'results'
  go: number
  deadline: number
}
export type Snapshot = {
  id: string
  t: number
  px: number
  py: number
  pz: number
  vx: number
  vy: number
  vz: number
  yaw: number
  pitch: number
  roll: number
  state: State
  surf: number
  boostTier: number
  trickId: Trick
  uberId: number
  uberPhase: number
  score: number
  combo: number
  mult: number
  progress: number
  finishMs?: number
  lean: number
  crouch: number
}
export type Fx = 'bank' | 'ring' | 'super' | 'bail' | 'finish'
export const PUSH_MS = 3000
export const canPush = (state: State) => state === State.GROUNDED || state === State.PRESS
export type Push = { type: 'push'; from: string; to: string; direction: number; t: number }
export type Client =
  | { type: 'push' }
  | ({ type: 'create' | 'join' | 'quick'; code?: string } & Identity)
  | { type: 'resume'; token: string }
  | { type: 'leave' | 'start' | 'rematch' | 'lobby' }
  | { type: 'ready'; ready: boolean }
  | { type: 'options'; options: Options }
  | { type: 'ping'; t: number; rtt: number }
  | { type: 'snap'; s: Snapshot }
  | { type: 'event'; fx: Fx; value: number }
export type Server =
  | Push
  | { type: 'hello'; id: string; now: number; token: string }
  | { type: 'room'; room: Room | null }
  | { type: 'error'; message: string }
  | { type: 'pong'; t: number; now: number }
  | { type: 'frame'; riders: Snapshot[] }
  | { type: 'event'; fx: Fx; id: string; value: number }
export const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
export const cleanName = (s: unknown) =>
  typeof s === 'string'
    ? s
        .replace(/[^\p{L}\p{N} ._-]/gu, '')
        .trim()
        .slice(0, 16) || 'Rider'
    : 'Rider'
export const cleanColor = (v: unknown) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : '#ff5425')
const num = (v: unknown, lo: number, hi: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi
const index = (v: unknown, max: number) => Number.isInteger(v) && num(v, 0, max)
export function validOptions(o: Options) {
  return (
    !!o &&
    index(o.track, 3) &&
    ['Race', 'Freestyle Jam'].includes(o.mode) &&
    ['Equalized', 'Custom Lodge'].includes(o.stats) &&
    ['Ghost', 'Soft Bump'].includes(o.interaction)
  )
}
export function validSnap(s: Snapshot) {
  return (
    !!s &&
    num(s.t, 0, 1e14) &&
    [s.px, s.py, s.pz].every((x) => num(x, -7000, 7000)) &&
    [s.vx, s.vy, s.vz, s.yaw, s.pitch, s.roll].every((x) => num(x, -100, 100)) &&
    index(s.state, 8) &&
    index(s.surf, 29) &&
    index(s.trickId, 12) &&
    index(s.boostTier, 3) &&
    index(s.uberId, 7) &&
    num(s.uberPhase, 0, 1) &&
    num(s.score, 0, 1e10) &&
    num(s.combo, 0, 1e10) &&
    num(s.mult, 1, 10) &&
    num(s.progress, 0, 1) &&
    num(s.lean, -1, 1) &&
    num(s.crouch, 0, 1) &&
    (s.finishMs === undefined || num(s.finishMs, 0, 1e8))
  )
}
export function order(room: Room) {
  return room.players
    .slice()
    .sort(
      (a, b) =>
        (room.options.mode === 'Freestyle Jam' ? b.score - a.score : 0) ||
        (a.finishMs ?? Infinity) - (b.finishMs ?? Infinity) ||
        b.progress - a.progress ||
        b.score - a.score,
    )
}
