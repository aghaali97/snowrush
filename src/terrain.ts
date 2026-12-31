import { PEAK, LENGTH, SEED, clamp, Surface } from '../shared/protocol'
import { peaks, peakAt, ease, rng, mix } from './constants'
import { surfaces } from './surfaces'
import { NoiseField } from './noise'
export type Rail = {
  start: number
  end: number
  x0: number
  x1: number
  y0: number
  y1: number
  bend: number
  kind: number
  surf: number
}
export type Pickup = { x: number; y: number; z: number; mult: number; taken: boolean }
export type Hazard = { x: number; y: number; z: number; r: number; kind: number }
export const ringColors: Record<number, number> = { 2: 0xffbb11, 3: 0x008dff, 5: 0xddeeff, 10: 0x13172b }
export function railAt(r: Rail, z: number) {
  const u = clamp((z - r.start) / (r.end - r.start))
  return {
    x: mix(r.x0, r.x1, u) + r.bend * Math.sin(u * Math.PI),
    y: mix(r.y0, r.y1, u) + 0.32 * Math.sin(u * Math.PI),
  }
}
export class Course {
  rails: Rail[] = []
  items: Pickup[] = []
  hazards: Hazard[] = []
  private keys: number[] = []
  readonly drifts: NoiseField
  constructor(readonly seed = SEED) {
    this.drifts = new NoiseField(seed ^ 0x95a7)
    const rand = rng(seed)
    for (let i = 0; i < 36; i++) this.keys.push(i === 0 ? 0 : (rand() - 0.5) * 79)
    for (let i = 0; i < 60; i++) {
      const z = i * 100,
        side = i % 2 ? 1 : -1,
        start = z + 26,
        end = start + 23 + rand() * 12,
        kind = i % 5
      const lane = side * (kind === 4 ? 6 : 9 + rand() * 7),
        x0 = this.center(start) + lane,
        x1 = this.center(end) + lane + rand() * 4 - 2
      const h = kind === 4 ? 3.7 : kind === 3 ? 0.86 : 0.72
      const surf = [8, 9, 8, 6, 8][kind] * 3 + (i % 3)
      this.rails.push({
        start,
        end,
        x0,
        x1,
        y0: this.height(x0, start) + h,
        y1: this.height(x1, end) + h,
        bend: kind === 1 ? 0 : rand() * 2 - 1,
        kind,
        surf,
      })
      // Anchor high pickups to the nominal flight path from the lip.
      const flightY = (s: number) => {
        const lip = z + 68,
          t = (s - lip) / (z === 0 ? 24 : 27)
        const y =
          this.height(this.center(lip) + this.rampLane(s), lip) +
          6.6 * t -
          (lip < 2000 ? 6 : 6.65) * t * t +
          1.07
        return this.cave(s) ? Math.min(this.base(s) + 8.55, y) : y
      }
      for (const dz of [37, 77]) {
        const s = z + dz
        const arch = this.cave(s) && i % 2 === 1 && dz === 77
        const air = i % 2 === 0 && dz === 77
        const x =
          this.center(s) +
          (dz === 37 && i % 5 === 0
            ? 0
            : air || arch
              ? this.rampLane(s)
              : dz === 37 && i % 3 === 0
                ? railAt(this.rails[i], s).x - this.center(s)
                : side * (dz === 37 ? -1 : 1) * (4 + rand() * 16))
        this.items.push({
          x,
          y: arch || air ? flightY(s) : this.height(x, s) + 1.42,
          z: s,
          mult: 1,
          taken: false,
        })
      }
      if (i % 2 === 0 || i % 5 === 1) {
        const s = z + 84,
          x = this.center(s) + (i % 2 ? side * 13 : this.rampLane(s))
        this.items.push({
          x,
          y: i % 2 ? this.height(x, s) + 2.5 : flightY(s),
          z: s,
          mult: [2, 3, 2, 5, 3, 10, 2][i % 7],
          taken: false,
        })
      }
      for (let j = 0; j < 5; j++) {
        const s = z + 20 + rand() * 74,
          x = this.center(s) + (j % 2 ? 1 : -1) * this.width(s) * (0.69 + rand() * 0.31)
        if (this.cave(s) || s % 2000 > 1970) continue
        this.hazards.push({
          x,
          y: this.height(x, s),
          z: s,
          r: 0.65 + rand() * 0.65,
          kind: s > 4100 ? 2 : j % 3 ? 0 : 1,
        })
      }
    }
  }
  reset() {
    for (const i of this.items) i.taken = false
  }
  center(z: number) {
    const t = clamp(z / 200, 0, 32),
      i = Math.floor(t),
      u = t - i,
      k = this.keys
    const a = k[Math.max(0, i - 1)],
      b = k[i],
      c = k[i + 1],
      d = k[i + 2]
    return (
      0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (-a + 3 * b - 3 * c + d) * u * u * u)
    )
  }
  cave(z: number) {
    return z >= 2600 && z <= 3100
  }
  width(z: number) {
    return 29 + 6 * Math.sin(z * 0.009) + 5 * Math.cos(z * 0.021) + peakAt(z) * 2
  }
  rampLane(z: number) {
    return [0, 12, -9, 5, -14, 0][Math.max(0, Math.floor(z / 100)) % 6]
  }
  ramp(x: number, z: number) {
    const u = z % 100,
      dx = Math.abs(x - this.center(z) - this.rampLane(z))
    return z > 0 && z % PEAK < 1950 && u > 52 && u < 76 && dx < 6
      ? (1 - ease(4, 6, dx)) * Math.pow(clamp((u - 52) / 17), 2) * (1 - ease(69, 76, u)) * 3.85
      : 0
  }
  base(z: number) {
    const k = peakAt(z),
      u = z - k * PEAK
    const offset = k === 0 ? 0 : k === 1 ? -640 : -1150
    const grade = peaks[k].grade
    const start = z < 0 ? z * 0.055 : u < 25 ? u * (0.055 + ((0.32 - 0.055) * u) / 50) : 0.32 * u - 3.3125
    return (
      (k === 0 ? -start : offset - u * grade + 3.3125) +
      ease(10, 80, z) * (3.7 * Math.sin(z * 0.021) + 1.12 * Math.sin(z * 0.055) - 3 * Math.sin(z * 0.008))
    )
  }
  split(z: number) {
    return ease(74, 115, z % 400) * ease(290, 237, z % 400)
  }
  pipe(z: number) {
    const u = z % 600
    return ease(210, 265, u) * ease(470, 430, u)
  }
  height(x: number, z: number) {
    const dx = x - this.center(z),
      w = this.width(z),
      d = Math.abs(dx)
    const bank = clamp(d - w * 0.62, 0, w * 0.39)
    const lip = bank * bank * (0.016 + 0.055 * this.pipe(z))
    const split = this.split(z)
    const shoulder =
      split * (3.5 * ease(5, 0, Math.abs(dx - 11)) - 3 * ease(13, 20, dx) + 2 * ease(5, 0, Math.abs(dx + 13)))
    // Shape longer, deeper drifts off the groomed line. All five contact points
    // and the render mesh evaluate this same field in world space.
    const exposed = ease(5, 20, d)
    const snow =
      this.drifts.sample(x * 0.041 + z * 0.009, z * 0.024) * (0.64 + exposed * 0.55) +
      this.drifts.sample(x * 0.098 - z * 0.038, z * 0.064 + 24) * (0.2 + exposed * 0.17) +
      this.drifts.sample(x * 0.18 + z * 0.07, z * 0.12 - 17) * (0.045 + exposed * 0.05)
    return this.base(z) + ease(3, 35, z) * (snow + shoulder) + lip + this.ramp(x, z)
  }
  surface(x: number, z: number) {
    const dx = x - this.center(z),
      d = Math.abs(dx),
      k = peakAt(z),
      u = Math.floor(Math.max(z, 0) / 48)
    let b = Surface.Packed
    if (this.ramp(x, z) > 0.25) b = Surface.Hardpack
    else if (d > this.width(z) * 0.73) b = k === 2 ? Surface.Concrete : u % 4 ? Surface.Deep : Surface.Rock
    else if (dx > 15 && this.split(z) > 0.32) b = Surface.Hardpack
    else if (d > 9 && this.drifts.sample(x * 0.075, z * 0.018 + 71) > 0.08)
      b = k === 2 ? Surface.Concrete : Surface.Crust
    else if ((this.cave(z) && dx < 4) || u % 11 === 7) b = Surface.Ice
    else if (k === 2 && u % 5 === 0) b = Surface.Slush
    else if (u % 4 === 2) b = Surface.Hardpack
    else if (d > 7 && dx < 0) b = Surface.Deep
    const c = this.cave(z) ? 2 : (Math.floor(Math.max(0, z) / 75) + (d > 6 ? 1 : 0)) % 3
    return surfaces[b * 3 + c]
  }
  sample(x: number, z: number, yaw: number) {
    const f = Math.cos(yaw),
      s = -Math.sin(yaw)
    const h = this.height(x, z),
      nose = this.height(x + s * 0.79, z + f * 0.79),
      tail = this.height(x - s * 0.79, z - f * 0.79)
    const left = this.height(x - f * 0.26, z + s * 0.26),
      right = this.height(x + f * 0.26, z - s * 0.26)
    const along = (nose - tail) / 1.58,
      cross = (right - left) / 0.52
    const dz = along * f - cross * s,
      dx = along * s + cross * f
    const center = this.surface(x, z),
      a = this.surface(x + s * 0.79, z + f * 0.79),
      b = this.surface(x - s * 0.79, z - f * 0.79)
    const l = this.surface(x - f * 0.26, z + s * 0.26),
      r = this.surface(x + f * 0.26, z - s * 0.26)
    return {
      h,
      nose,
      tail,
      left,
      right,
      dz,
      dx,
      pitch: Math.atan(along),
      roll: Math.atan(cross),
      surf: center,
      grip: (center.grip * 2 + a.grip + b.grip + l.grip + r.grip) / 6,
    }
  }
  safe(z: number) {
    const s = clamp(z, 0, LENGTH)
    return { x: this.center(s), y: this.height(this.center(s), s), z: s }
  }
}
