import { clamp } from '../shared/protocol'
export const STEP = 1 / 120,
  MAX_SPEED = 120 / 3.6,
  ELEVATION = 3480,
  CHUNK = 100
export const peaks = [
  { name: 'Summit', number: 3, grade: 0.32, tint: 0xf4faff },
  { name: 'Mid-Mountain', number: 2, grade: 0.255, tint: 0xdef4ff },
  { name: 'Valley', number: 1, grade: 0.2, tint: 0xffffff },
]
export const peakAt = (z: number) => clamp(Math.floor(z / 2000), 0, 2)
export const palette = [
  '#ff551b',
  '#1fe2bf',
  '#ffd427',
  '#37a1ff',
  '#de72ff',
  '#ed2459',
  '#f6fbff',
  '#253757',
]
export const stats = ['Acceleration', 'Speed', 'Edging', 'Spin', 'Stability', 'Toughness']
export const curve = (level: number) => 0.8 + clamp(level, 1, 10) * 0.04
export const TAU = 2 * Math.PI,
  mix = (a: number, b: number, t: number) => a + (b - a) * t
export const ease = (a: number, b: number, x: number) => {
  let u = clamp((x - a) / (b - a))
  return u * u * (3 - 2 * u)
}
export function rng(seed: number) {
  let n = seed | 0
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0
    return n / 4294967296
  }
}
export const fmt = (ms: number) => {
  const t = Math.floor(ms / 10)
  return (
    Math.floor(t / 6000) +
    ':' +
    String(Math.floor(t / 100) % 60).padStart(2, '0') +
    '.' +
    String(t % 100).padStart(2, '0')
  )
}
export const points = (n: number) => Math.round(n).toLocaleString('en-US')
