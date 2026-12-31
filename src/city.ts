import * as T from 'three'
import type { Course } from './terrain'
type P = [number, number, number]
interface Builder {
  block(color: number, p: P, s: P): void
  beam(color: number, a: P, b: P, w: number, d?: number): void
  add(g: T.BufferGeometry, m: T.Material, color: number, p: P, size: P, yaw: number, finish: T.Vector4): void
}
const tower = new T.BoxGeometry()
const facade = new T.MeshStandardMaterial({ roughness: 0.7 })
// Windows use floor and bay coordinates, so tall towers have more floors
// instead of stretched windows. Filter narrow mullions at distance.
facade.onBeforeCompile = (shader) => {
  shader.vertexShader =
    'attribute vec4 instanceFinish; varying vec4 bays;\n' +
    shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
    #include <begin_vertex>
    bays=vec4(uv*instanceFinish.xy,instanceFinish.z+normal.x*17.,instanceFinish.w);
  `,
    )
  shader.fragmentShader =
    'varying vec4 bays;\n' +
    shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        `
    #include <color_fragment>
    vec2 cell=floor(bays.xy);
    vec2 q=fract(bays.xy);
    vec2 aa=clamp(fwidth(bays.xy),.009,.4);
    float seed=fract(sin(dot(cell,vec2(13.23,78.23))+bays.z)*4375.37);
    vec2 margin=vec2(.055,.105)+bays.w*vec2(.09,.095);
    vec2 edge=min(q,1.-q);
    vec2 inset=smoothstep(margin-aa,margin+aa,edge);
    float glass=inset.x*inset.y;
    float frame=1.-smoothstep(.008,.014+aa.x,abs(q.x-.5));
    float lightOn=smoothstep(.895,.91,seed);
    vec3 pane=mix(vec3(.034,.073,.13),vec3(.26,.435,.58),.35*q.y+.5*seed);
    pane*=mix(1.,.52,step(.74,q.y)*step(seed,.52));
    pane=mix(pane,vec3(.93,.65,.31),lightOn);
    pane*=1.-.56*frame;
    vec3 wall=diffuseColor.rgb*(.68+.31*smoothstep(.03,.21,1.-q.y));
    wall*=.72+.28*smoothstep(.01,.04+aa.x,edge.x);
    float sill=1.-smoothstep(.016,.032+aa.y,abs(q.y-margin.y+.035));
    wall=mix(wall,vec3(.81,.89,.98),sill*.73);
    diffuseColor.rgb=mix(wall,pane,glass);
    totalEmissiveRadiance+=glass*lightOn*vec3(.5,.235,.067)*(1.-frame);
  `,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `
    #include <roughnessmap_fragment>
    roughnessFactor=mix(.81,.29,glass);
  `,
      )
}
export function building(
  b: Builder,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  near: boolean,
) {
  const id = Math.abs(Math.floor(z * 17 + x * 3)),
    style = id % 5
  const tint = [0x83969f, 0xc4b8a6, 0x617884, 0xb1bfd2, 0x998575][style]
  const top = y + h
  b.add(
    tower,
    facade,
    tint,
    [x, y + h / 2, -z],
    [w, h, d],
    0,
    new T.Vector4(Math.round(w / 2.15), Math.max(2, Math.round(h / 3.3)), id % 173, style * 0.24),
  )
  b.block(0xe6f2fc, [x, top + 0.13, -z], [w + 0.54, 0.33, d + 0.54])
  if (!near) return
  b.block(0x354450, [x, top - 0.28, -z], [w + 0.35, 0.48, d + 0.35])
  const rx = x + ((id % 3) - 1) * 1.4
  b.block(0x657481, [rx, top + 1, -z], [4, 1.8, 4.6])
  b.block(0xeaf5ff, [rx, top + 2, -z], [4.35, 0.27, 4.95])
  if (id % 3 === 0) b.block(0x374555, [rx, top + 3.2, -z], [0.09, 4, 0.09])
  for (const side of [-1, 1]) {
    for (const end of [-1, 1])
      b.block(0x586878, [x + side * w * 0.49, y + h / 2, -z + end * d * 0.49], [0.39, h, 0.39])
    if (style >= 3)
      for (let f = 1; f < h / 3.3 - 1; f += 2) {
        const level = y + (f * h) / Math.round(h / 3.3)
        b.block(0xaebcc9, [x + side * (w / 2 + 0.51), level, -z], [1.18, 0.22, d * 0.8])
        b.block(0x394c60, [x + side * (w / 2 + 1), level + 0.5, -z], [0.12, 0.84, d * 0.8])
      }
  }
}
export function bridge(b: Builder, c: Course, z: number) {
  const center = c.center(z),
    half = c.width(z) + 4,
    deck = c.base(z) + 13.6
  const steel = 0x324958,
    paint = 0xb74b27,
    snow = 0xe3f4ff
  const pos = (u: number, y: number, d: number): P => [center + half * u, deck + y, -z + d]
  b.block(steel, pos(0, 0, 0), [half * 2 + 6, 1, 4.6])
  b.block(snow, pos(0, 0.55, 0), [half * 2 + 6, 0.18, 4.8])
  for (const side of [-1, 1]) {
    b.block(0x9199a2, pos(side, -10, 0), [3.2, 19, 5])
    b.block(0x566574, pos(side, -1.3, 0), [5, 1.4, 5.6])
    const d = side * 2.18
    b.block(paint, pos(0, -0.36, d), [half * 2, 0.24, 0.47])
    b.block(steel, pos(0, 1.85, d), [half * 2, 0.12, 0.15])
    const arch = (u: number) => pos(u, 0.6 + 7.4 * (1 - u * u), d)
    for (let i = 0; i <= 24; i++) {
      const u = i / 12 - 1
      b.beam(steel, pos(u, 0.45, d), pos(u, 1.85, d), 0.075)
      if (i < 24) b.beam(paint, arch(u), arch(u + 1 / 12), 0.43, 0.52)
      if (i % 2 === 0) {
        b.beam(steel, pos(u, 0.38, d), arch(u), 0.094)
        if (side === 1) {
          b.block(steel, pos(u, -0.57, 0), [0.22, 0.3, 4.7])
          if (Math.abs(u) < 0.72)
            b.block(steel, arch(u).map((v, i) => (i === 2 ? -z : v)) as P, [0.19, 0.24, 4.5])
        }
      }
    }
  }
}
