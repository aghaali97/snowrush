import { building, bridge } from './city'
import * as T from 'three'
import { mirror, reflectivity } from './reflection'
import { Course, railAt, ringColors, type Pickup } from './terrain'
import { CHUNK, rng, peakAt, mix, TAU } from './constants'
import { surfaces } from './surfaces'
import { Skyline, paint, snowMaps, fir } from './scenery'
import { GroundVisibility, type Footprint } from './occlusion'
import { SEED, Surface } from '../shared/protocol'
import { StaticBatch, Strips, type View } from './visibility'
export { Course } from './terrain'
type Pos = [number, number, number]
const UP = new T.Vector3(0, 1, 0)
const box = new T.BoxGeometry(),
  rock = new T.DodecahedronGeometry(1, 0),
  tree = fir(false),
  smallTree = fir(true)
const mat = new T.MeshStandardMaterial({ roughness: 0.77, side: T.DoubleSide }),
  treeMat = new T.MeshLambertMaterial({ side: T.DoubleSide, vertexColors: true })
const glowMat = new T.MeshBasicMaterial({
  transparent: true,
  opacity: 0.5,
  depthWrite: false,
  blending: T.AdditiveBlending,
  map: paint(96, 96, (c) => {
    const g = c.createRadialGradient(48, 48, 0, 48, 48, 48)
    g.addColorStop(0, 'white')
    g.addColorStop(0.52, '#8afaff88')
    g.addColorStop(1, '#75eaff00')
    c.fillStyle = g
    c.fillRect(0, 0, 96, 96)
  }),
})
const panelMap = paint(768, 128, (c) => {
  c.fillStyle = '#152441'
  c.fillRect(0, 0, 768, 128)
  c.fillStyle = '#ff5723'
  for (let i = 0; i < 4; i++) c.fillRect(i * 24, 0, 12, 128)
  c.fillStyle = 'white'
  c.font = 'italic 1000 70px Arial'
  c.textAlign = 'center'
  c.fillText('F R O S T L I N E', 416, 90)
})
const flagMap = paint(128, 512, (c) => {
  c.fillStyle = '#ff5018'
  c.fillRect(0, 0, 128, 512)
  c.fillStyle = '#fff'
  for (const y of [28, 76, 124]) {
    c.beginPath()
    c.moveTo(15, y + 38)
    c.lineTo(64, y)
    c.lineTo(113, y + 38)
    c.lineTo(113, y + 60)
    c.lineTo(64, y + 22)
    c.lineTo(15, y + 60)
    c.fill()
  }
  c.translate(64, 487)
  c.rotate(-Math.PI / 2)
  c.font = 'italic 1000 46px Arial'
  c.fillText('FROSTLINE', 0, 15)
})
const express = new T.MeshBasicMaterial({
  map: paint(384, 112, (c) => {
    c.fillStyle = '#192e4e'
    c.fillRect(0, 0, 384, 112)
    c.font = 'italic 900 52px Arial'
    c.fillStyle = '#e5ff37'
    c.fillText('EXPRESS  »', 24, 75)
  }),
  side: T.DoubleSide,
})
// Repeat edge texels into the gutters so distant signs retain their colors.
const atlas = paint(1024, 640, (c) => {
  for (const [map, x, y] of [
    [panelMap, 32, 32],
    [flagMap, 864, 32],
    [express.map!, 32, 224],
  ] as const) {
    const img = map.image as HTMLCanvasElement
    const { width: w, height: h } = img
    for (const [u, sw, dx, dw] of [
      [0, 1, -32, 32],
      [0, w, 0, w],
      [w - 1, 1, w, 32],
    ])
      for (const [v, sh, dy, dh] of [
        [0, 1, -32, 32],
        [0, h, 0, h],
        [h - 1, 1, h, 32],
      ])
        c.drawImage(img, u, v, sw, sh, x + dx, y + dy, dw, dh)
  }
})
const rect = (x: number, y: number, w: number, h: number) =>
  new T.Vector4(x / 1024, 1 - (y + h) / 640, w / 1024, h / 640)
