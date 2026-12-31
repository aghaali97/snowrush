import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { Trick, State, clamp } from '../shared/protocol'
import { paint } from './scenery'
import { TAU, mix } from './constants'
import { RiderOcclusion } from './occlusion'

export type Pose = {
  px: number
  py: number
  pz: number
  yaw: number
  pitch: number
  roll: number
  state: State
  trickId: Trick
  uberId: number
  uberPhase: number
  lean: number
  crouch: number
  ground: number
  speed: number
  flex: number
  flicker?: boolean
  title?: boolean
  rotation?: T.Quaternion
}
export interface RiderVisual {
  shove(direction: number): void
  root: T.Group
  hide(): void
  board: T.Group
  update(p: Pose, dt: number, time: number, opacity?: number): void
  recolor(color: string): void
  dispose(): void
}
const decal = paint(256, 1024, (c) => {
  c.fillStyle = '#101c37'
  c.fillRect(0, 0, 256, 1024)
  for (let i = -5; i < 12; i++) {
    c.fillStyle = i % 2 ? '#ff5621' : '#f3f7ff'
    c.beginPath()
    c.moveTo(0, i * 131)
    c.lineTo(258, i * 131 - 155)
    c.lineTo(258, i * 131 - 80)
    c.lineTo(0, i * 131 + 75)
    c.fill()
  }
  c.fillStyle = '#101b30'
  c.fillRect(0, 267, 256, 490)
  c.translate(158, 746)
  c.rotate(-Math.PI / 2)
  c.fillStyle = 'white'
  c.font = 'italic 1000 74px Arial'
  c.fillText('FROSTLINE', 0, 0, 466)
})
const shadeMap = paint(128, 128, (c) => {
  const grad = c.createRadialGradient(64, 64, 0, 64, 64, 64)
  grad.addColorStop(0, '#102044ab')
  grad.addColorStop(0.26, '#10204483')
  grad.addColorStop(0.58, '#10204437')
  grad.addColorStop(0.83, '#10204409')
  grad.addColorStop(1, '#10204400')
  c.fillStyle = grad
  c.fillRect(0, 0, 128, 128)
})
function boardGeo() {
  const g = new T.PlaneGeometry(0.395, 2.19, 8, 44)
  g.rotateX(-Math.PI / 2)
  const attr = g.attributes.position
  for (let i = 0; i < attr.count; i++) {
    const z = Math.abs(attr.getZ(i)),
      t = clamp((z - 0.835) / 0.26)
    attr.setX(i, attr.getX(i) * (0.94 + z * 0.12) * Math.sqrt(1 - t * t * 0.968))
    attr.setY(i, t * t * 0.167 + 0.015)
  }
  g.computeVertexNormals()
  return g
}
const down = new T.Vector3(0, -1, 0),
  tmp = new T.Vector3(),
  q = new T.Quaternion()
