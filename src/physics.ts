import { State as S, Trick, clamp, type Snapshot } from '../shared/protocol'
import { MAX_SPEED, STEP, curve, mix, TAU } from './constants'
import { Tricks, type Cue } from './tricks'
import { surfaces } from './surfaces'
import type { Input } from './controls'
import { Course, railAt, type Rail } from './terrain'
import type { Pose } from './riderRig'
const wrap = (n: number) => Math.atan2(Math.sin(n), Math.cos(n))
const approach = (n: number, to: number, r: number) => mix(n, to, 1 - Math.exp(-r * STEP))
export class Hull {
  px = 0
  py = 0
  pz = 0
  vx = 0
  vy = 0
  vz = 0
  yaw = 0
  pitch = 0
  roll = 0
  headingYaw = 0
  angularVelocity = [0, 0, 0]
  state = S.START_GATE
  surf = 0
  lean = 0
  crouch = 0
  ground = 0
  flex = 0
  airtime = 0
  boost = false
  invulnerable = 0
  private modeTime = 0
  private rail?: Rail
  private charge = 0
  private relative = 0
  private lastAxis = -1
  private lastHop = 0
  private gravity = 16
  private stats: number[]
  tricks: Tricks
  constructor(
    public course: Course,
    public start: number,
    public end: number,
    levels: number[],
    private cue: (fx: Cue, n?: number) => void,
    lane = 0,
  ) {
    this.stats = levels.map(curve)
    this.tricks = new Tricks(cue)
    this.pz = start
    this.px = course.center(start) + lane
    this.align()
  }
  private set(state: S) {
    this.modeTime = 0
    this.state = state
  }
  private align() {
    const a = this.course.sample(this.px, this.pz, 0)
    this.py = this.ground = a.h
    this.pitch = a.pitch
    this.roll = a.roll
    this.surf = a.surf.id
    this.vx =
      this.relative =
      this.yaw =
      this.vy =
      this.headingYaw =
      this.lean =
      this.charge =
      this.airtime =
        0
    this.angularVelocity.fill(0)
  }
  get speed() {
    return Math.min(MAX_SPEED, Math.hypot(this.vz, this.vx))
  }
  get progress() {
    return clamp((this.pz - this.start) / (this.end - this.start))
  }
  get height() {
    return Math.max(0, this.py - this.ground)
  }
  pose(): Pose {
    const { px, py, pz, pitch, yaw, roll, state, ground, flex, lean, crouch, speed } = this
    const { trickId, uberId, uberPhase } = this.tricks
    return {
      px,
      py,
      pz,
      pitch,
      yaw,
      roll,
      state,
      ground,
      flex,
      lean,
      crouch,
      speed,
      trickId,
      uberId,
      uberPhase,
      flicker: this.invulnerable > 0,
    }
  }
  snapshot(id: string, t: number): Snapshot {
    const round = (n: number) => Math.round(n * 1000) / 1000
    const { state, surf, progress } = this,
      { score, combo, mult, tier, trickId, uberId, uberPhase } = this.tricks
    return {
      id,
      t,
      state,
      surf,
      progress: Math.round(progress * 1e6) / 1e6,
      score,
      combo: Math.round(combo),
      mult,
      boostTier: tier,
      trickId,
      uberId,
      uberPhase: round(uberPhase),
      px: round(this.px),
      py: round(this.py),
      pz: round(this.pz),
      vx: round(this.vx),
      vy: round(this.vy),
      vz: round(this.vz),
      yaw: round(wrap(this.yaw)),
      pitch: round(wrap(this.pitch)),
      roll: round(wrap(this.roll)),
      lean: round(this.lean),
      crouch: round(this.crouch),
    }
  }
  private launch(v: number, ramp = false) {
    this.set(S.AIR)
    this.airtime = 0
    this.lastAxis = -1
    this.vy = v
    this.py += 0.044
    this.lastHop = 0.28
    this.gravity = ramp ? (this.pz < 2000 ? 12 : 13.3) : this.charge > 0.45 ? 14.7 : 17.4
    this.charge = 0
    this.angularVelocity.fill(0)
    this.cue('jump')
  }
  private bail() {
    this.set(S.BAIL)
    this.vz *= 0.44
    this.vy = 4
    this.vx *= 0.4
    this.tricks.clear()
    this.tricks.say('Bail!', 1.4)
    this.cue('bail')
  }
  private recover() {
    this.px = this.course.center(this.pz) + clamp((this.px - this.course.center(this.pz)) * 0.32, -5, 5)
    this.align()
    this.set(S.GROUNDED)
    this.vz = 8
    this.invulnerable = 1.45
  }
  private plant() {
    this.set(S.HANDPLANT)
    this.vy = 0
    this.angularVelocity.fill(0)
    this.pitch = 0
    this.roll = 0
    this.tricks.add(540, 'Handplant')
    this.tricks.trickId = Trick.Plant
    this.cue('rail')
  }
  private touchdown(input: Input) {
    const s = this.course.sample(this.px, this.pz, this.headingYaw)
    const angle = this.yaw - this.headingYaw
    const yaw = Math.abs(Math.asin(Math.sin(angle))),
      flat = Math.acos(clamp(Math.cos(this.pitch - s.pitch) * Math.cos(this.roll - s.roll), -1, 1))
    const hit = Math.abs(this.vy - s.dz * this.vz - s.dx * this.vx)
    const error =
      (flat * 0.82 +
        yaw * 0.53 +
        Math.max(0, hit - 22) * 0.016 +
        (this.tricks.uberId && this.tricks.uberPhase < 0.8 ? 1.18 : 0)) /
      (this.stats[4] + Math.abs(input.press) * 0.19)
    this.py = this.ground
    this.vy = 0
    this.airtime = 0
    if (error > 1.38) {
      this.bail()
      return
    }
    this.angularVelocity.fill(0)
    this.flex = 1
    this.yaw = this.headingYaw
    this.roll = s.roll
    this.pitch = s.pitch
    this.tricks.land(error < 0.78)
    this.cue('landing', hit)
    if (error >= 0.78) {
      this.set(S.STUMBLE)
      this.vz *= 0.8
      this.cue('sloppy')
    } else this.set(S.GROUNDED)
  }
  private inAir(i: Input) {
    const dt = STEP,
      c = this.course,
      b = this.tricks
    this.airtime += dt
    this.vy -= this.gravity * dt
    this.py += this.vy * dt
    this.relative = clamp(this.relative + i.steer * 4.7 * dt, -14, 14)
    this.vx = approach(this.vx, this.relative + (c.center(this.pz + 1) - c.center(this.pz)) * this.vz, 2.2)
    this.px += this.vx * dt
    this.pz += this.vz * dt
    this.ground = c.height(this.px, this.pz)
    this.headingYaw = -Math.atan2(this.vx, Math.max(3, this.vz))
    const inputs = [-i.steer, -i.vertical, -i.roll],
      angles = [this.yaw, this.pitch, this.roll],
      s = c.sample(this.px, this.pz, this.headingYaw)
    const idle = [this.headingYaw, s.pitch, s.roll]
    for (let axis = 0; axis < 3; axis++) {
      const val = inputs[axis],
        active = Math.abs(val) > 0.11
      const late =
        active &&
        this.airtime > 0.27 &&
        this.lastAxis >= 0 &&
        axis !== this.lastAxis &&
        Math.abs(this.angularVelocity[axis]) < 0.5
      if (active) this.lastAxis = axis
      const rate = (axis === 0 ? 6.8 : 6.1) * this.stats[3] * (late ? 1.65 : 1)
      const torque = (i.stall && !i.grab ? 0.18 : 1) * val * rate
      this.angularVelocity[axis] = approach(this.angularVelocity[axis], torque, late ? 95 : active ? 18 : 24)
      const delta = this.angularVelocity[axis] * dt
      angles[axis] = wrap(angles[axis] + delta)
      if (Math.abs(delta) > 0.001) b.spin(axis, delta, late)
      if (!active && !i.stall && this.vy < 2) {
        let diff = wrap(idle[axis] - angles[axis])
        if (!axis) diff = Math.asin(Math.sin(diff))
        if (Math.abs(diff) < 1.32) angles[axis] += diff * dt * 8
      }
    }
    ;[this.yaw, this.pitch, this.roll] = angles
    if (i.uber) b.uber(i.uber === 4 ? b.tier : i.uber)
    b.hold(
      i.grab
        ? i.stall
          ? Trick.Stall
          : i.vertical > 0.3
            ? Trick.NoseTail
            : i.steer < -0.2
              ? Trick.Mute
              : i.steer > 0.2
                ? Trick.Method
                : Trick.Indy
        : i.stall
          ? Trick.Stall
          : Trick.None,
      dt,
    )
    if (c.cave(this.pz) && this.py > c.base(this.pz) + 8.3) {
      this.py = c.base(this.pz) + 8.3
      this.vy = Math.min(-1, this.vy)
    }
    if (this.lastHop <= 0 && this.snap(i)) return
    if (this.py <= this.ground) this.touchdown(i)
  }
  private snap(i: Input) {
    for (const r of this.course.rails) {
      if (this.pz < r.start - 0.3 || this.pz >= r.end - 0.3) continue
      const a = railAt(r, this.pz),
        dy = this.py - a.y
      if (Math.abs(this.px - a.x) > 1.22 || dy > 1.05 || dy < -1.28 || this.vy > 1.4 || this.tricks.uberId)
        continue
      this.rail = r
      this.set(S.GRIND)
      this.airtime = 0
      this.vy = 0
      this.py = mix(this.py, a.y, 0.39)
      this.tricks.add(130, 'Boardslide')
      this.cue('rail')
      if (i.plant) this.plant()
      return true
    }
    return false
  }
  private ride(i: Input) {
    const dt = STEP,
      c = this.course,
      b = this.tricks,
      r = this.rail!
    this.pz += this.vz * dt
    const a = railAt(r, this.pz),
      future = railAt(r, this.pz + 0.2)
    this.px = approach(this.px, a.x, 24)
    this.py = this.modeTime < 0.14 ? approach(this.py, a.y, 29) : a.y
    this.vx = (future.x - a.x) * 5 * this.vz
    this.vz = clamp(this.vz + dt * (0.81 - 0.29 * surfaces[r.surf].friction), 8, MAX_SPEED)
    this.relative = 0
    this.ground = c.height(this.px, this.pz)
    this.surf = r.surf
    this.pitch = Math.atan((future.y - a.y) * 5)
    this.yaw = approach(this.yaw, 0.89, 18)
    this.roll = this.lean * 0.38
    b.hold(Trick.Slide, dt)
    if (i.plant || ((i.grab || i.stall) && r.end - this.pz < 1.8)) {
      this.plant()
      return
    }
    if (i.release || this.pz >= r.end) {
      this.yaw = 0
      this.launch(i.release ? 7.6 : 1.3)
      this.relative = i.steer * 5
    }
  }
  private onSnow(i: Input) {
    const dt = STEP,
      c = this.course,
      b = this.tricks
    const s = c.sample(this.px, this.pz, this.headingYaw),
      surface = s.surf
    const stumble = this.state === S.STUMBLE
    if (stumble && (i.press || this.modeTime > 0.74)) {
      this.set(S.GROUNDED)
      if (i.press) b.say('Recovered!')
    }
    if (!stumble) this.state = i.press ? S.PRESS : S.GROUNDED
    const grade = -s.dz / Math.sqrt(1 + s.dx * s.dx + s.dz * s.dz)
    const [acc, speed, edge] = this.stats
    const dx = this.px - c.center(this.pz),
      w = c.width(this.pz)
    const cap = this.boost
      ? MAX_SPEED
      : Math.min(
          MAX_SPEED,
          21.7 + 8.6 * speed + (this.px - c.center(this.pz) > 15 ? 2.42 * c.split(this.pz) : 0),
        )
    const shortcut = dx > 15 ? c.split(this.pz) : 0
    const thrust =
      (3.44 + Math.max(0, i.vertical) * 2.22) * acc + grade * 9.81 + shortcut * 2.24 + (this.boost ? 14 : 0)
    const drag =
      0.00675 * surface.drag * this.vz * this.vz +
      surface.friction +
      Math.max(0, -i.vertical) * 12 +
      (stumble ? 5 : 0)
    const v = clamp(this.speed + (thrust - drag) * dt, 5, Math.max(cap, this.speed - 3.3 * dt))
    const slope = c.center(this.pz + 1) - c.center(this.pz)

    const steer = i.steer * (stumble ? 0.38 : 1)
    const target =
      steer * (v * 0.46 + 3.4) * edge - s.dx * 2.5 - (Math.abs(dx) > w - 3 ? Math.sign(dx) * 9 : 0)
    this.relative = approach(this.relative, target, 4.5 * s.grip * edge)
    this.vx = clamp(this.relative + slope * v, -v * 0.76, v * 0.76)
    this.vz = Math.sqrt(Math.max(5, v * v - this.vx * this.vx))
    this.headingYaw = -Math.atan2(this.vx, this.vz)
    this.pz += this.vz * dt
    this.px += this.vx * dt
    const prev = this.py
    this.ground = this.py = c.height(this.px, this.pz)
    this.surf = surface.id
    if (i.press) {
      const balance = i.press > 0 ? s.tail : s.nose
      this.py += clamp((balance - s.h) * 0.21, 0, 0.14)
    }
    this.yaw = approach(this.yaw, this.headingYaw, 12)
    this.pitch = approach(this.pitch, s.pitch - i.press * 0.22, 18)
    this.roll = approach(this.roll, s.roll - this.lean * 0.31, 17)
    this.flex = Math.max(this.flex, clamp(Math.abs(s.nose + s.tail + s.left + s.right - 4 * s.h) * 1.8))
    b.hold(i.press > 0 ? Trick.NosePress : i.press < 0 ? Trick.TailPress : Trick.None, dt)
    const ramp = c.ramp(this.px, this.pz) > 2.9 && this.pz % 100 > 67.85
    const lip = Math.abs(dx) > w * 0.79 && c.pipe(this.pz) > 0.35
    if (!stumble) {
      if (i.plant && (lip || ramp)) {
        this.plant()
        return
      }
      if ((ramp || i.release) && this.lastHop <= 0) {
        const up = (this.py - prev) / dt
        this.vx = clamp(this.vx - s.dx * 1.35, -18, 18)
        this.launch(
          ramp ? 6.6 + this.charge * 2.83 : 5.35 + this.charge * 4.28 + clamp(up * 0.64, -5, 3.8),
          ramp,
        )
      } else if (this.lastHop <= 0) this.snap(i)
    }
  }
  step(i: Input, go: boolean) {
    const dt = STEP,
      c = this.course,
      b = this.tricks
    if (this.state === S.FINISHED) return
    this.modeTime += dt
    this.invulnerable -= dt
    this.lastHop -= dt
    this.flex *= 0.967
    this.lean = approach(this.lean, i.steer, 10)
    this.charge = clamp(this.charge + (i.jump ? dt * 1.76 : -dt * 2.1))
    this.crouch = approach(this.crouch, Math.max(this.charge, i.vertical * 0.45), 12)
    if (this.state === S.START_GATE) {
      if (!go) return
      this.set(S.GROUNDED)
      this.vz = 5
    }
    this.boost = i.boost && b.charge > 0.2 && this.state !== S.BAIL
    if (this.boost) b.power(-dt * 14)
    else if (this.state === S.GROUNDED) b.power(dt * 0.84)
    b.tick(
      dt,
      this.state === S.GRIND || this.state === S.AIR || this.state === S.PRESS || this.state === S.HANDPLANT,
    )
    if (this.state === S.BAIL) {
      this.pz += this.vz * dt
      this.vy -= 22 * dt
      this.py += this.vy * dt
      this.ground = c.height(this.px, this.pz)
      if (this.py < this.ground + 0.5) {
        this.py = this.ground + 0.5
        this.vy = Math.abs(this.vy) * 0.36
      }
      this.roll += dt * 8
      this.pitch += dt * 4
      this.yaw += dt * 3
      if (this.modeTime > 1.4) this.recover()
    } else if (this.state === S.HANDPLANT) {
      if (this.modeTime > 0.56) {
        this.yaw = 0
        this.pitch = this.roll = 0
        this.launch(9.35, true)
      }
    } else if (this.state === S.AIR) this.inAir(i)
    else if (this.state === S.GRIND) this.ride(i)
    else this.onSnow(i)
    if (
      !Number.isFinite(
        this.px + this.py + this.pz + this.vx + this.vz + this.vy + this.yaw + this.roll + this.pitch,
      )
    ) {
      this.pz = Number.isFinite(this.pz) ? clamp(this.pz, this.start, this.end) : this.start
      this.px = c.center(this.pz)
      this.recover()
    }
    const dx = this.px - c.center(this.pz),
      width = c.width(this.pz)
    if (Math.abs(dx) > width) {
      this.px = c.center(this.pz) + width * Math.sign(dx)
      this.relative = -Math.sign(dx) * 7
      this.vx = this.relative
    }
    if (this.invulnerable <= 0 && this.state !== S.BAIL) {
      for (const h of c.hazards)
        if (
          Math.abs(h.z - this.pz) < h.r &&
          Math.abs(h.x - this.px) < h.r + 0.27 &&
          this.py < h.y + h.r * 2
        ) {
          if (Math.abs(h.x - this.px) < h.r * 0.68 && this.speed > 13.8 * this.stats[5]) this.bail()
          else {
            this.relative = (this.px > h.x ? 1 : -1) * 8
            this.set(S.STUMBLE)
            this.invulnerable = 0.72
            this.cue('knock')
            this.py = c.height(this.px, this.pz)
          }
          break
        }
      for (const p of c.items)
        if (
          !p.taken &&
          Math.abs(this.pz - p.z) < 1.72 &&
          Math.hypot(this.px - p.x, this.py + 0.98 - p.y) < (p.mult === 1 ? 2.05 : 2.85)
        ) {
          p.taken = true
          b.collect(p.mult)
        }
    }
    if (this.pz >= this.end) {
      this.pz = this.end
      this.set(S.FINISHED)
      b.bank()
      this.cue('finish')
    }
  }
  bump(x: number) {
    this.relative = clamp(this.relative + x, -14, 14)
  }
}