const banner = rect(32, 32, 768, 128),
  flag = rect(864, 32, 128, 512),
  lineSign = rect(32, 224, 384, 112)
const signMat = new T.MeshBasicMaterial({ map: atlas, side: T.DoubleSide })
signMat.onBeforeCompile = (shader) => {
  shader.vertexShader =
    'attribute vec4 instanceFinish;\n' +
    shader.vertexShader.replace(
      '#include <uv_vertex>',
      '#include <uv_vertex>\n vMapUv=instanceFinish.xy+uv*instanceFinish.zw;',
    )
}
const signGeo = new T.PlaneGeometry()
const plane = new T.PlaneGeometry(),
  glint = new T.BoxGeometry()
const groundMaps = snowMaps()
export const groundMat = new T.MeshStandardMaterial({
  ...groundMaps,
  aoMapIntensity: 0.76,
  roughness: 1,
  vertexColors: true,
})
// Three reads the green channel into roughnessFactor. Center that sample around
// the surface's mean so filtering into the distance preserves the material.
const mappedFinish = `#include <roughnessmap_fragment>
  roughnessFactor = clamp(vFinish.x + (roughnessFactor - .5) * vFinish.y, .055, 1.);
`
groundMat.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, mirror)
  shader.vertexShader =
    'attribute vec3 scatterTint; varying vec3 vScatter;\n' +
    'attribute float skyAccess; varying float vSkyAccess; attribute vec3 finishRough; varying vec2 vFinish; varying vec4 patchWorld;\n' +
    shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n vScatter=scatterTint; vFinish=finishRough.xy; vSkyAccess=skyAccess; patchWorld=vec4(position,finishRough.z);',
    )
  shader.fragmentShader =
    'varying vec3 vScatter;\n' +
    'varying float vSkyAccess; varying vec2 vFinish; varying vec4 patchWorld; uniform mat4 reflectionMatrix; uniform vec4 reflectionPlane; uniform float reflecting; uniform sampler2D reflectionMap;\n' +
    shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', mappedFinish)
      .replace(
        '#include <aomap_fragment>',
        `
        #include <aomap_fragment>
        reflectedLight.indirectDiffuse *= vSkyAccess;
        reflectedLight.indirectSpecular *= vSkyAccess;
      `,
      )
      .replace(
        '#include <opaque_fragment>',
        `
        // Roll off the sun's specular peak while retaining the underlying ice color.
        vec3 spec = totalSpecular;
        float peak = max(max(spec.r,spec.g),spec.b);
        outgoingLight = totalDiffuse + totalEmissiveRadiance +
          spec / (1. + 1.55 * max(0., peak - .08));
        // Approximate forward scattering in snow grains and ice. Wrap the
        // sun around grazing slopes and limit the lift in bright whites.
        #if NUM_DIR_LIGHTS > 0
          vec3 toSun = directionalLights[0].direction;
          vec3 toEye = normalize(vViewPosition);
          float forwardLight = max(0.,dot(-toEye,toSun));
          float rim = 1.-clamp(dot(normal,toEye),0.,1.);
          float wrap = smoothstep(-.48,.32,dot(normal,toSun));
          float scatter = .18 + rim*rim*(.26 + .76*forwardLight*forwardLight)*(.35+.65*wrap);
          outgoingLight += vScatter * scatter * vSkyAccess * max(vec3(0.),1.-outgoingLight);
        #endif
        if(reflecting > .5 && patchWorld.w > .01){
          vec4 p = vec4(patchWorld.xyz,1.);
          vec4 projected = reflectionMatrix*p;
          vec2 st = projected.xy/max(.001,projected.w)*.5+.5;
          vec2 border = smoothstep(vec2(0.),vec2(.065),min(st,1.-st));
          float fade = border.x*border.y*(1.-smoothstep(25.,48.,projected.w));
          fade *= 1.-smoothstep(.35,2.,abs(dot(p,reflectionPlane)));
          float fresnel = pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
          float weight = patchWorld.w*fade*(.24+.47*fresnel)*(1.-smoothstep(.08,.54,roughnessFactor));
          outgoingLight=mix(outgoingLight,texture2D(reflectionMap,st).rgb,weight);
        }
        vec3 highlights = max(outgoingLight - .76, vec3(0.));
        outgoingLight = min(outgoingLight,vec3(.76)) + .24 * highlights / (.24 + highlights);
        #include <opaque_fragment>
      `,
      )
}
const ring = new T.TorusGeometry(2.48, 0.155, 8, 42),
  trimRing = new T.TorusGeometry(2.24, 0.045, 6, 36)