function bone(g: T.Group, a: T.Vector3, b: T.Vector3) {
  tmp.copy(b).sub(a)
  const len = tmp.length()
  g.position.copy(a)
  g.scale.y = len
  g.quaternion.setFromUnitVectors(down, tmp.normalize())
}
function joint(parent: T.Object3D, x = 0, y = 0, z = 0) {
  const g = new T.Group()
  parent.add(g)
  g.position.set(x, y, z)
  return g
}
export function createRider(scene: T.Scene, color: string): RiderVisual {
  const root = joint(scene),
    body = joint(root),
    pelvis = joint(body),
    spine = joint(pelvis),
    chest = joint(spine, 0, 0.31),
    neck = joint(chest, 0, 0.25),
    head = joint(neck, 0, 0.119)
  const board = joint(root),
    mats: T.MeshStandardMaterial[] = []
  const material = (col: string | number, map: T.Texture | null = null, rough = 0.73) => {
    const m = new T.MeshStandardMaterial({ color: col, map, roughness: rough, side: T.DoubleSide })
    mats.push(m)
    return m
  }
  const black = material(0x232023),
    ink = material(0x332f30),
    night = material(0x100f14),
    strap = material(0x42516a),
    white = material(0xf5fbff),
    jacket = material(color),
    trim = material(color),
    skin = material(0xdc9068),
    wool = material(0xe2b17c),
    rib = material(0xb09373),
    hair = material(0x171419),
    iris = material(0x5f321d),
    top = material(0xffffff, decal)
  jacket.color.lerp(new T.Color(0x75462f),.22)
  trim.color.multiplyScalar(0.6)
  function mesh(parent: T.Group, geo: T.BufferGeometry, m: T.Material, x = 0, y = 0, z = 0) {
    const o = new T.Mesh(geo, m)
    o.position.set(x, y, z)
    o.castShadow = true
    o.receiveShadow = true
    parent.add(o)
    return o
  }
  const box = (
    p: T.Group,
    m: T.Material,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    r = 0.027,
  ) => mesh(p, new RoundedBoxGeometry(w, h, d, 3, r), m, x, y, z)
  function oval(p: T.Group, m: T.Material, x: number, y: number, z: number, w: number, h: number, d: number) {
    const o = mesh(p, new T.SphereGeometry(1, 16, 10), m, x, y, z)
    o.scale.set(w, h, d)
    return o
  }
  const deck = boardGeo()
  mesh(board, deck, top, 0, 0.03)
  mesh(board, deck, jacket, 0, 0.002).scale.x = 1.055
  mesh(board, deck, night, 0, 0.016).scale.x = 1.05
  box(pelvis, black, 0, 0.04, 0, 0.35, 0.25, 0.48, 0.105)
  box(spine, rib, 0, 0.074, 0, 0.38, 0.132, 0.535, 0.058)
  box(spine, wool, 0, 0.218, 0, 0.379, 0.325, 0.535, 0.113)
  box(chest, wool, 0, 0.058, 0, 0.408, 0.378, 0.589, 0.144)
  oval(neck, jacket, 0, 0.006, 0, 0.225, 0.079, 0.245).rotation.x = 0.15
  oval(neck, jacket, 0, 0.08, 0, 0.211, 0.064, 0.223).rotation.x = -0.21
  oval(head, skin, 0.01, 0.089, 0, 0.187, 0.217, 0.184)
  oval(head, skin, 0.19, 0.058, 0, 0.034, 0.043, 0.029)
  oval(head, hair, -0.061, 0.169, 0, 0.152, 0.169, 0.192)
  oval(head, hair, 0.021, 0.233, 0, 0.153, 0.11, 0.19)
  for (const s of [-1, 1]) {
    oval(head, skin, 0, 0.06, s * 0.182, 0.036, 0.055, 0.027)
    oval(head, hair, 0.044, 0.176, s * 0.16, 0.081, 0.1, 0.034).rotation.z = 0.4
    oval(head, white, 0.184, 0.102, s * 0.076, 0.013, 0.015, 0.029)
    oval(head, iris, 0.194, 0.102, s * 0.073, 0.009, 0.015, 0.017)
    oval(head, night, 0.201, 0.101, s * 0.073, 0.007, 0.012, 0.011)
    oval(head, white, 0.21, 0.109, s * 0.073 - 0.004, 0.002, 0.003, 0.003)
    oval(head, hair, 0.18, 0.152, s * 0.079, 0.016, 0.013, 0.057).rotation.x = -s * 0.15
    const rim = mesh(head, new T.TorusGeometry(0.064, 0.0043, 6, 32), night, 0.213, 0.094, s * 0.085)
    rim.rotation.y = Math.PI / 2 + s * 0.24
    rim.scale.y = 0.86
    box(head, night, 0.098, 0.116, s * 0.167, 0.194, 0.013, 0.011, 0.004).rotation.y = -s * 0.17
  }
  box(head, night, 0.231, 0.108, 0, 0.011, 0.012, 0.037, 0.004)
  // Curved, tapered locks follow the crown outward from an offset part.
  type Point = [number, number, number]
  const highlight = material(0x302728)
  function lock(points: Point[], radius: number, tone = hair) {
    const path = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)))
    const geo = new T.TubeGeometry(path, 10, radius, 7, false)
    const pos = geo.attributes.position
    for (let i = 0; i <= 10; i++) {
      const u = i / 10,
        center = path.getPointAt(u)
      const width = (0.55 + 0.65 * Math.sin(Math.PI * u)) * (1 - u ** 3)
      for (let j = 0; j <= 7; j++) {
        const k = i * 8 + j
        tmp.fromBufferAttribute(pos, k).lerp(center, 1 - width)
        pos.setXYZ(k, tmp.x, tmp.y, tmp.z)
      }
    }
    geo.computeVertexNormals()
    mesh(head, geo, tone)
  }
  lock(
    [
      [0.092, 0.291, -0.065],
      [0.136, 0.291, 0.013],
      [0.128, 0.257, 0.119],
      [0.058, 0.186, 0.2],
    ],
    0.052,
  )
  lock(
    [
      [0.134, 0.26, -0.063],
      [0.168, 0.244, 0.01],
      [0.161, 0.234, 0.085],
      [0.123, 0.166, 0.161],
    ],
    0.034,
    night,
  )
  lock(
    [
      [0.142, 0.26, -0.046],
      [0.177, 0.225, 0.006],
      [0.181, 0.208, 0.057],
      [0.158, 0.174, 0.101],
    ],
    0.014,
  )
  lock(
    [
      [0.117, 0.281, -0.07],
      [0.13, 0.277, -0.116],
      [0.103, 0.239, -0.165],
      [0.063, 0.145, -0.185],
    ],
    0.041,
  )
  lock(
    [
      [0.079, 0.299, -0.065],
      [0.044, 0.319, -0.11],
      [-0.056, 0.297, -0.146],
      [-0.139, 0.205, -0.143],
    ],
    0.032,
    night,
  )
  lock(
    [
      [0.106, 0.297, -0.052],
      [0.058, 0.333, 0.028],
      [-0.044, 0.308, 0.134],
      [-0.139, 0.225, 0.145],
    ],
    0.036,
  )
  lock(
    [
      [0.125, 0.304, -0.04],
      [0.149, 0.332, 0.043],
      [0.127, 0.31, 0.115],
      [0.082, 0.255, 0.17],
    ],
    0.012,
    highlight,
  )
  lock(
    [
      [0.14, 0.28, -0.091],
      [0.162, 0.279, -0.123],
      [0.137, 0.248, -0.165],
      [0.1, 0.218, -0.188],
    ],
    0.012,
    highlight,
  )
  oval(head, jacket, 0.008, -0.053, 0, 0.194, 0.059, 0.189).rotation.x = 0.11
  oval(head, jacket, 0.013, -0.004, 0, 0.192, 0.034, 0.187).rotation.x = 0.07
  const scarf = joint(neck, -0.16, 0.061, 0.1),
    tip = joint(scarf, 0, 0, 0.247)
  box(scarf, jacket, 0, 0, 0.118, 0.052, 0.164, 0.28)
  box(tip, jacket, 0, 0, 0.114, 0.047, 0.155, 0.32)
  for (let j = 0; j < 6; j++)
    box(tip, jacket, 0, j * 0.025 - 0.062, 0.307, 0.022, 0.014, 0.098, 0.006).rotation.x = 0.1 * Math.sin(j)
  const limbs = [-1, 1].map((s) => {
    const hip = joint(body),
      knee = joint(hip, 0, -1),
      ankle = joint(knee, 0, -1)
    const foot = joint(board, 0, 0.058, s * 0.334)
    foot.rotation.y = -s * 0.235
    box(foot, black, 0, 0.034, 0, 0.388, 0.069, 0.203)
    box(foot, white, 0.014, 0.065, 0, 0.382, 0.042, 0.189)
    box(foot, night, 0.017, 0.127, 0, 0.354, 0.129, 0.184, 0.052)
    box(foot, black, -0.052, 0.192, 0, 0.203, 0.212, 0.187)
    box(foot, strap, 0.067, 0.175, 0, 0.062, 0.069, 0.195).rotation.z = -0.39
    for (let j = 0; j < 3; j++)
      box(foot, white, 0.05 + j * 0.034, 0.22 - j * 0.01, 0, 0.014, 0.014, 0.139, 0.004).rotation.y =
        j % 2 ? 0.25 : -0.25
    box(ankle, white, -0.04, 0.005, 0, 0.133, 0.094, 0.19, 0.012)
    box(hip, ink, 0, -0.51, 0, 0.257, 1.19, 0.251, 0.077)
    box(hip, black, -0.02, -0.64, s * 0.107, 0.213, 0.45, 0.09, 0.035)
    box(knee, black, 0, -0.44, 0, 0.229, 1.18, 0.235, 0.067)
    box(knee, ink, 0.013, -0.67, 0, 0.233, 0.52, 0.246, 0.063)
    box(knee, night, 0, -0.93, 0, 0.264, 0.19, 0.27, 0.039)
    box(knee, strap, 0.018, -0.77, s * 0.131, 0.159, 0.051, 0.015, 0.004)
    const shoulder = joint(chest, 0, 0.11, s * 0.32),
      elbow = joint(shoulder, 0, -0.34),
      hand = joint(elbow, 0, -0.32)
    box(shoulder, wool, 0, -0.137, 0, 0.232, 0.455, 0.238, 0.114)
    box(elbow, wool, 0, -0.124, 0, 0.231, 0.38, 0.237, 0.098)
    box(elbow, rib, 0, -0.281, 0, 0.19, 0.099, 0.188, 0.043)
    oval(hand, skin, 0.01, -0.056, 0, 0.075, 0.095, 0.062)
    oval(hand, skin, 0.066, -0.051, -s * 0.033, 0.034, 0.061, 0.031)
    for (let f = 0; f < 4; f++) oval(hand, skin, 0.014 + (f - 1.5) * 0.03, -0.126, 0, 0.018, 0.052, 0.033)
    return { s, hip, knee, ankle, foot, shoulder, elbow, hand }
  })
  // Combine the rigid details per joint. Separate color channels keep palette swaps cheap.
  const plain = material(0xffffff)
  plain.vertexColors = true
  root.traverse((o) => {
    if (!(o instanceof T.Group)) return
    const meshes = o.children.filter(
      (m): m is T.Mesh<T.BufferGeometry, T.MeshStandardMaterial> =>
        m instanceof T.Mesh &&
        [black, ink, night, strap, white, skin, hair, highlight, wool, rib, iris].includes(m.material),
    )
    if (meshes.length < 2) return
    const parts = meshes.map((m) => {
      m.updateMatrix()
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()
      g.applyMatrix4(m.matrix)
      const a = new T.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3)
      for (let i = 0; i < a.count; i++)
        a.setXYZ(i, m.material.color.r, m.material.color.g, m.material.color.b)
      g.setAttribute('color', a)
      m.removeFromParent()
      m.geometry.dispose()
      return g
    })
    mesh(o, mergeGeometries(parts), plain)
    parts.forEach((g) => g.dispose())
  })
  const ambient = new RiderOcclusion()
  ambient.anchor(head, 0.195, 0, 0.09)
  ambient.anchor(chest, 0.21, 0, 0.064)
  ambient.anchor(chest, 0.165, -0.221, -0.04)
  ambient.anchor(pelvis, 0.176, 0, 0.06)
  for (const limb of limbs) {
    ambient.anchor(limb.shoulder, 0.115, 0, -0.16)
    ambient.anchor(limb.hip, 0.137, 0, -0.5)
    ambient.anchor(limb.foot, 0.104, 0, 0.12)
  }
  ambient.attach(mats)
  const shadow = new T.Mesh(
    new T.PlaneGeometry(1.94, 3.06),
    new T.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
      map: shadeMap,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    }),
  )
  shadow.rotation.order = 'YXZ'
  scene.add(shadow)
  const A = new T.Vector3(),
    B = new T.Vector3(),
    C = new T.Vector3(),
    reachPoint = new T.Vector3(),
    handAxis = new T.Vector3(0, 0, 1)
  let flutter = 0,
    dflutter = 0,
    squat = 0,
    lastAlpha = 1,
    grab = 0
  let shoveAt = -Infinity,
    side = 0
  const update = (p: Pose, dt: number, t: number, alpha = 1) => {
    const shove =
      p.state === State.GROUNDED || p.state === State.PRESS
        ? side * Math.sin(Math.PI * clamp((t - shoveAt) / 0.38))
        : 0
    root.position.set(p.px, p.py + 0.038, -p.pz)
    if (p.rotation) root.quaternion.copy(p.rotation)
    else root.rotation.set(p.pitch, p.yaw, p.roll, 'YXZ')
    const air = p.state === State.AIR,
      bail = p.state === State.BAIL,
      plant = p.state === State.HANDPLANT
    const u = p.uberPhase,
      uber = p.uberId,
      phase = uber ? Math.sin(Math.PI * u) : 0
    const isGrab = p.trickId >= Trick.Indy && p.trickId <= Trick.Stall
    grab = mix(grab, Number(isGrab), 1 - Math.exp(-dt * 18))
    squat = mix(
      squat,
      clamp(p.crouch + p.flex * 0.34 + grab * 0.55 + phase * 0.3 + (bail ? 0.9 : 0)),
      1 - Math.exp(-dt * 16),
    )
    const sway = Math.sin(t * 1.76),
      lean = p.lean
    body.position.set(0, 0, 0)
    body.rotation.set(0, 0, -0.32 * shove)
    board.position.set(0, 0, 0)
    board.rotation.set(0, 0, 0)
    pelvis.position.set(
      -0.077 - squat * 0.16,
      0.805 - squat * 0.32 - grab * 0.114 + 0.009 * sway,
      -lean * 0.096,
    )
    spine.rotation.z = -0.14 - squat * 0.66 - lean * 0.14 - grab * 0.29
    // Build the torso pose from the current trick, even if a bail cut the last one short.
    chest.rotation.set(
      lean * 0.27 + (p.state === State.STUMBLE ? Math.sin(t * 34) * 0.38 : 0),
      p.title ? -0.32 : 0.44 + lean * 0.39,
      phase * 0.28,
    )
    head.rotation.y = p.title ? -0.33 + 0.05 * Math.sin(t * 0.67) : 0.91 + 0.3 * lean
    head.rotation.z = 0.08 + squat * 0.51 + 0.045 * sway
    if (p.trickId === Trick.Stall) {
      body.rotation.z = 0.46 * grab
      body.rotation.y = -0.54 * grab
      board.rotation.y = -0.54 * grab
      board.rotation.z = 0.46 * grab
    }
    if (plant) {
      body.rotation.x = Math.PI
      body.position.y = 1.96
      board.position.y = 1.96
      board.rotation.x = Math.PI
    }
    if (uber) {
      body.position.y += phase * 0.28
      head.rotation.z -= phase * 0.31
      switch (uber) {
        case 1:
          board.position.set(phase * 0.45, phase * 2.16, 0)
          board.rotation.y = u * TAU * 2
          break
        case 2:
          board.position.set(phase * 0.83, 0.48 * phase, -phase * 0.74)
          board.rotation.z = u * TAU
          board.rotation.x = phase * 0.91
          break
        case 3:
          body.rotation.z = TAU * u
          body.position.y += phase * 1.43
          board.position.y = 0.34 * phase
          board.rotation.y = TAU * u
          break
        case 4:
          board.position.set(Math.sin(TAU * u) * phase * 1.35, phase * 0.96, Math.cos(TAU * u) * phase * 1.35)
          board.rotation.y = -u * TAU * 2
          break
        case 5:
          board.position.set(-phase * 0.87, 0.82 * phase, 0)
          board.rotation.x = u * TAU
          body.rotation.y = TAU * u
          break
        case 6:
          board.position.set(phase * 0.58, -phase * 0.49, 0)
          board.rotation.z = u * TAU * 3
          board.rotation.y = TAU * u
          break
        case 7:
          board.position.set(Math.sin(TAU * u * 2) * phase * 1.4, phase * 1.99, Math.cos(TAU * u * 2) * phase)
          board.rotation.set(u * TAU * 2, u * TAU * 3, u * TAU)
          body.rotation.x = u * TAU
          body.position.y += 1.49 * phase
          break
      }
    }
    for (const l of limbs) {
      const { s, hip, knee, ankle, foot, shoulder, elbow } = l
      A.copy(pelvis.position)
      A.z += s * 0.158
      C.set(-0.032, 0.231, s * 0.334)
      C.y += phase * (s > 0 ? 0.15 : 0.48)
      C.z += phase * s * 0.23
      B.lerpVectors(A, C, 0.5)
      B.x += 0.5 * Math.sqrt(Math.max(0.018, 0.79 ** 2 - A.distanceToSquared(C)))
      B.z += s * 0.067
      bone(hip, A, B)
      knee.position.set(0, -1, 0)
      knee.scale.y = 1 / hip.scale.y
      const toC = C.clone().sub(B).applyQuaternion(q.copy(hip.quaternion).invert())
      toC.y /= hip.scale.y
      knee.scale.y = toC.length()
      knee.quaternion.setFromUnitVectors(down, toC.normalize())
      ankle.rotation.x = s * 0.053
      if (phase > 0.001) {
        if (foot.parent !== body) body.add(foot)
        foot.position.set(C.x, C.y - 0.173, C.z)
        foot.rotation.set(-s * phase * 0.6, -s * 0.235, 0)
      } else if (foot.parent !== board) {
        board.add(foot)
        foot.position.set(0, 0.058, s * 0.334)
        foot.rotation.set(0, -s * 0.235, 0)
      }
      const reach = grab * (s === (p.trickId === Trick.Indy || p.trickId === Trick.Method ? 1 : -1) ? 1 : 0)
      // A grab's IK quaternion also rotates the shoulder around its Y axis.
      shoulder.rotation.y = 0
      shoulder.rotation.x =
        -s * (0.23 + (air ? 0.68 : 0.06) + phase * 0.82 + s * lean * 0.27 + 0.07 * sway) * (1 - reach)
      shoulder.rotation.z = -0.26 + 0.12 * sway + reach * (p.trickId === Trick.Method ? -0.51 : 0.55)
      elbow.rotation.z = 0.69 + s * 0.15 + reach * 0.14
      if (s * shove > 0) {
        shoulder.rotation.x -= shove * 0.85
        elbow.rotation.z -= Math.abs(shove) * 0.36
      }
      if (p.trickId === Trick.NoseTail) shoulder.rotation.x += reach * 0.65
      if (plant && s < 0) {
        shoulder.rotation.x = 0.27
        shoulder.rotation.z = 2.92
        elbow.rotation.z = 0.04
      }
      // Solve shoulder and elbow in the chest frame against the chosen board edge.
      if (reach > 0.01 && p.trickId !== Trick.Stall) {
        const edge = p.trickId === Trick.Method ? -0.178 : 0.17
        reachPoint.set(
          edge,
          0.091,
          p.trickId === Trick.NoseTail ? -0.79 : p.trickId === Trick.Mute ? 0.1 : s * 0.12,
        )
        root.localToWorld(reachPoint)
        chest.worldToLocal(reachPoint)
        reachPoint.sub(shoulder.position)
        const bend = Math.acos(
          clamp((reachPoint.lengthSq() - 0.34 ** 2 - 0.406 ** 2) / (2 * 0.34 * 0.406), -1, 1),
        )
        const offset = Math.atan2(0.406 * Math.sin(bend), 0.34 + 0.406 * Math.cos(bend))
        q.setFromUnitVectors(down, reachPoint.normalize())
        q.multiply(new T.Quaternion().setFromAxisAngle(handAxis, -offset))
        shoulder.quaternion.slerp(q, reach)
        elbow.rotation.z = mix(elbow.rotation.z, bend, reach)
      }
    }
    dflutter += ((0.23 + Math.sin(t * 6) * 0.14 + p.speed * 0.013 - flutter) * 84 - 9 * dflutter) * dt
    flutter += dflutter * dt
    scarf.rotation.set(
      p.title ? 0.98 : 0.57 - flutter * 0.47 + 0.09 * Math.cos(7 * t),
      p.title ? -0.46 : 0.36,
      0.2,
    )
    tip.rotation.set(p.title ? 0.26 : 0.19 * Math.sin(t * 9) - flutter * 0.32, 0.25 * Math.cos(t * 6), 0.12)
    shadow.position.set(p.px, p.ground + 0.067, -p.pz)
    shadow.visible = true
    shadow.rotation.set(-Math.PI / 2 + (air ? -0.26 : p.pitch), p.yaw, 0)
    const lift = clamp((p.py - p.ground) / 12)
    shadow.scale.setScalar(1 + lift * 0.85)
    shadow.material.opacity = alpha * 0.68 * (1 - lift) ** 2
    root.visible = !p.flicker || Math.floor(t * 12) % 2 === 0
    if (root.visible) ambient.update(root)
    if (alpha !== lastAlpha) {
      for (const m of mats) {
        m.opacity = alpha
        m.transparent = alpha < 1
        m.depthWrite = alpha >= 1
        if ((lastAlpha === 1) !== (alpha === 1)) m.needsUpdate = true
      }
      lastAlpha = alpha
    }
  }
  return {
    root,
    shove(direction) {
      side = direction
      shoveAt = performance.now() / 1000
    },
    hide() {
      shadow.visible = root.visible = false
    },
    board,
    update,
    recolor(c) {
      jacket.color.set(c)
      jacket.color.lerp(new T.Color(0x75462f),.22)
      trim.color.set(c).multiplyScalar(0.6)
    },
    dispose() {
      root.removeFromParent()
      shadow.removeFromParent()
      root.traverse((o) => {
        if (o instanceof T.Mesh) o.geometry.dispose()
      })
      shadow.geometry.dispose()
      shadow.material.dispose()
      mats.forEach((m) => m.dispose())
    },
  }
}


