import * as T from 'three'
import { CHUNK } from './constants'

// Integrate the visible hemisphere of a periodic height field. Each ray keeps
// its highest horizon. Subtract the local tangent to leave flat slopes bright.
export function snowVisibility(heights: Float32Array, size: number) {
  const mask = size - 1
  if (size < 1 || size & mask || size * size !== heights.length) throw Error('Expected a power-of-two square')
  // Scale the normalized relief into texels before measuring each horizon angle.
  const heightScale = size * 0.04
  const visibility = new Uint8Array(heights.length)
  const rays = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
    [1, 1],
    [-1, 1],
    [1, -1],
    [-1, -1],
  ]
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x
      const dx = (heights[y * size + ((x + 1) & mask)] - heights[y * size + ((x - 1) & mask)]) * 0.5
      const dy = (heights[((y + 1) & mask) * size + x] - heights[((y - 1) & mask) * size + x]) * 0.5
      let blocked = 0
      for (let k = 0; k < rays.length; k++) {
        const a = rays[k][0],
          b = rays[k][1]
        const tangent = a * dx + b * dy
        let horizon = 0
        for (let d = 1; d <= 32; d *= 2) {
          const j = ((y + d * b) & mask) * size + ((x + d * a) & mask)
          const slope = (heights[j] - heights[i]) / d
          horizon = Math.max(horizon, slope - tangent)
        }
        const s2 = (heightScale * heightScale * horizon * horizon) / (a * a + b * b)
        blocked += s2 / (1 + s2)
      }
      visibility[i] = Math.round(255 * (1 - blocked / rays.length))
    }
  return visibility
}

// Static props contribute soft footprints, including across section boundaries.
export type Footprint = { x: number; z: number; rx: number; rz: number; strength: number }

export class GroundVisibility {
  private readonly base: Float32Array
  private readonly positions: T.BufferAttribute
  private readonly result: T.BufferAttribute
  private readonly rows: number
  private readonly stride: number
  constructor(
    geometry: T.BufferGeometry,
    private start: number,
    columns: number,
    rows: number,
  ) {
    const p = (this.positions = geometry.getAttribute('position') as T.BufferAttribute)
    this.rows = rows
    const stride = (this.stride = columns + 1)
    this.base = new Float32Array(p.count)
    // Opposing horizon slopes cancel the overall downhill grade. Sample
    // multiple distances to catch both the lips and the wider pipe walls.
    const bowl = (i: number, left: number, right: number) => {
      const h = p.getY(i)
      const slope = (j: number) => {
        const dx = p.getX(j) - p.getX(i),
          dz = p.getZ(j) - p.getZ(i)
        return (p.getY(j) - h) / Math.sqrt(dx * dx + dz * dz)
      }
      return Math.max(0, slope(left) + slope(right))
    }
    const step = rows > 40 ? 3 : 1
    for (let j = 0; j <= rows; j++)
      for (let i = 0; i <= columns; i++) {
        const k = j * stride + i
        let across = 0,
          along = 0
        for (let d = step; d <= step * 3; d += step * 2) {
          if (i >= d && i + d <= columns) across = Math.max(across, bowl(k, k - d, k + d))
          if (j >= d && j + d <= rows) along = Math.max(along, bowl(k, k - d * stride, k + d * stride))
        }
        this.base[k] = 1 - Math.min(0.42, 0.3 * across + 0.26 * along)
      }
    this.result = new T.BufferAttribute(this.base.slice(), 1)
    geometry.setAttribute('skyAccess', this.result)
  }

  update(neighbours: Footprint[][]) {
    const shade = this.result.array as Float32Array
    shade.set(this.base)
    const density = this.rows / CHUNK
    for (const list of neighbours)
      for (const p of list) {
        const first = Math.max(0, Math.ceil((p.z - p.rz - this.start) * density))
        const last = Math.min(this.rows, Math.floor((p.z + p.rz - this.start) * density))
        for (let row = first; row <= last; row++) {
          const dz = (row / density + this.start - p.z) / p.rz
          for (let i = row * this.stride; i < (row + 1) * this.stride; i++) {
            const dx = (this.positions.getX(i) - p.x) / p.rx
            const falloff = 1 - dx * dx - dz * dz
            if (falloff > 0) shade[i] = Math.max(0.23, shade[i] * (1 - p.strength * falloff * falloff))
          }
        }
      }
    this.result.needsUpdate = true
  }
}

// Projected solid angles from the moving rig approximate self-occlusion.
// Evaluate at mesh vertices so this costs the same at any screen resolution.
export class RiderOcclusion {
  private spheres: T.Vector4[] = []
  private anchors: { bone: T.Object3D; offset: T.Vector3; radius: number }[] = []
  private point = new T.Vector3()
  anchor(bone: T.Object3D, radius: number, x = 0, y = 0, z = 0) {
    this.anchors.push({ bone, offset: new T.Vector3(x, y, z), radius })
    this.spheres.push(new T.Vector4())
  }
  attach(materials: T.MeshStandardMaterial[]) {
    for (const material of materials)
      material.onBeforeCompile = (shader) => {
        shader.uniforms.riderOccluders = { value: this.spheres }
        shader.vertexShader =
          'uniform vec4 riderOccluders[' +
          this.spheres.length +
          ']; varying float vRigAccess;\n' +
          shader.vertexShader.replace(
            '#include <project_vertex>',
            `
          #include <project_vertex>
          vec3 worldPoint = (modelMatrix * vec4(transformed,1.)).xyz;
          vec3 worldNormal = inverseTransformDirection(transformedNormal, viewMatrix);
          float coverage = 0.;
          for (int i=0; i<${this.spheres.length}; ++i) {
            vec4 obstacle = riderOccluders[i];
            vec3 delta = obstacle.xyz - worldPoint;
            float invDistance = inversesqrt(max(.0001,dot(delta,delta)));
            float facing = max(0., dot(delta,worldNormal)*invDistance);
            coverage += facing * min(.9, pow2(obstacle.w*invDistance));
          }
          vRigAccess = 1. / (1. + .78 * coverage);
        `,
          )
        shader.fragmentShader =
          'varying float vRigAccess;\n' +
          shader.fragmentShader.replace(
            '#include <aomap_fragment>',
            '#include <aomap_fragment>\n reflectedLight.indirectDiffuse *= vRigAccess;',
          )
      }
  }
  update(root: T.Object3D) {
    root.updateMatrixWorld(true)
    this.anchors.forEach(({ bone, offset, radius }, i) => {
      const p = this.point.copy(offset).applyMatrix4(bone.matrixWorld)
      this.spheres[i].set(p.x, p.y, p.z, radius)
    })
  }
}
