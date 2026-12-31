import * as T from 'three'
import { rng, TAU } from './constants'
import { clamp } from '../shared/protocol'
import { NoiseField } from './noise'
import { snowVisibility } from './occlusion'
import { alpineRadiance, daylight, skyWindow } from './hdri'
import SkyWorker from './sky.worker?worker&inline'
type Point = [number, number, number]
export class Facets {
  positions: number[] = []
  colors: number[] = []
  tri(a: Point, b: Point, c: Point, color: number | T.Color) {
    const co = typeof color === 'number' ? new T.Color(color) : color
    this.positions.push(...a, ...b, ...c)
    for (let i = 0; i < 3; i++) this.colors.push(co.r, co.g, co.b)
  }
  geometry() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    g.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    g.computeVertexNormals()
    return g
  }
}
export function fir(lod: boolean) {
  const m = new Facets(),
    random = rng(332)
  function layer(y: number, r: number, h: number, col: number, scallop: number) {
    const n = lod ? 6 : 12,
      v: Point[] = []
    for (let i = 0; i < n; i++) {
      const angle = (i * TAU) / n + y,
        rr = r * (1 - random() * 0.17)
      v.push([Math.cos(angle) * rr, y + random() * 0.16 + scallop * (i % 2), Math.sin(angle) * rr])
    }
    for (let i = 0; i < n; i++)
      m.tri(v[(i + 1) % n], v[i], [0, y + h, 0], new T.Color(col).multiplyScalar(0.81 + random() * 0.22))
  }
  layer(0, 0.24, 5, 0x3c3843, 0)
  for (let i = 0; i < (lod ? 3 : 6); i++) {
    const t = i / (lod ? 3 : 6),
      y = 0.65 + 5.7 * t,
      w = 1.83 - t * 1.38,
      h = 3.4 - t * 1.84
    layer(y, w, h, 0x153e53, 0.28)
    layer(y + 0.27, w * 0.98, h * 0.98, i % 2 ? 0xe8f5ff : 0xc2e1f9, 0.32)
  }
  return m.geometry()
}
export function paint(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas')
  cv.width = w
  cv.height = h
  draw(cv.getContext('2d')!)
  const t = new T.CanvasTexture(cv)
  t.colorSpace = T.SRGBColorSpace
  t.anisotropy = 4
  return t
}
export function snowMaps() {
  const random = rng(232)
  const field = new NoiseField(137)
  const finish = new ImageData(512, 512)
  const relief = new Float32Array(512 * 512)
  const map = paint(512, 512, (c) => {
    const pixels = c.createImageData(512, 512)
    for (let y = 0; y < 512; y++) {
      for (let x = 0; x < 512; x++) {
        const u = x / 512,
          v = y / 512
        const warp = field.tile(u, v, 4, 4) * 0.023 + field.tile(u, v, 8, 16) * 0.006
        const across = u + warp
        const ridge = 1 - Math.abs(field.tile(across, v, 32, 8))
        relief[y * 512 + x] =
          field.tile(across, v, 16, 8) * 0.59 +
          ridge * ridge * 0.27 +
          field.tile(across, v, 64, 16) * 0.17 +
          field.tile(across, v, 128, 64) * 0.09
      }
    }
    // Bake the small-scale relief once, including the wraparound derivatives.
    for (let i = 0; i < relief.length; i++) {
      const dx = relief[(i & ~511) + ((i + 1) & 511)] - relief[(i & ~511) + ((i - 1) & 511)]
      const dy = relief[(i + 512) & 262143] - relief[(i - 512) & 262143]
      const grain = (random() - 0.5) * 17 + (random() > 0.982 ? 24 : 0)
      const light = relief[i] * 7 + (dx - 0.6 * dy) * 61 + grain
      pixels.data[i * 4] = 241 + light
      pixels.data[i * 4 + 1] = 247 + light * 0.84
      pixels.data[i * 4 + 2] = 253 + light * 0.54
      pixels.data[i * 4 + 3] = 255

      // Exposed ridges stay frosty while wind-scoured troughs polish smooth.
      // Tie these details to the same texels as the diffuse snow, without
      // baking the directional shading into the roughness channel.
      const u = (i % 512) / 512,
        v = Math.floor(i / 512) / 512
      const crust = field.tile(u + 0.375, v + 0.125, 8, 8)
      const striation = field.tile(u + 0.008 * relief[i], v, 128, 8)
      const wear = relief[i] * 0.31 + crust * 0.19 + striation * 0.11 + grain * 0.006
      const value = 255 * clamp(0.46 + wear, 0.035, 0.98)
      finish.data[4 * i] = finish.data[4 * i + 1] = finish.data[4 * i + 2] = value
      finish.data[4 * i + 3] = 255
    }
    c.putImageData(pixels, 0, 0)
  })
  const roughnessMap = paint(512, 512, (c) => c.putImageData(finish, 0, 0))
  roughnessMap.name = 'Frostline roughness'
  roughnessMap.colorSpace = T.NoColorSpace
  const aoMap = new T.DataTexture(snowVisibility(relief, 512), 512, 512, T.RedFormat)
  aoMap.name = 'Frostline ambient occlusion'
  aoMap.colorSpace = T.NoColorSpace
  aoMap.flipY = map.flipY
  aoMap.anisotropy = map.anisotropy
  aoMap.magFilter = T.LinearFilter
  aoMap.needsUpdate = true
  for (const texture of [map, roughnessMap, aoMap]) {
    texture.wrapS = texture.wrapT = T.RepeatWrapping
    texture.minFilter = T.LinearMipmapLinearFilter
    texture.generateMipmaps = true
  }
  return { map, roughnessMap, aoMap }
}

