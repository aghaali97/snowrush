import { mix, rng } from './constants'

// Smooth interpolation keeps the slope continuous at each lattice boundary.
const fade = (t: number) => t * t * t * (t * (6 * t - 15) + 10)

export class NoiseField {
  private values = new Float32Array(256 * 256)

  constructor(seed: number) {
    const random = rng(seed)
    for (let i = 0; i < this.values.length; i++) this.values[i] = random() * 2 - 1
  }

  // The repeat period on each axis is a power of two up to 256 cells.
  sample(x: number, y: number, periodX = 256, periodY = 256) {
    const i = Math.floor(x),
      j = Math.floor(y)
    const u = fade(x - i),
      v = fade(y - j)
    const x0 = i & (periodX - 1),
      x1 = (i + 1) & (periodX - 1)
    const y0 = (j & (periodY - 1)) << 8,
      y1 = ((j + 1) & (periodY - 1)) << 8
    const a = this.values
    return mix(mix(a[y0 + x0], a[y0 + x1], u), mix(a[y1 + x0], a[y1 + x1], u), v)
  }

  // Tile coordinates are normalized. Both warp and detail layers wrap at the same edge.
  tile(u: number, v: number, nx: number, ny: number) {
    return this.sample(u * nx, v * ny, nx, ny)
  }
}