const chrome = new T.MeshStandardMaterial({ metalness: 0.28, roughness: 0.23, emissive: 0x111622 }),
  lightMat = new T.MeshBasicMaterial()
const flakeGeometry = (() => {
  const shape = new T.Shape()
  for (let i = 0; i < 6; i++) {
    const a = (i * TAU) / 6
    for (const [x, y] of [
      [-0.08, 0.15],
      [-0.08, 0.34],
      [-0.225, 0.45],
      [-0.19, 0.53],
      [-0.07, 0.45],
      [-0.06, 0.72],
      [0.06, 0.72],
      [0.07, 0.45],
      [0.19, 0.53],
      [0.225, 0.45],
      [0.08, 0.34],
      [0.08, 0.15],
    ]) {
      const u = x * Math.cos(a) + y * Math.sin(a),
        v = -x * Math.sin(a) + y * Math.cos(a)
      if (!i && x === -0.08 && y === 0.15) shape.moveTo(u, v)
      else shape.lineTo(u, v)
    }
  }
  shape.closePath()
  return new T.ExtrudeGeometry(shape, {
    depth: 0.062,
    bevelSize: 0.016,
    bevelThickness: 0.017,
    bevelSegments: 1,
  })
})()
class Batch {
  objects = new Map<T.BufferGeometry, { material: T.Material; data: [T.Matrix4, number, T.Vector4?][] }>()
  tmp = new T.Object3D()
  add(
    geo: T.BufferGeometry,
    m: T.Material,
    color: number,
    pos: Pos,
    size: Pos,
    rot: number | T.Quaternion = 0,
    finish?: T.Vector4,
  ) {
    if (!this.objects.has(geo)) this.objects.set(geo, { material: m, data: [] })
    const o = this.tmp
    o.position.set(...pos)
    o.scale.set(...size)
    if (typeof rot === 'number') o.rotation.set(0, rot, 0)
    else o.quaternion.copy(rot)
    o.updateMatrix()
    this.objects.get(geo)!.data.push([o.matrix.clone(), color, finish])
  }
  block(color: number, p: Pos, s: Pos, rot: number | T.Quaternion = 0) {
    this.add(box, mat, color, p, s, rot)
  }
  beam(color: number, a: Pos, b: Pos, w: number, d = w, surf = -1) {
    const delta = new T.Vector3(...b).sub(new T.Vector3(...a))
    this.add(
      surf < 0 ? box : steelGeo,
      surf < 0 ? mat : steelMat,
      color,
      [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
      [w, delta.length(), d],
      new T.Quaternion().setFromUnitVectors(UP, delta.normalize()),
      finishes[surf],
    )
  }
  flush(group: Section) {
    for (const [g, { material, data }] of this.objects) {
      const own = !!data[0][2]
      const mesh = new T.InstancedMesh(own ? g.clone() : g, material, data.length)
      mesh.userData.unique = own
      mesh.castShadow = g !== smallTree && g !== signGeo
      mesh.receiveShadow = g !== signGeo
      group.batches.push(new StaticBatch(mesh, data))
      group.add(mesh)
    }
  }
}
function panel(batch: Batch, tile: T.Vector4, pos: Pos, w: number, h: number, yaw = 0) {
  batch.add(signGeo, signMat, 0xffffff, pos, [w, h, 1], yaw, tile)
}
function terrain(c: Course, z0: number, far: boolean) {
  const positions: number[] = [],
    colors: number[] = [],
    uv: number[] = [],
    indices: number[] = [],
    rough: number[] = [],
    scatter: number[] = []
  const n = far ? 28 : 64,
    count = far ? 25 : 80
  for (let j = 0; j <= count; j++) {
    const z = z0 + (CHUNK * j) / count,
      center = c.center(z),
      width = c.width(z)
    for (let i = 0; i <= n; i++) {
      const u = (i / n) * 2 - 1,
        dx = width * u * (1 + Math.pow(Math.abs(u), 12) * 0.55),
        x = center + dx
      const y = c.height(x, z),
        s = c.surface(x, z)
      const patch = c.drifts.sample(x * 0.13 - z * 0.035, z * 0.094 + 12)
      const shade = c.drifts.sample(x * 0.039, z * 0.037 + 46)
      const color = new T.Color(s.color).multiplyScalar(s.tint * (0.954 + patch * 0.046 + shade * 0.078))
      color.r *= 1 + shade * 0.042
      const painted = c.ramp(x, z) > 0.1 && Math.abs(dx - c.rampLane(z)) > 3.4
      if (painted) color.set(0xff601e)
      const grain = painted ? 0 : (1 - s.condition * 0.16) * (1 + patch * 0.15)
      if (s.base === Surface.Ice) {
        if (c.cave(z)) scatter.push(0.005 * grain, 0.092 * grain, 0.24 * grain)
        else scatter.push(0.02 * grain, 0.21 * grain, 0.29 * grain)
      } else {
        const snow =
          grain *
          (s.base === Surface.Deep
            ? 1.4
            : s.base === Surface.Packed
              ? 1
              : s.base === Surface.Hardpack || s.base === Surface.Crust
                ? 0.47
                : 0)
        scatter.push(0.066 * snow, 0.103 * snow, 0.135 * snow)
      }
      if (c.cave(z)) color.multiply(new T.Color(0x76b8ea))
      positions.push(x, y, -z)
      colors.push(color.r, color.g, color.b)
      uv.push(x / 10, z / 10)
      rough.push(s.rough * (0.965 + 0.035 * patch), s.roughSpan, reflectivity(s))
      if (i < n && j < count) {
        const a = i + j * (n + 1)
        indices.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1)
      }
    }
  }
  const g = new T.BufferGeometry()
  for (const [attr, values, size] of [
    ['position', positions, 3],
    ['color', colors, 3],
    ['uv', uv, 2],
    ['finishRough', rough, 3],
    ['scatterTint', scatter, 3],
  ] as const)
    g.setAttribute(attr, new T.Float32BufferAttribute(values, size))
  g.setIndex(indices)
  g.computeVertexNormals()
  const t = new T.Mesh(g, groundMat)
  t.receiveShadow = true
  t.userData.unique = true
  return { mesh: t, strips: new Strips(t, n * 6 * 5), visibility: new GroundVisibility(g, z0, n, count) }
}
const steelGeo = new T.BoxGeometry()
const finishes = surfaces.map(
  (s) => new T.Vector4(s.rough, s.roughSpan, s.base === Surface.Rail ? 0.31 : 0, 0),
)
const steelMat = new T.MeshStandardMaterial({
  roughnessMap: groundMaps.roughnessMap,
  aoMap: groundMaps.aoMap,
  aoMapIntensity: 0.28,
})
steelMat.onBeforeCompile = (shader) => {
  shader.vertexShader =
    'attribute vec4 instanceFinish; varying vec3 vRail;\n' +
    shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n vRail=instanceFinish.xyz;',
    )
  shader.fragmentShader =
    'varying vec3 vRail;\n' +
    shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', mappedFinish.replaceAll('vFinish', 'vRail'))
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=vRail.z;')
}
const dark = 0x15314c,
  orange = 0xff5219,
  yellow = 0xffcf1f
