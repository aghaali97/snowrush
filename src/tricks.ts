import { clamp, Trick, type Fx } from '../shared/protocol'
import { TAU } from './constants'
export const ubers = [
  ['Heli Drop', 0.81],
  ['Loose Cannon', 0.93],
  ['Inversion', 1.02],
  ['Orbit Whip', 1.07],
  ['Seat Rodeo', 1.14],
  ['Kick Shift', 1.18],
  ['Chromatic Storm', 1.46],
] as const
export const trickNames = [
  '',
  'Indy',
  'Mute',
  'Method',
  'Nose / Tail',
  'Stall',
  'Nose Press',
  'Tail Press',
  'Boardslide',
  'Handplant',
  'Spin',
  'Flip',
  'Cork',
]
export type Cue = Fx | 'flake' | 'landing' | 'jump' | 'rail' | 'uber' | 'knock' | 'sloppy' | 'go' | 'tick'
export class Tricks {
  score = 0
  best = 0
  combo = 0
  grace = 0
  mult = 1
  flakes = 0
  charge = 24
  label = ''
  labelTime = 0
  trickId = Trick.None
  uberId = 0
  uberPhase = 0
  private cycle = 0
  private held = 0
  private turns = [0, 0, 0]
  private late = false
  private degrees = 0
  constructor(readonly cue: (type: Cue, n?: number) => void) {}
  get tier() {
    return this.charge >= 99.9 ? 3 : this.charge >= 67 ? 2 : this.charge >= 34 ? 1 : 0
  }
  power(n: number) {
    this.charge = clamp(this.charge + n, 0, 100)
  }
  say(s: string, t = 1.28) {
    this.label = s
    this.labelTime = t
  }
  add(n: number, name = '') {
    this.combo += n * this.mult
    this.grace = 2
    this.power(n * 0.007)
    if (name) this.say(name)
  }
  tick(dt: number, active: boolean) {
    this.labelTime -= dt
    if (this.uberId) {
      this.uberPhase += dt / ubers[this.uberId - 1][1]
      if (this.uberPhase >= 1) {
        const id = this.uberId
        this.uberId = this.uberPhase = 0
        this.add(id === 7 ? 4200 : 1200 + id * 180, ubers[id - 1][0])
      }
    }
    if (!active && this.grace > 0) {
      this.grace -= dt
      if (this.grace <= 0) this.bank()
    }
  }
  collect(mult: number) {
    if (mult === 1) {
      this.flakes++
      this.add(160, 'Snowflake +160')
      this.power(12)
      this.cue('flake')
    } else {
      this.mult = mult
      this.power(19)
      this.grace = 2
      this.say(mult + '× multiplier')
      this.cue('ring', mult)
    }
  }
  uber(tier: number) {
    if (!tier || this.uberId || !this.tier || tier > this.tier) return
    this.uberId = tier === 3 ? 7 : (tier - 1) * 3 + 1 + (this.cycle++ % 3)
    this.uberPhase = 0
    this.power(-[0, 32, 65, 100][tier])
    this.say(ubers[this.uberId - 1][0], 1.65)
    this.cue(tier === 3 ? 'super' : 'uber')
  }
  hold(id: Trick, dt: number) {
    if (this.uberId) id = Trick.None
    if (this.trickId !== id) {
      this.trickId = id
      this.held = 0
    }
    if (!id) return
    this.held += dt
    const press = id === Trick.NosePress || id === Trick.TailPress
    this.add((press ? 75 : id === Trick.Slide ? 340 : 510) * dt + (this.held === dt && !press ? 65 : 0))
    if (!press || this.labelTime <= 0) this.say(trickNames[id], 0.43)
  }
  spin(axis: number, radians: number, late: boolean) {
    this.turns[axis] += Math.abs(radians)
    if (late) this.late = true
    const units = Math.floor((this.turns[axis] + 0.1) / Math.PI)
    if (units > 0) {
      this.turns[axis] -= Math.PI
      this.degrees += 180
      const text = ['Spin', 'Flip', 'Cork'][axis]
      this.add(
        (axis ? 460 : 290) * (this.late ? 1.5 : 1),
        (this.late ? 'Late ' : '') + text + ' ' + this.degrees + '°',
      )
    }
  }
  land(clean: boolean) {
    if (!clean) {
      this.combo *= 0.68
      this.say('Sloppy · press to save')
    } else if (this.combo > 0) {
      this.add(185, 'Clean landing')
      this.grace = 2
    }
    this.turns = [0, 0, 0]
    this.degrees = 0
    this.late = false
    this.trickId = Trick.None
  }
  bank() {
    const n = Math.round(this.combo)
    if (n) {
      this.best = Math.max(this.best, n)
      this.score += n
      this.cue('bank', n)
      this.say('+' + n.toLocaleString() + ' banked')
    }
    this.clear()
  }
  clear() {
    this.combo = this.grace = this.uberId = this.uberPhase = 0
    this.mult = 1
    this.trickId = Trick.None
    this.turns = [0, 0, 0]
    this.degrees = 0
    this.late = false
  }
}
