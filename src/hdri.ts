import { NoiseField } from './noise'
import { ease, mix, TAU } from './constants'
import { clamp } from '../shared/protocol'

// All values are linear radiance. Latitude increases from the nadir (row 0)
// to the zenith, matching Three's equirectangular reflection convention.
const sunLength = Math.hypot(0.104, 0.248, 1)
export const daylight = [0.104 / sunLength, 0.248 / sunLength, -1 / sunLength] as const

// The forward view can be sampled more densely than the complete lighting
// sphere. Its angular bounds cover the downhill camera's widest field of view.
export const skyWindow = { left: 1 / 12, bottom: 3 / 8, span: 1 / 3, rise: 1 / 3 }
export function alpineRadiance(resolution: number, detail = false) {
  const width = detail ? resolution * skyWindow.span : resolution,
    height = detail ? (resolution * skyWindow.rise) / 2 : resolution / 2,
    left = detail ? resolution * skyWindow.left : 0,
    bottomRow = detail ? (resolution * skyWindow.bottom) / 2 : 0,
    data = new Float32Array(width * height * 3)
  const field = new NoiseField(44813)
  const [sx, sy, sz] = daylight
  const dx = new Float64Array(width),
    dz = new Float64Array(width)
  for (let i = 0; i < width; i++) {
    const a = ((i + left + 0.5) / resolution - 0.5) * TAU
    dx[i] = Math.cos(a)
    dz[i] = Math.sin(a)
  }
  // Wind-sheared low cloud banks with a thin, higher cirrus layer.
  function clouds(x: number, z: number) {
    const warp = field.sample(x * 0.52, z * 0.52)
    x += warp * 0.46
    z += field.sample(x * 0.39 + 23, z * 0.36) * 0.38
    return (
      0.51 * field.sample(x, z) +
      0.252 * field.sample(x * 2.1, z * 2.1) +
      0.135 * field.sample(x * 4.52, z * 4.52) +
      0.071 * field.sample(x * 9.3, z * 9.3) +
      0.032 * field.sample(x * 19, z * 19)
    )
  }
  const disk = 0.012,
    pixel = TAU / resolution
  for (let row = 0; row < height; row++) {
    const a = (((row + bottomRow + 0.5) * 2) / resolution - 0.5) * Math.PI,
      y = Math.sin(a),
      h = Math.cos(a)
    const altitude = Math.max(0, y)
    const horizon = Math.exp(-altitude * 12.8)
    const blue = Math.exp(-altitude * 2.6)
    const lower = ease(0.035, -0.21, y)
    for (let i = 0; i < width; i++) {
      const x = dx[i] * h,
        z = dz[i] * h
      const mu = clamp(x * sx + y * sy + z * sz, -1, 1)
      const dist = Math.sqrt(2 * (1 - mu))
      const forward = Math.pow(Math.max(0, mu), 7)
      let r = 0.003 + 0.034 * blue + horizon * (0.94 + 0.57 * forward)
      let g = 0.036 + 0.51 * blue + horizon * (0.55 + 0.31 * forward)
      let b = 0.18 + 1.43 * blue + horizon * 0.075
      if (y > 0) {
        const u = (3.6 * x) / (y + 0.18),
          v = (3.6 * z) / (y + 0.18)
        const density = clouds(u * 0.82 + 7, v * 1.14)
        const wisps = clouds(u * 0.38 - 5, v * 2.7 + 14)
        const cover = ease(0.018, 0.17, y)
        const cirrus = ease(0.17, 0.65, wisps) * cover * 0.27
        const bank = ease(0.205, 0.62, density) * cover
        const shade = ease(0.25, 0.65, density)
        const lining = forward * (1 - shade) * 1.35
        r = mix(r, 1.08, cirrus)
        g = mix(g, 1.19, cirrus)
        b = mix(b, 1.36, cirrus)
        r = mix(r, 1.28 - 0.62 * shade + lining, bank)
        g = mix(g, 1.31 - 0.48 * shade + 0.82 * lining, bank)
        b = mix(b, 1.39 - 0.29 * shade + 0.59 * lining, bank)
      }
      const halo = 0.041 * forward + 0.0018 / (0.0018 + dist * dist) + 0.36 * Math.exp(-dist * 20)
      const disc = 640 * (1 - ease(disk - 0.48 * pixel, disk + 0.48 * pixel, dist))
      const k = (row * width + i) * 3
      data[k] = mix(r + halo + disc, 0.61, lower)
      data[k + 1] = mix(g + halo * 0.79 + disc * 0.87, 0.77, lower)
      data[k + 2] = mix(b + halo * 0.44 + disc * 0.64, 1.01, lower)
    }
  }

  // Rasterize concentric rings of a continuous alpine height field, nearest
  // first. Samples hidden behind an already painted ridge are skipped.
  const horizonRow = new Int32Array(width)
  let prev = new Float32Array(width),
    ring = new Float32Array(width)
  const steps = resolution >= 2048 ? 1140 : 340
  let last = 0
  for (let j = 0; j <= steps; j++) {
    const d = 0.0000001 + 13 * (j / steps) ** 2.75
    const cliff = ease(0.023, 0.55, d),
      peaks = ease(0.66, 3.5, d)
    for (let i = 0; i < width; i++) {
      const x = d * dx[i],
        z = d * dz[i]
      const w = field.sample(x * 0.73 + 72, z * 0.73 + 26)
      const ridge = 1 - Math.abs(field.sample(x * 0.39 + 11 + w * 0.22, z * 0.39 - 27))
      const uplift = field.sample(x * 0.26 + 8, z * 0.26 + 31)
      const ribs =
        0.42 * (1 - Math.abs(field.sample(x * 1.27 + 14, z * 1.27 + 29 + w * 0.4))) +
        0.21 * field.sample(x * 3.2, z * 3.2) +
        0.097 * field.sample(x * 8.1, z * 8.1) +
        0.04 * field.sample(x * 17.3, z * 17.3) +
        0.018 * field.sample(x * 40, z * 40)
      const shelf =
        -0.0023 -
        0.32 * (Math.hypot(d, 0.008) - 0.008) +
        0.00095 * field.sample(x * 41, z * 41) +
        0.00023 * field.sample(x * 180, z * 180)
      const mountain = -1.42 + peaks * (ridge * 1.44 + uplift * 0.98 + 0.19) + ribs * 0.79 + 0.45 * w
      ring[i] = mix(shelf, mountain, cliff)
    }
    for (let i = 0; i < width; i++) {
      const y = ring[i]
      const top = Math.min(
        height,
        Math.floor(((0.5 + Math.atan2(y, d) / Math.PI) * resolution) / 2 + 0.5) - bottomRow,
      )
      const bottom = horizonRow[i]
      if (top <= bottom) continue
      horizonRow[i] = top
      const radial = j ? (y - prev[i]) / (d - last) : 0
      const lateral = (ring[(i + 1) % width] - ring[(i - 1 + width) % width]) / (2 * d * pixel)
      const norm = 1 / Math.hypot(radial, lateral, 1)
      const nx = (-dx[i] * radial + dz[i] * lateral) * norm
      const nz = (-dz[i] * radial - dx[i] * lateral) * norm
      const direct = Math.max(0, nx * sx + norm * sy + nz * sz)
      const scatter = field.sample(d * dx[i] * 61, d * dz[i] * 61)
      const snow = mix(1, ease(0.45, 0.79, norm + 0.1 * scatter + 0.085 * y), cliff)
      const light = direct * (0.74 + 0.26 * norm)
      const haze = 1 - Math.exp(-0.099 * d)
      const facing = Math.max(0, dx[i] * sx + dz[i] * sz)
      const tint = facing ** 5
      const r = mix(mix(0.037, 0.27, snow) + light * mix(0.31, 1.49, snow), 0.34 + 0.43 * tint, haze)
      const g = mix(mix(0.06, 0.445, snow) + light * mix(0.29, 1.25, snow), 0.57 + 0.25 * tint, haze)
      const b = mix(mix(0.107, 0.78, snow) + light * mix(0.26, 0.89, snow), 1.02 + 0.07 * tint, haze)
      for (let row = bottom; row < top; row++) {
        const k = (row * width + i) * 3
        let grain = 1
        if (d < 0.1) {
          const t = Math.tan((row + bottomRow + 0.5) * pixel)
          const u = dx[i] * t,
            v = dz[i] * t
          grain +=
            ease(0.37, 0.5, -y / d) *
            (0.056 * field.sample(u * 4, v * 4) +
              0.025 * field.sample(u * 21, v * 17) +
              0.017 * field.sample(u * 64, v * 41))
        }
        data[k] = r * grain
        data[k + 1] = g * grain
        data[k + 2] = b * grain
      }
    }
    const swap = prev
    prev = ring
    ring = swap
    last = d
  }
  return data
}

