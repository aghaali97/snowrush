import { State, Surface, clamp } from '../shared/protocol'
import type { Hull } from './physics'
import type { Cue } from './tricks'
import { surfaces } from './surfaces'
import { peakAt, rng } from './constants'
import { NoiseField } from './noise'
export const radios = ['Radio BIG', 'Ambience only', 'Music only', 'Muted']
type Voice = { source: AudioScheduledSourceNode; gain: GainNode }
type Loop = { g: GainNode; f: BiquadFilterNode; source: AudioBufferSourceNode }

// Two independent stereo beds. Slow turbulent air has a warmer spectrum,
// while brief overlapping bursts mimic groups of crystals breaking under the edge.
function noiseBeds(a: AudioContext) {
  const random = rng(73901)
  const wind = a.createBuffer(2, Math.floor(a.sampleRate * 4.7), a.sampleRate)
  const crunch = a.createBuffer(2, Math.floor(a.sampleRate * 2.9), a.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const air = wind.getChannelData(ch)
    let low = 0,
      mid = 0,
      dc = 0
    const slowPole = 1 - Math.exp(-1350 / a.sampleRate)
    const fastPole = 1 - Math.exp(-9000 / a.sampleRate)
    const dcPole = 1 - Math.exp(-265 / a.sampleRate)
    for (let i = 0; i < air.length; i++) {
      const v = random() * 2 - 1
      low += (v - low) * slowPole
      mid += (v - mid) * fastPole
      dc += (low - dc) * dcPole
      const fade = Math.min(1, i / 384, (air.length - 1 - i) / 384)
      air[i] = ((low - dc) * 1.74 + mid * 0.32 + 0.061 * v) * fade
    }
    const snow = crunch.getChannelData(ch)
    for (let k = 0; k < 525; k++) {
      const start = Math.floor(random() * snow.length)
      const span = Math.floor((0.003 + random() ** 2 * 0.028) * a.sampleRate)
      const level = 0.12 + 0.68 * random() ** 2
      for (let j = 0; j < span; j++) {
        const u = j / span
        const envelope = Math.min(1, u * 26) * (1 - u) ** 3
        snow[(start + j) % snow.length] += (random() * 2 - 1) * envelope * level
      }
    }
  }
  return { wind, crunch }
}