// Pack two seamless cloud layers into one texture. Even on mobile the sky needs
// only two filtered texture reads per pixel, independent of the octave count.
function cloudMap() {
  const n = new NoiseField(90421)
  const bytes = new Uint8Array(512 * 512 * 2)
  for (let i = 0; i < bytes.length / 2; i++) {
    const u = (i % 512) / 512,
      v = Math.floor(i / 512) / 512
    const x = u + n.tile(u, v, 4, 4) * 0.047
    const y = v + n.tile(u + 0.36, v, 4, 4) * 0.037
    const base = n.tile(x, y, 8, 8)
    const body =
      0.51 * base +
      0.24 * n.tile(x, y, 16, 16) +
      0.14 * n.tile(x, y, 32, 32) +
      0.075 * n.tile(x, y, 64, 64) +
      0.035 * n.tile(x, y, 128, 128)
    const veil = 0.58 * n.tile(x, y, 8, 32) + 0.28 * n.tile(x, y, 16, 64) + 0.14 * n.tile(x, y, 32, 128)
    bytes[i * 2] = 127.5 * (1 + body)
    bytes[i * 2 + 1] = 127.5 * (1 + veil)
  }
  const map = new T.DataTexture(bytes, 512, 512, T.RGFormat)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}
export class Skyline extends T.Group {
  private sky: T.ShaderMaterial
  readonly panorama: T.DataTexture
  private worker?: Worker
  private detail?: T.DataTexture
  private loadedAt = Infinity
  constructor(compact: boolean) {
    super()
    const width = compact ? 512 : 1024
    const radiance = alpineRadiance(width)
    const pixels = new Uint16Array(width * width * 2)
    for (let i = 0, j = 0; i < radiance.length; i += 3, j += 4) {
      pixels[j] = T.DataUtils.toHalfFloat(radiance[i])
      pixels[j + 1] = T.DataUtils.toHalfFloat(radiance[i + 1])
      pixels[j + 2] = T.DataUtils.toHalfFloat(radiance[i + 2])
      pixels[j + 3] = 0x3c00
    }
    const hdr = (this.panorama = new T.DataTexture(pixels, width, width / 2, T.RGBAFormat, T.HalfFloatType))
    hdr.name = 'Frostline · Alpine daylight'
    hdr.mapping = T.EquirectangularReflectionMapping
    hdr.colorSpace = T.LinearSRGBColorSpace
    hdr.wrapS = T.RepeatWrapping
    hdr.minFilter = hdr.magFilter = T.LinearFilter
    hdr.needsUpdate = true
    this.sky = new T.ShaderMaterial({
      side: T.BackSide,
      depthWrite: false,
      uniforms: {
        time: { value: 0 },
        clouds: { value: cloudMap() },
        panorama: { value: hdr },
        horizon: { value: hdr },
        sharpness: { value: 0 },
        bounds: { value: new T.Vector4(skyWindow.left, skyWindow.bottom, skyWindow.span, skyWindow.rise) },
        sunDir: { value: new T.Vector3(...daylight) },
      },
      vertexShader:
        'varying vec3 ray;void main(){ray=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `
   varying vec3 ray;uniform float time;
   #include <common>
   uniform sampler2D clouds, panorama, horizon;
   uniform vec4 bounds;
   uniform float sharpness;
   uniform vec3 sunDir;
   void main(){
    vec3 d=normalize(ray);
    vec2 uv=equirectUv(d);
    // Keep the landscape and solar disk registered to the lighting probe.
    float cover=smoothstep(.16,.36,d.y)*smoothstep(.06,.28,distance(d,sunDir));
    uv.x+=.009*cover*sin(time*.074);
    vec3 col=texture2D(panorama,uv).rgb;
    vec2 tile=(uv-bounds.xy)/bounds.zw;
    vec2 fade=smoothstep(vec2(0.),vec2(.05),min(tile,1.-tile));
    col=mix(col,texture2D(horizon,tile).rgb,sharpness*fade.x*fade.y);
    vec2 p=d.xz/(.18+max(.01,d.y))*vec2(.196,.235);
    vec2 drift=vec2(-.0035,.00063)*time;
    float mist=texture2D(clouds,p*.80+drift*.46).g;
    float cloud=texture2D(clouds,p+drift+vec2(.21,.43)).r;
    col=mix(col,vec3(1.03,1.15,1.32),cover*(.075*smoothstep(.46,.78,mist)+.12*smoothstep(.48,.8,cloud)));
    // Only compress the display copy. The material lighting stays scene-linear.
    vec3 excess=max(vec3(0.),col-.6);
    col=min(col,vec3(.6))+.4*(1.-exp(-2.5*excess));
    gl_FragColor=vec4(col,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
   }`,
    })
    const dome = new T.Mesh(new T.SphereGeometry(560, 40, 20), this.sky)
    dome.renderOrder = -10
    dome.frustumCulled = false
    this.add(dome)
    if (typeof Worker !== 'undefined') {
      try {
        const job = (this.worker = new SkyWorker())
        job.onmessage = ({ data }) => {
          const texture = (this.detail = new T.DataTexture(
            data.pixels,
            data.width,
            data.height,
            T.RGBAFormat,
            T.HalfFloatType,
          ))
          texture.colorSpace = T.LinearSRGBColorSpace
          texture.magFilter = texture.minFilter = T.LinearFilter
          texture.needsUpdate = true
          this.sky.uniforms.horizon.value = texture
          this.loadedAt = performance.now() / 1000
          job.terminate()
          this.worker = undefined
        }
        job.onerror = () => {
          job.terminate()
          this.worker = undefined
        }
        job.postMessage(compact)
      } catch {
        this.worker?.terminate()
      }
    }
  }
  update(camera: T.Camera, time: number) {
    this.position.copy(camera.position)
    this.sky.uniforms.time.value = time
    this.sky.uniforms.sharpness.value = clamp((time - this.loadedAt) * 2.5)
  }
  dispose() {
    this.worker?.terminate()
    this.detail?.dispose()
    this.panorama.dispose()
    this.sky.uniforms.clouds.value.dispose()
  }
}

