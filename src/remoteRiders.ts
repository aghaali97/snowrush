import * as T from 'three'
import { State, clamp, type Snapshot, type Player, order } from '../shared/protocol'
import type { Net } from './net'
import { mix } from './constants'
import type { Course } from './terrain'
import { createRider, type RiderVisual, type Pose } from './riderRig'
import type { Weather } from './particles'
import type { Hull } from './physics'
import type { Sound } from './audio'
import type { View } from './visibility'
const rot = (s: Snapshot) => new T.Quaternion().setFromEuler(new T.Euler(s.pitch, s.yaw, s.roll, 'YXZ'))
export function interpolate(list: Snapshot[], now: number, c: Course): Pose {
  const t = now - 172
  let a = list[0],
    b = a
  for (const s of list) {
    b = s
    if (s.t >= t) break
    a = s
  }
  const d = clamp((t - b.t) / 1000, 0, 0.2),
    w = clamp((t - a.t) / Math.max(1, b.t - a.t))
  const x = mix(a.px, b.px, w) + b.vx * d,
    z = mix(a.pz, b.pz, w) + b.vz * d,
    ground = c.height(x, z)
  const y = Math.max(ground, mix(a.py, b.py, w) + b.vy * d)
  const near = w < 0.5 ? a : b
  return {
    ...near,
    px: x,
    py: y,
    pz: z,
    rotation: rot(a).slerp(rot(b), w),
    ground,
    speed: Math.hypot(b.vz, b.vx),
    flex: clamp(Math.abs(a.vy - b.vy) / 18),
    lean: mix(a.lean, b.lean, w),
    crouch: mix(a.crouch, b.crouch, w),
    uberPhase: a.uberId === b.uberId ? mix(a.uberPhase, b.uberPhase, w) : near.uberPhase,
  }
}
type Rival = { model: RiderVisual; tag: HTMLDivElement; pose?: Pose; distance: number }
export class Rivals {
  map = new Map<string, Rival>()
  volume = 0
  rail = false
  private bumpTime = 0
  constructor(
    private scene: T.Scene,
    private net: Net,
    private effects: Weather,
    private audio: Sound,
  ) {}
  private spawn(p: Player) {
    const model = createRider(this.scene, p.color),
      tag = document.createElement('div')
    tag.className = 'nameplate'
    tag.style.borderColor = p.color
    document.getElementById('names')!.append(tag)
    this.map.set(p.id, { model, tag, distance: Infinity })
  }
  remove(id: string) {
    const r = this.map.get(id)
    if (r) {
      r.model.dispose()
      r.tag.remove()
      this.map.delete(id)
    }
  }
  clear() {
    for (const id of this.map.keys()) this.remove(id)
    this.volume = 0
  }
  private bounds = new T.Box3()
  update(h: Hull, dt: number, time: number) {
    const room = this.net.room
    if (!room) return
    this.volume = 0
    this.rail = false
    for (const id of this.map.keys()) if (!room.players.some((p) => p.id === id)) this.remove(id)
    for (const p of room.players) {
      if (p.id === this.net.id) continue
      const list = this.net.buffers.get(p.id)
      if (!list?.length) continue
      if (!this.map.has(p.id)) this.spawn(p)
      const r = this.map.get(p.id)!,
        pose = (r.pose = interpolate(list, this.net.now(), h.course))
      const dx = h.px - pose.px,
        dist = (r.distance = Math.hypot(dx, h.py - pose.py, h.pz - pose.pz))
      if (
        room.options.interaction === 'Soft Bump' &&
        dist < 1.32 &&
        h.state !== State.FINISHED &&
        h.state !== State.START_GATE
      ) {
        h.bump((dx ? Math.sign(dx) : this.net.id > p.id ? 1 : -1) * dt * 16)
        if (time - this.bumpTime > 0.6) {
          this.audio.cue('knock')
          this.bumpTime = time
        }
      }
    }
  }
  render(focus: Pose, dt: number, time: number, follow: string, camera: T.Camera, view: View) {
    const room = this.net.room
    if (!room) return
    for (const [id, r] of this.map) {
      const pose = r.pose
      if (!pose) continue
      const range = Math.hypot(focus.px - pose.px, focus.py - pose.py, focus.pz - pose.pz)
      const spray = range < 100 && [State.PRESS, State.GRIND, State.GROUNDED].includes(pose.state)
      // Positional audio, labels and soft bumps still work behind the camera.
      if (spray && 1 - range / 45 > this.volume && id !== follow) {
        this.volume = 1 - range / 45
        this.rail = pose.state === State.GRIND
      }
      // Include detached board paths, spray and the projected ground shadow.
      this.bounds.min.set(pose.px - 4, pose.ground - 2, -pose.pz - 4)
      this.bounds.max.set(pose.px + 4, pose.py + 5, -pose.pz + 4)
      if (id !== follow && (range >= 210 || !view.intersects(this.bounds))) {
        r.model.hide()
        continue
      }
      const ghost = room.options.interaction === 'Ghost'
      const cameraDistance = Math.hypot(
        camera.position.x - pose.px,
        camera.position.y - pose.py - 1,
        camera.position.z + pose.pz,
      )
      r.model.update(
        pose,
        dt,
        time,
        ghost && id !== follow ? clamp(Math.min(range, cameraDistance) / 1.6, 0.1, 1) : 1,
      )
      const latest = this.net.buffers.get(id)?.at(-1)
      if (spray && latest && view.camera.intersectsBox(this.bounds))
        this.effects.spray(pose, latest.surf, dt * 118)
    }
  }
  labels(camera: T.Camera, h: Hull, follow: string) {
    const room = this.net.room
    if (!room) return
    const ranks = order(room),
      origin = this.map.get(follow)?.pose || h
    let ahead = 0,
      behind = 0
    for (const [id, r] of this.map) {
      const p = r.pose,
        tag = r.tag
      if (!p || id === follow) {
        tag.hidden = true
        continue
      }
      const point = new T.Vector3(p.px, p.py + 2.45, -p.pz),
        close = point.distanceTo(camera.position)
      point.project(camera)
      const dz = p.pz - origin.pz,
        rank = ranks.findIndex((v) => v.id === id)
      const visible =
        point.z < 1 &&
        point.z > 0 &&
        Math.abs(point.x) < 0.87 &&
        Math.abs(point.y) < 0.86 &&
        Math.abs(dz) < 110
      tag.hidden = close < 1.5
      tag.textContent =
        (visible ? '' : dz >= 0 ? '▲ ' : '▼ ') +
        (rank + 1) +
        '  ' +
        (ranks[rank]?.name || '') +
        (visible ? '' : ' · ' + Math.round(Math.abs(dz)) + ' m')
      tag.classList.toggle('edge', !visible)
      tag.style.left = visible ? (point.x * 0.5 + 0.5) * 100 + '%' : '50%'
      tag.style.top = visible
        ? (1 - point.y) * 50 + '%'
        : dz >= 0
          ? 'calc(6% + ' + ahead++ * 1.95 + 'em)'
          : 'calc(91% - ' + behind++ * 1.95 + 'em)'
    }
  }
}