export class Sound {
  mode = 0
  private a?: AudioContext
  private noise!: AudioBuffer
  private music!: GainNode
  private fx!: GainNode
  private high!: BiquadFilterNode
  private low!: BiquadFilterNode
  private stems: GainNode[] = []
  private wind!: Loop
  private gusts = new NoiseField(7864)
  private crosswind!: Loop
  private snow!: Loop
  private crunch!: Loop
  private rival!: Loop
  private voices: Voice[] = []
  private counter = 0
  private next = 0
  private tick = 0
  private peak = 0
  private active = false
  private crackle = 0
  unlock() {
    if (this.a) {
      void this.a.resume().catch(() => {})
      return
    }
    const Ctx = window.AudioContext || (window as any).webkitAudioContext
    if (!Ctx) return
    const a: AudioContext = (this.a = new Ctx())
    void a.resume().catch(() => {})
    const master = a.createGain()
    master.gain.value = 0.56
    master.connect(a.destination)
    this.music = a.createGain()
    this.fx = a.createGain()
    this.music.connect(master)
    this.fx.connect(master)
    this.high = a.createBiquadFilter()
    this.high.type = 'highpass'
    this.low = a.createBiquadFilter()
    this.low.connect(this.high)
    this.high.connect(this.music)
    for (let i = 0; i < 4; i++) {
      const g = a.createGain()
      g.gain.value = 0
      g.connect(this.low)
      this.stems.push(g)
    }
    this.noise = a.createBuffer(1, a.sampleRate * 2, a.sampleRate)
    const arr = this.noise.getChannelData(0)
    for (let i = 0; i < arr.length; i++) arr[i] = Math.random() * 2 - 1
    const { wind, crunch } = noiseBeds(a)
    const loop = (type: BiquadFilterType, buffer = this.noise, offset = 0) => {
      const source = a.createBufferSource()
      source.buffer = buffer
      source.loop = true
      const f = a.createBiquadFilter(),
        g = a.createGain()
      g.gain.value = 0
      f.type = type
      source.connect(f)
      f.connect(g)
      g.connect(this.fx)
      source.start(0, offset)
      return { f, g, source }
    }
    this.wind = loop('lowpass', wind)
    this.crosswind = loop('bandpass', wind, 1.61)
    this.crosswind.f.Q.value = 1.75
    this.snow = loop('bandpass')
    this.crunch = loop('bandpass', crunch)
    this.rival = loop('bandpass', this.noise, 0.71)
    this.apply()
  }
  apply() {
    if (!this.a) return
    this.music.gain.setTargetAtTime(this.mode % 2 === 0 && this.active ? 0.54 : 0, this.a.currentTime, 0.055)
    this.fx.gain.setTargetAtTime(this.mode <= 1 ? 0.8 : 0, this.a.currentTime, 0.035)
  }
  suspend() {
    if (this.a) void this.a.suspend().catch(() => {})
  }
  dispose() {
    if (this.a) void this.a.close().catch(() => {})
  }
  private note(
    f: number,
    to: number,
    d: number,
    amp: number,
    w: OscillatorType | 'noise' = 'sine',
    delay = 0,
    bus = this.fx,
  ) {
    const a = this.a
    if (!a || a.state !== 'running' || amp < 0.001) return
    const at = a.currentTime + delay,
      g = a.createGain()
    let s: AudioScheduledSourceNode
    if (w === 'noise') {
      const n = a.createBufferSource()
      n.buffer = this.noise
      n.playbackRate.value = f
      n.playbackRate.exponentialRampToValueAtTime(to, at + d)
      s = n
    } else {
      const o = a.createOscillator()
      o.type = w
      o.frequency.setValueAtTime(f, at)
      o.frequency.exponentialRampToValueAtTime(to, at + d)
      s = o
    }
    const j = this.counter++ % 24,
      prev = this.voices[j]
    if (prev) {
      prev.source.stop()
      prev.source.disconnect()
      prev.gain.disconnect()
    }
    g.gain.setValueAtTime(0, at)
    g.gain.linearRampToValueAtTime(amp, at + 0.008)
    g.gain.exponentialRampToValueAtTime(0.0001, at + d)
    s.connect(g)
    g.connect(bus)
    s.start(at)
    s.stop(at + d + 0.02)
    s.onended = () => {
      s.disconnect()
      g.disconnect()
    }
    this.voices[j] = { source: s, gain: g }
  }
  cue(fx: Cue, n = 1, volume = 1) {
    if (!this.a || this.mode > 1) return
    if (fx === 'tick' || fx === 'go')
      this.note(
        fx === 'tick' ? 520 : 1040,
        fx === 'tick' ? 520 : 1040,
        fx === 'tick' ? 0.16 : 0.51,
        0.26 * volume,
        'triangle',
      )
    else if (['landing', 'bail', 'knock', 'sloppy', 'jump', 'rail'].includes(fx)) {
      const a = volume * (fx === 'landing' ? clamp(n / 18, 0.18, 1) : fx === 'bail' ? 1 : 0.42)
      this.note(fx === 'rail' ? 870 : 128, fx === 'rail' ? 310 : 38, 0.23, 0.54 * a, 'sine')
      this.note(0.67, 0.15, 0.22, 0.19 * a, 'noise')
    } else {
      const base =
        fx === 'flake' ? 1130 : fx === 'finish' ? 288 : fx === 'ring' ? 758 : fx === 'bank' ? 640 : 325
      const steps = fx === 'finish' ? [1, 1.5, 2, 2.5] : fx === 'super' ? [1, 1.5, 2, 3, 4] : [1, 1.5]
      steps.forEach((r, i) =>
        this.note(
          base * r,
          base * r * 1.01,
          fx === 'finish' ? 0.72 : 0.24,
          volume * 0.16,
          fx === 'finish' ? 'sawtooth' : 'sine',
          i * 0.075,
        ),
      )
    }
  }
  private beat(k: number, delay: number) {
    const b = k % 16,
      bar = Math.floor(k / 16) % 4,
      root = [55, 65.406, 49, 73.416][bar]
    const tone = (f: number, to: number, d: number, v: number, w: OscillatorType | 'noise', stem: number) =>
      this.note(f, to, d, v, w, delay, this.stems[stem])
    if (b % 4 === 0 || b === 7 || (this.peak === 1 && b === 10)) tone(175, 38, 0.24, 0.76, 'sine', 0)
    if (b === 4 || b === 12 || (this.peak === 1 && b === 15)) {
      tone(0.9, 0.38, 0.16, 0.26, 'noise', 0)
      tone(240, 148, 0.11, 0.21, 'triangle', 0)
    }
    if (b % 2 || this.peak === 1) tone(1.7, 1.16, 0.05, 0.076, 'noise', 0)
    if ([0, 3, 6, 8, 10, 14].includes(b)) {
      const f = root * (b === 6 ? 2 : 1)
      tone(f, f * 0.996, 0.27, 0.51, 'triangle', 1)
      tone(f * 2, f * 2, 0.17, 0.116, 'sawtooth', 1)
    }
    const f = root * [4, 6, 8, 9, 12, 8, 6, 4][(Math.floor(b / 2) + bar) % 8]
    if (b % 2 === 0) tone(f, f, 0.25, 0.18, this.peak === 0 ? 'square' : 'triangle', 2)
    if (b % 4 === 2 && this.peak === 2) tone(f * 1.5, f * 1.5, 0.32, 0.18, 'sine', 2)
    if (b % 4 === 0) {
      tone(root * 2, root * 2, 0.83, 0.32, 'sine', 3)
      tone(root * 3, root * 3, 0.69, 0.18, 'sine', 3)
    }
  }
  update(h: Hull | undefined, playing: boolean, rival = 0, rail = false) {
    const a = this.a
    if (!a || a.state !== 'running') return
    if (this.active !== playing) {
      this.active = playing
      this.apply()
    }
    const t = a.currentTime,
      set = (v: AudioParam, to: number, tau = 0.09) => v.setTargetAtTime(to, t, tau)
    const riding = playing && h && h.state !== State.FINISHED
    const speed = riding ? clamp(h.speed / 33) : 0
    const s = surfaces[h?.surf || 0],
      cave = h?.course.cave(h.pz),
      flight = h?.state === State.AIR
    this.peak = peakAt(h?.pz || 0)
    const lift = flight ? clamp(h.height / 8 + h.airtime * 0.32) : 0
    const gust = this.gusts.sample(t * 0.47, 7.15) * 0.69 + this.gusts.sample(t * 2.7, 11) * 0.31
    const air = riding ? (0.77 + gust * 0.32 + lift * 0.29) * (cave ? 0.38 : 1 - this.peak * 0.1) : 0
    set(this.wind.f.frequency, 310 + speed * 1150 + gust * 210)
    set(this.wind.g.gain, air * (0.116 + speed * 0.324))
    set(this.wind.source.playbackRate, 0.74 + 0.47 * speed + gust * 0.1)
    set(this.crosswind.f.frequency, 660 + 1420 * speed + 340 * gust)
    set(this.crosswind.g.gain, air * (0.045 + speed * 0.26 + lift * 0.22 + (h?.boost ? 0.18 : 0)))

    const contact = !flight && h?.state !== State.HANDPLANT && h?.state !== State.BAIL
    const edge = Math.abs(h?.lean || 0)
    const load = contact ? speed * (0.74 + edge * 0.91 + (h?.state === State.PRESS ? 0.18 : 0)) : 0
    // Sample by position so the rider hears the same patches on repeat runs.
    const grain = h ? h.course.drifts.sample(h.px * 0.65, h.pz * 0.59) : 0
    const powder = s.spray === 'powder',
      ice = s.base === Surface.Ice
    set(this.snow.f.frequency, s.hz * (1 + grain * 0.13) + speed * 510, 0.04)
    set(this.snow.f.Q, ice ? 2.2 + edge : 0.78, 0.045)
    set(this.snow.g.gain, s.volume * load * (powder ? 0.78 : 1) * (1 + grain * 0.19), 0.03)
    set(this.crunch.source.playbackRate, 0.49 + speed * 0.72 + grain * 0.085 + edge * 0.17, 0.04)
    set(this.crunch.f.frequency, (powder ? 615 : s.hz * 0.72) * (0.8 + speed * 0.5 + grain * 0.13), 0.04)
    set(this.crunch.g.gain, load * s.volume * (powder ? 2.24 : ice ? 0.54 : 1.04) * (1 + grain * 0.35), 0.025)
    set(this.rival.g.gain, playing ? rival * 0.15 : 0)
    set(this.rival.f.frequency, rail ? 5100 : 1460)
    if (h?.state === State.GRIND && t > this.crackle && playing) {
      this.note(1.7, 1, 0.034, 0.11, 'noise')
      this.crackle = t + 0.042 + Math.random() * 0.09
    }
    set(this.low.frequency, (cave ? 1450 : 15900) * (1 - lift * 0.934), flight ? 0.09 : 0.018)
    set(this.high.frequency, 26 + lift * 540, flight ? 0.1 : 0.014)
    const mix = cave
      ? [0.12, 0.25, 0.07, 1]
      : [
          [0.94, 0.95, 0.42, 0.1],
          [1.12, 1, 0.36, 0.06],
          [0.87, 0.82, 1, 0.14],
        ][this.peak]
    this.stems.forEach((g, i) => set(g.gain, mix[i], 0.37))
    if (!playing || this.mode % 2) return
    if (this.next < t) this.next = t
    while (this.next < t + 0.11) {
      this.beat(this.tick++, this.next - t)
      this.next += 15 / [148, 140, 132][this.peak]
    }
  }
}