class Section extends T.Group {
  facades: T.Box3[] = []
  batches: StaticBatch[] = []
  private strips: Strips
  private bounds = new T.Box3()
  footprints: Footprint[] = []
  visibility: GroundVisibility
  pickups: { mesh: T.InstancedMesh; list: Pickup[]; type: number }[] = []
  constructor(
    c: Course,
    readonly start: number,
    readonly far: boolean,
    finish: number,
  ) {
    super()
    const batch = new Batch(),
      rand = rng(c.seed + start),
      end = start + 100
    const ground = terrain(c, start, far)
    this.add(ground.mesh)
    this.strips = ground.strips
    this.visibility = ground.visibility
    const shade = (x: number, z: number, rx: number, rz: number, strength: number) => {
      this.footprints.push({ x, z, rx, rz, strength })
    }
    const city = start >= 4000,
      inside = start >= 2600 && start < 3100
    if (city) {
      if ([4100, 4700, 5300, 5700].includes(start)) bridge(batch, c, start + 39)
      const skyline = rng(c.seed + start + 832)
      for (let j = 0; j < 35; j++) {
        const side = j % 2 === 0 ? 1 : -1,
          z = start + skyline() * 100,
          x = c.center(z) + side * (52 + skyline() * 98)
        const y = c.base(z) - 45,
          h = 39 + skyline() * 69,
          w = 6 + skyline() * 15
        building(batch, x, y, z, w, h, 9, false)
        this.facades.push(
          new T.Box3(new T.Vector3(x - w / 2, y, -z - 4.5), new T.Vector3(x + w / 2, y + h, -z + 4.5)),
        )
        if (j % 4 === 0) batch.block(0x536f8a, [x, y + h, -z], [3, 16, 3])
      }
    }
    for (const side of [-1, 1]) {
      for (let j = 0; j < (far ? 15 : 38); j++) {
        const z = start + rand() * 100,
          x = c.center(z) + (c.width(z) + rand() * 9 + 1) * side,
          y = c.height(x, z) - 1
        const k = 0.73 + rand() * 1.36
        if (inside) {
          shade(x, z, 11, 12, 0.37)
          batch.add(rock, mat, 0x407297, [x, y, -z], [6, 11 + k * 5, 7], rand() * 3)
        } else if (city && j % 3 === 0) {
          shade(x, z, 12, 13, 0.68)
          const h = 9 + rand() * 43
          this.facades.push(
            new T.Box3(new T.Vector3(x - 4.5, y - 5, -z - 5), new T.Vector3(x + 4.5, y + h - 5, -z + 5)),
          )
          building(batch, x, y - 5, z, 9, h, 10, !far)
        } else {
          shade(x, z, k * 4, k * 4, 0.64)
          if (j % 6 === 0) batch.add(rock, mat, 0x617594, [x, y, -z], [k * 2, k * 3, k * 2], rand() * 3)
          else batch.add(far ? smallTree : tree, treeMat, 0xffffff, [x, y, -z], [k, k, k], rand() * TAU)
        }
      }
      for (let i = 0; i < 10; i++) {
        const z = start + i * 10,
          x = c.center(z) + side * (c.width(z) - 0.6),
          y = c.height(x, z)
        if (inside) {
          batch.add(rock, mat, i % 2 ? 0x3d6487 : 0x466e98, [c.center(z), c.base(z) + 21, -z], [57, 9, 17], 0)
          batch.block(0x70faff, [x * 0.36 + c.center(z) * 0.64, c.base(z) + 11.9, -z], [0.4, 0.48, 8])
          if (i % 3 === 0) {
            const half = c.width(z),
              mid = c.center(z),
              floor = c.base(z)
            if (side > 0) batch.block(dark, [mid, floor + 10.6, -z], [half * 2, 1, 1])
            batch.block(dark, [x, floor + 6.5, -z], [1.3, 14, 1.3])
            batch.beam(0x1e465e, [x, floor + 4, -z], [x - side * 6, floor + 10.6, -z], 0.86)
            batch.add(glint, lightMat, 0x88faff, [x - side * 1.03, floor + 4, -z], [0.25, 6, 0.46])
            batch.add(glint, lightMat, 0x9ffcff, [mid + side * 6, floor + 10.08, -z], [6, 0.16, 0.9])
          }
        } else {
          shade(x, z, 2.1, 2.1, 0.33)
          batch.block(i % 3 ? dark : orange, [x, y + 0.9, -z], [0.24, 2.5, 0.24])
          const x1 = c.center(z + 10) + side * (c.width(z + 10) - 0.6),
            y1 = c.height(x1, z + 10)
          for (const h of [0.62, 1.27])
            batch.beam(i % 3 ? dark : orange, [x, y + h, -z], [x1, y1 + h, -z - 10], 0.13)
          if (i % 4 === 0) {
            batch.block(dark, [x, y + 2.4, -z], [0.1, 5.3, 0.1])
            panel(batch, flag, [x - side * 0.51, y + 3.4, -z], 1, 3.9, -side * 0.45)
          }
        }
      }
    }
    for (const h of c.hazards)
      if (h.z >= start && h.z < end) {
        shade(h.x, h.z, 3.8 * h.r, 4.2 * h.r, 0.76)
        if (h.kind === 0) batch.add(tree, treeMat, 0xffffff, [h.x, h.y - 0.35, -h.z], [h.r, h.r, h.r], h.x)
        else if (h.kind === 1)
          batch.add(rock, mat, 0x54687d, [h.x, h.y, -h.z], [h.r * 1.36, h.r * 1.6, h.r * 1.5], h.z)
        else batch.block(0x9eaebe, [h.x, h.y + 0.25, -h.z], [h.r * 2, 1.35, h.r * 3])
      }
    for (const r of c.rails)
      if (r.start >= start && r.start < end) {
        const col = new T.Color(surfaces[r.surf].color).multiplyScalar(surfaces[r.surf].tint).getHex()
        for (let j = 0; j < 12; j++) {
          const z = mix(r.start, r.end, j / 12),
            next = mix(r.start, r.end, (j + 1) / 12),
            a = railAt(r, z),
            b = railAt(r, next)
          const w = [0.16, 0.72, 0.35, 0.94, 0.145][r.kind],
            h = r.kind === 3 ? 1.2 : r.kind === 2 ? 0.79 : 0.16
          const gap = Math.max(0, a.y - c.height(a.x, z) - h)
          shade(
            (a.x + b.x) * 0.5,
            (z + next) * 0.5,
            1.32 + w,
            (next - z) * 1.25,
            (0.34 + w * 0.31) / (1 + gap * gap),
          )
          batch.beam(col, [a.x, a.y - h / 2, -z], [b.x, b.y - h / 2, -next], w, h, r.surf)
          if (r.kind !== 1)
            batch.beam(
              r.kind === 4 ? yellow : orange,
              [a.x, a.y, -z],
              [b.x, b.y, -next],
              w + 0.04,
              0.05,
              r.surf,
            )
          if (r.kind === 1) {
            batch.beam(
              0xbd662f,
              [a.x + 0.39, a.y + 0.41, -z],
              [b.x + 0.39, b.y + 0.41, -next],
              0.095,
              0.28,
              r.surf,
            )
            if (j % 4 === 0) batch.block(dark, [a.x + 0.39, a.y + 0.22, -z], [0.075, 0.61, 0.1])
          }
          if (j % 3 === 0 || j === 11) {
            const floor = c.height(a.x, z)
            shade(a.x, z, 1.62, 1.62, 0.37)
            batch.block(
              dark,
              [a.x, (floor + a.y) / 2 - 0.1, -z],
              [0.13, Math.max(0.3, a.y - floor + 0.22), 0.13],
            )
          }
        }
      }
    const gate = (z: number, finishGate: boolean) => {
      const x = c.center(z),
        y = c.height(x, z),
        w = finishGate ? 25 : 15
      for (const s of [-1, 1]) {
        shade(x + w * s, z, 3, 3, 0.72)
        batch.block(dark, [x + w * s, y + 3, -z], [0.71, 10, 0.85])
        batch.block(orange, [x + w * s, y + 1, -z], [1.2, 4, 1.1])
        panel(batch, flag, [x + (w - 0.97) * s, y + 4.6, -z + 0.12], 1.4, 4.7)
      }
      batch.block(dark, [x, y + 7, -z], [w * 2, 0.68, 0.67])
      panel(batch, banner, [x, y + 6.86, -z + 0.5], 13, 2.16)
      if (finishGate)
        for (let j = -24; j <= 24; j++)
          batch.block(j % 2 ? dark : 0xffffff, [x + j, c.height(x + j, z) + 0.09, -z], [1, 0.14, 1])
    }
    if (start === Math.floor((finish - 0.5) / 100) * 100) gate(finish - 0.5, true)
    if (start > 0 && start % 2000 === 0) gate(start + 50, false)
    if (start === 100) gate(start + 10, false)
    if (start >= 0 && !inside && start % 300 === 0) {
      const z = start + 66,
        x = c.center(z)
      for (const s of [-1, 1]) {
        const px = x + s * 22,
          y = c.height(px, z)
        shade(px + s * 0.62, z, 1.65, 1.65, 0.35)
        panel(batch, flag, [px, y + 3.25, -z], 1.24, 5.1, -s * 0.34)
        batch.block(dark, [px + s * 0.62, y + 2.85, -z], [0.09, 6.2, 0.09])
      }
    }
    if (start >= 0 && start % 400 === 0 && !inside) {
      const z = start + 93,
        x = c.center(z) + 14.5,
        y = c.height(x, z)
      panel(batch, lineSign, [x, y + 2.74, -z], 4.5, 1.32, -0.18)
      batch.block(dark, [x - 1.84, y + 1.32, -z - 0.45], [0.14, 3.2, 0.14])
    }
    if (start === 0) {
      for (const s of [-1, 1]) {
        for (const dz of [4, 12]) {
          const x = s * (4.96 + dz * 0.38),
            y = c.height(x, dz)
          shade(x, dz, 1.62, 1.62, 0.45)
          batch.block(dark, [x, y + 1.84, -dz], [0.052, 4.34, 0.052])
          panel(batch, flag, [x + s * 0.416, y + 2.25, -dz], 0.84, 3.25, -s * 0.24)
          batch.block(orange, [x, y + 0.29, -dz], [0.25, 0.82, 0.25])
        }
        for (let i = 0; i < 12; i++) {
          const z = 3 + rand() * 28,
            x = s * (15 + rand() * 13),
            k = 0.56 + rand() * 0.73
          shade(x, z, 4.1 * k, 4.1 * k, 0.69)
          batch.add(tree, treeMat, 0xffffff, [x, c.height(x, z) - 0.3, -z], [k, k, k], rand() * 6)
        }
      }
    }
    if (start % 800 === 0 && !inside && start >= 0) {
      const o = c.center(start),
        h = c.base(start)
      const point = (i: number): Pos => [o + i, h + 9.65 + i * 0.175, -start - 27 + i * 0.245]
      batch.beam(dark, point(-70), point(65), 0.069)
      for (const i of [-39, -19, 4.9, 24, 48]) {
        const [x, y, z] = point(i)
        batch.block(dark, [x, y - 0.87, z], [0.089, 1.85, 0.089])
        batch.block(orange, [x, y - 2.43, z], [2.54, 1.86, 1.63], 0.25)
        batch.block(dark, [x, y - 2.22, z], [2.62, 1.04, 1.69], 0.25)
        batch.block(0xf1fbff, [x, y - 1.48, z], [2.6, 0.12, 1.71], 0.25)
        for (const s of [-1, 1])
          batch.block(orange, [x + s * 0.69, y - 2.18, z + 0.92 - s * 0.18], [0.081, 1.5, 0.09])
      }
    }
    batch.flush(this)
    const list = c.items.filter((item) => item.z >= start && item.z < end)
    for (const [geo, material, type] of [
      [flakeGeometry, lightMat, 0],
      [plane, glowMat, 1],
      [ring, chrome, 2],
      [trimRing, lightMat, 3],
    ] as const) {
      const items = list.filter((p) => (p.mult === 1) === type < 2)
      if (!items.length) continue
      const mesh = new T.InstancedMesh(geo, material, items.length)
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      // Include the full rotation, glow plane and vertical bob even before
      // any instance matrices have been written.
      const bounds = new T.Box3()
      for (const p of items) bounds.expandByPoint(new T.Vector3(p.x, p.y, -p.z))
      mesh.boundingBox = bounds.expandByScalar(type < 2 ? 2.6 : 2.9)
      mesh.boundingSphere = bounds.getBoundingSphere(new T.Sphere())
      items.forEach((p, i) =>
        mesh.setColorAt(i, new T.Color(type < 2 ? 0xbffaff : type === 3 ? 0xffffff : ringColors[p.mult])),
      )
      this.add(mesh)
      this.pickups.push({ list: items, mesh, type })
    }
    // Sections and their instance matrices are authored in world space.
    this.bounds.setFromObject(this)
  }
  animate(time: number, view: View) {
    this.visible = view.intersects(this.bounds)
    if (!this.visible) return
    this.strips.cull(view)
    for (const batch of this.batches) batch.cull(view)
    const o = Section.helper
    for (const { mesh, list, type } of this.pickups) {
      mesh.visible = view.camera.intersectsBox(mesh.boundingBox!) && list.some((p) => !p.taken)
      if (!mesh.visible) continue
      list.forEach((p, i) => {
        o.position.set(p.x, p.y + 0.18 * Math.sin(time * 2 + p.z), -p.z)
        o.rotation.set(0, type === 0 ? Math.sin(time * 2 + p.z) * 1.2 : 0, type === 0 ? time * 0.78 : 0)
        o.scale.setScalar(p.taken ? 0 : type === 1 ? 3.3 : 1)
        o.updateMatrix()
        mesh.setMatrixAt(i, o.matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
    }
  }
  static helper = new T.Object3D()
  dispose() {
    this.removeFromParent()
    for (const o of this.children) {
      if (o instanceof T.InstancedMesh) o.dispose()
      if (o.userData.unique) (o as T.Mesh).geometry.dispose()
    }
  }
}
export class Mountain {
  course: Course
  sky: Skyline
  sections = new Map<number, Section>()
  end = 6000
  low = false
  constructor(
    private scene: T.Scene,
    seed = SEED,
    compact = false,
  ) {
    this.course = new Course(seed)
    this.sky = new Skyline(compact)
    scene.add(this.sky)
  }
  reset(seed: number, end: number) {
    if (this.course.seed !== seed) this.course = new Course(seed)
    this.course.reset()
    for (const s of this.sections.values()) s.dispose()
    this.sections.clear()
    this.end = end
  }
  update(z: number, camera: T.Camera, time: number, view: View) {
    const current = Math.floor(z / 100) * 100
    let changed = false
    for (const [k, s] of this.sections)
      if (k < current - 100 || k > current + (this.low ? 200 : 300)) {
        changed = true
        s.dispose()
        this.sections.delete(k)
      }
    for (let k = current - 100; k <= current + (this.low ? 200 : 300); k += 100) {
      const far = k > current + 100 || k < current - 1
      let s = this.sections.get(k)
      if (!s || s.far !== far) {
        changed = true
        s?.dispose()
        s = new Section(this.course, k, far, this.end)
        this.sections.set(k, s)
        this.scene.add(s)
      }
      for (const face of s.facades) view.addFacade(face)
    }
    for (const section of this.sections.values()) section.animate(time, view)
    if (changed) {
      for (const [k, s] of this.sections) {
        s.visibility.update([
          this.sections.get(k - CHUNK)?.footprints ?? [],
          s.footprints,
          this.sections.get(k + CHUNK)?.footprints ?? [],
        ])
      }
    }
    this.sky.update(camera, time)
    const fog = this.scene.fog as T.Fog
    fog.near = this.low ? 43 : 70
    fog.far = (this.low ? 160 : 261) - peakAt(z) * 14
    fog.color.set(this.course.cave(z) ? 0x477caa : 0xcce6fe)
  }
}
