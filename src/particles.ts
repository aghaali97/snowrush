import * as T from 'three'
import { State, clamp } from '../shared/protocol'
import { surfaces } from './surfaces'
import type { Pose } from './riderRig'
import type { Course } from './terrain'
import { rng } from './constants'
const N = 640,
  segments = 150
export class Weather {
  low = false
  private coords = new Float32Array(N * 3)
  private rgb = new Float32Array(N * 3)
  private data = new Float32Array(N * 4)
  private size = new Float32Array(N)
  private at = 0
  private geo = new T.BufferGeometry()
  private flakes: T.Points
  private trails = new T.BufferGeometry()
  private tracks = new Float32Array(segments * 2 * 6 * 3)
  private last: number[] = []
  private head = 0
  private lines: T.LineSegments
  constructor(scene: T.Scene, camera: T.Camera) {
    const g = this.geo
    g.setAttribute('position', new T.BufferAttribute(this.coords, 3))
    g.setAttribute('color', new T.BufferAttribute(this.rgb, 3))
    g.setAttribute('size', new T.BufferAttribute(this.size, 1))
    const material = new T.ShaderMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      vertexShader:
        'attribute float size; varying vec3 tint; void main(){vec4 v=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*v;gl_PointSize=clamp(235.*size/max(1.,-v.z),0.,64.);tint=color;}',
      fragmentShader:
        'precision mediump float;varying vec3 tint;void main(){float d=length(gl_PointCoord-.5);gl_FragColor=vec4(tint,.94*(1.-smoothstep(.16,.5,d)));}',
    })
    const points = new T.Points(g, material)
    points.frustumCulled = false
    scene.add(points)
    const random = rng(203),
      snow = [],
      streaks = []
    for (let i = 0; i < 740; i++)
      snow.push((random() - 0.5) * 34, (random() - 0.5) * 27, (random() - 0.5) * 36)
    const snowGeo = new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(snow, 3))
    this.flakes = new T.Points(
      snowGeo,
      new T.PointsMaterial({
        size: 0.048,
        color: 0xffffff,
        opacity: 0.83,
        transparent: true,
        depthWrite: false,
      }),
    )
    scene.add(this.flakes)
    for (let i = 0; i < 70; i++) {
      const a = random() * Math.PI * 2,
        z = random() * 2 + 1,
        x = Math.cos(a) * z * (0.72 + random() * 0.31),
        y = Math.sin(a) * z * 0.64
      streaks.push(x, y, -z, x * 0.93, y * 0.93, -z - 0.34 * random())
    }
    this.lines = new T.LineSegments(
      new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(streaks, 3)),
      new T.LineBasicMaterial({ transparent: true, depthWrite: false }),
    )
    camera.add(this.lines)
    this.trails.setAttribute('position', new T.BufferAttribute(this.tracks, 3))
    const trail = new T.Mesh(
      this.trails,
      new T.MeshBasicMaterial({
        color: 0x70a7d5,
        transparent: true,
        opacity: 0.57,
        side: T.DoubleSide,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    )
    trail.frustumCulled = false
    scene.add(trail)
  }
  reset() {
    this.last = []
    this.size.fill(0)
    this.tracks.fill(0)
    this.trails.attributes.position.needsUpdate = true
  }
  spray(p: Pose, surf: number, n: number, burst = false) {
    const s = surfaces[surf],
      spark = s.spray === 'sparks',
      chips = s.spray === 'chips',
      dust = s.spray === 'dust'
    const color = new T.Color(spark ? 0xffae31 : dust ? 0xa2a7b6 : chips ? 0xacefff : 0xffffff)
    const count = n * (this.low ? 0.4 : 1)
    for (let j = 0; j < Math.floor(count) + (Math.random() < count % 1 ? 1 : 0); j++) {
      const i = this.at++ % N,
        k = i * 3,
        v = i * 4
      this.coords[k] = p.px + (Math.random() - 0.5) * 0.44
      this.coords[k + 1] = p.py + 0.08
      this.coords[k + 2] = -p.pz + Math.random() * 0.83
      this.data[v] = (Math.random() - 0.5) * (burst ? 13 : 6) * s.spread - p.lean * 3
      this.data[v + 1] = Math.random() * (burst ? 6 : 3.4)
      this.data[v + 2] = Math.random() * 6
      this.data[v + 3] = Math.random() * 0.37 + 0.18
      this.size[i] = (spark ? 0.07 : chips ? 0.13 : 0.52) * s.spread * (Math.random() + 0.31)
      color.toArray(this.rgb, k)
    }
  }
  private trail(p: Pose, c: Course) {
    if (![State.GROUNDED, State.STUMBLE, State.PRESS].includes(p.state)) {
      this.last = []
      return
    }
    if (this.last.length && Math.abs(this.last[2] + p.pz - 0.45) < 0.24) return
    const row: number[] = []
    for (const dx of [-0.21, -0.12, 0.12, 0.21]) {
      const x = p.px + dx,
        z = p.pz - 0.45
      row.push(x, c.height(x, z) + 0.057, -z)
    }
    if (this.last.length) {
      for (const side of [0, 6])
        for (const j of [0, 1, 2, 2, 1, 3]) {
          const arr = j < 2 ? this.last : row,
            start = side + (j % 2) * 3
          this.tracks.set(arr.slice(start, start + 3), this.head)
          this.head = (this.head + 3) % this.tracks.length
        }
      this.trails.attributes.position.needsUpdate = true
    }
    this.last = row
  }
  update(dt: number, t: number, p: Pose, surf: number, c: Course, running: boolean, boost: boolean) {
    this.flakes.visible = !c.cave(p.pz)
    this.flakes.geometry.setDrawRange(0, this.low ? 268 : 740)
    this.flakes.position.set(p.px + Math.sin(t) * 1.42, p.py + 4 - ((t * 1.8) % 6), -p.pz + 3)
    this.flakes.rotation.y = t * 0.026
    this.lines.visible = running && (boost || p.speed > 27)
    this.lines.rotation.z = t * 0.3
    ;(this.lines.material as T.LineBasicMaterial).opacity = clamp(
      (boost ? 0.31 : (p.speed - 27) * 0.031) + Math.sin(t * 25) * 0.046,
    )
    if (running && p.speed > 1) {
      if ([State.GRIND, State.PRESS, State.GROUNDED].includes(p.state))
        this.spray(p, surf, (2 + Math.abs(p.lean) * 9) * dt * 60)
      this.trail(p, c)
    }
    for (let i = 0; i < N; i++) {
      const v = i * 4,
        k = i * 3
      if (this.size[i] === 0) continue
      if ((this.data[v + 3] -= dt) <= 0) {
        this.size[i] = 0
        continue
      }
      this.data[v + 1] -= dt * 9
      for (let j = 0; j < 3; j++) this.coords[k + j] += this.data[v + j] * dt
      this.size[i] *= 1 - dt * 2.4
    }
    for (const a of Object.values(this.geo.attributes)) a.needsUpdate = true
  }
}
