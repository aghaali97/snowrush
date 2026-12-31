import './style.css'
import { canPush } from '../shared/protocol'
import * as T from 'three'
import { State, SEED, clamp, bounds, type Fx, order, type Room } from '../shared/protocol'
import { STEP } from './constants'
import { Mountain, groundMat } from './mountain'
import { reflectSlope, releaseMirror } from './reflection'
import { View } from './visibility'
import { daylight } from './hdri'
import { createRider, type Pose } from './riderRig'
import { Lodge } from './lodge'
import { Hull } from './physics'
import type { Cue } from './tricks'
import { Weather } from './particles'
import { Sound, radios } from './audio'
import { Chase } from './camera'
import { Controls, mobile, neutral } from './controls'
import { Net } from './net'
import { Rivals } from './remoteRiders'
import { HUD, el, type Results } from './hud'

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const build = new URL(import.meta.url).pathname.split('/').pop()
  const root = new URL('../', import.meta.url)
  void navigator.serviceWorker.register(new URL('offline.js?v=' + build, root)).catch(() => {})
}
const scene = new T.Scene(),
  view = new View(),
  chase = new Chase(),
  camera = chase.camera
const renderer = new T.WebGLRenderer({
  canvas: el('world'),
  antialias: !mobile,
  precision: 'highp',
  powerPreference: 'high-performance',
  alpha: false,
})
renderer.setClearColor(0xcce7ff)
// Grade only the display pass. Radiance probes and shadow maps stay linear.
const graded = new URLSearchParams(location.search).get('grade') !== 'off'
if (graded) {
  T.ShaderChunk.tonemapping_pars_fragment = T.ShaderChunk.tonemapping_pars_fragment.replace(
    'vec3 CustomToneMapping( vec3 color ) { return color; }',
    `vec3 CustomToneMapping(vec3 color) {
      vec3 c = max(color, vec3(0.));
      float l = dot(c, vec3(.2126,.7152,.0722));
      float snow = smoothstep(.38,.92,l);
      float warmth = toneMappingExposure - 1.;
      c = mix(vec3(l),c,1.09-.055*snow);
      c *= mix(vec3(.81,.89,.98),vec3(1.04,1.012,.965),snow);
      c *= 1. + warmth * vec3(1.4,.25,-.75);
      vec3 high = max(c-.85,vec3(0.));
      return clamp(min(c,vec3(.85)) + .15*high/(.15+high),0.,1.);
    }`,
  )
  renderer.toneMapping = T.CustomToneMapping
}
renderer.shadowMap.type = T.PCFShadowMap
scene.add(camera)
scene.fog = new T.Fog(0xcce7ff, 50, 250)
const sun = new T.DirectionalLight(0xffeccd, 2.22),
  fill = new T.HemisphereLight(0xe0f2ff, 0xb6caff, 2.15)
sun.castShadow = true
sun.shadow.mapSize.set(1536, 1536)
// PCF uses a configurable radius in shadow texels, with the same tap count.
sun.shadow.radius = 2.45
sun.shadow.intensity = 0.83
Object.assign(sun.shadow.camera, { left: -13, right: 13, bottom: -13, top: 13, near: 0.25, far: 65 })
sun.shadow.camera.updateProjectionMatrix()
sun.shadow.normalBias = 0.021
sun.shadow.bias = -0.00028
scene.add(sun, sun.target, fill)
const lodge = new Lodge(),
  mountain = new Mountain(scene, SEED, mobile || navigator.hardwareConcurrency <= 3),
  rider = createRider(scene, lodge.color),
  effects = new Weather(scene, camera),
  audio = new Sound()
// Three prefilters the radiance into a cached roughness pyramid on first use.
// The visible sky still works on devices without floating-point render targets.
const ibl =
  renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float')
if (ibl) scene.environment = mountain.sky.panorama
const sunOffset = new T.Vector3(...daylight).multiplyScalar(27)
audio.mode = lodge.radio
let hull: Hull | undefined,
  online = false,
  go = 0,
  soloTime = 0,
  paused = false,
  result: Results | undefined,
  follow = '',
  lastCount = '',
  acc = 0,
  previous = performance.now()
let resizeTimer = 0,
  frame = 0,
  wake: WakeLockSentinel | null = null,
  slow = false,
  fpsTime = 0,
  frames = 0,
  readyTime = 0
const net = new Net(
  network,
  (msg) => hud.toast(msg),
  (id, fx, n) => {
    const v = rivals.map.get(id)
    if (v && v.distance < 85) audio.cue(fx, n, 0.44 * (1 - v.distance / 85))
  },
  ({ from, to, direction }) => {
    if (!online || !hull || result) return
    const model = (id: string) => (id === net.id ? rider : rivals.map.get(id)?.model)
    model(from)?.shove(direction)
    model(to)?.shove(-direction * 0.58)
    if (to !== net.id && from !== net.id) return
    const hit = to === net.id
    if (canPush(hull.state) && hull.invulnerable <= 0) hull.bump(direction * (hit ? 10 : -2))
    const name = net.room?.players.find((p) => p.id === (hit ? from : to))?.name ?? 'Rider'
    hud.toast(hit ? name + ' pushed you' : 'Pushed ' + name)
    audio.cue('knock')
    chase.shake = Math.max(chase.shake, hit ? 0.046 : 0.015)
  },
)
const rivals = new Rivals(scene, net, effects, audio)
const hud = new HUD(lodge, net, action)
const controls = new Controls(key)
const title: Pose = {
  px: 0,
  py: 0,
  pz: 0,
  pitch: -0.03,
  yaw: -1.0,
  roll: 0,
  lean: 0.06,
  crouch: 0.12,
  ground: 0,
  flex: 0,
  speed: 0,
  state: State.START_GATE,
  trickId: 0,
  uberId: 0,
  uberPhase: 0,
  title: true,
}
function quality() {
  const low =
    (mountain.low =
    effects.low =
      lodge.quality === 1 ||
      (lodge.quality === 0 && (mobile || slow || (navigator.hardwareConcurrency || 8) <= 3)))
  renderer.shadowMap.enabled = !mobile && !low
  if (low || mobile) releaseMirror()
  sun.castShadow = renderer.shadowMap.enabled
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, low ? (mobile ? 0.92 : 1) : mobile ? 1.25 : 1.5))
  renderer.setSize(innerWidth, innerHeight, false)
  chase.resize()
}
quality()
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer)
  resizeTimer = window.setTimeout(quality, 145)
})
async function lock() {
  if (!navigator.wakeLock || wake || document.hidden || !hull || paused || result) return
  try {
    wake = await navigator.wakeLock.request('screen')
    wake.addEventListener('release', () => (wake = null), { once: true })
  } catch {}
}
function unlock() {
  void wake?.release().catch(() => {})
  wake = null
}
function activate() {
  audio.unlock()
  void lock()
}
window.addEventListener('pointerdown', activate, { passive: true })
window.addEventListener('keydown', activate)
function network() {
  if (!hud) return
  hud.status()
  const r = net.room
  if (!r) {
    if (online) {
      clear()
      hud.multiplayer()
    }
    return
  }
  if (r.stage === 'run') {
    if (!online || go !== r.go) begin(true, r.options.track)
    return
  }
  if (r.stage === 'results' && hull && online) {
    if (!result) complete()
    else if (hud.page === 'result') hud.results(hull, result, r)
  } else if (r.stage === 'lobby' && hud.page !== 'multi') {
    clear()
    hud.multiplayer()
  }
}
function cue(fx: Cue, n = 1) {
  audio.cue(fx, n)
  if (online && ['ring', 'super', 'bail', 'bank', 'finish'].includes(fx))
    net.send({ type: 'event', fx: fx as Fx, value: n })
  if (!hull) return
  if (fx === 'landing' || fx === 'bail') {
    effects.spray(hull.pose(), hull.surf, fx === 'bail' ? 78 : 48, true)
    chase.shake = fx === 'bail' ? 0.19 : clamp(n * 0.005, 0.025, 0.118)
  } else if (fx === 'knock') chase.shake = 0.093
}
function clear() {
  hull = undefined
  result = undefined
  follow = ''
  paused = online = false
  go = 0
  acc = 0
  rivals.clear()
  net.buffers.clear()
  controls.clear()
  chase.reset()
  effects.reset()
  unlock()
}
function begin(mp: boolean, track: number) {
  const r = mp ? net.room : null
  clear()
  online = mp
  const { start, end } = bounds(track)
  mountain.reset(r?.seed ?? SEED, end)
  const lane = r ? (r.players.findIndex((p) => p.id === net.id) - (r.players.length - 1) / 2) * 1.54 : 0
  hull = new Hull(
    mountain.course,
    start,
    end,
    r?.options.stats === 'Equalized' ? Array(6).fill(6) : lodge.levels,
    cue,
    lane,
  )
  go = r?.go || 0
  soloTime = -3.04
  lastCount = ''
  hud.screen('run')
  previous = performance.now()
  void lock()
}
function complete() {
  if (!hull || result) return
  const r = online ? net.room : null,
    p = r?.players.find((p) => p.id === net.id)
  const done = r ? p?.finishMs != null : true
  const time = p?.finishMs ?? (online ? net.now() - go : soloTime * 1000)
  const rank = r ? orderPlayers(r) : 1
  result = {
    ...lodge.award(hull.tricks.score, hull.tricks.flakes, time / 1000, hull.end - hull.start, done),
    time,
    rank,
  }
  hud.results(hull, result, r)
  unlock()
  controls.clear()
}
function orderPlayers(r: Room) {
  return 1 + order(r).findIndex((p) => p.id === net.id)
}
function networkLeave() {
  clear()
  net.leave()
  hud.multiplayer()
}
function pause() {
  if (!hull || result) return
  controls.clear()
  if (hud.page === 'run') {
    paused = !online
    hud.pause(online)
    if (paused) unlock()
  } else {
    paused = false
    hud.screen('run')
    void lock()
  }
}
function cycle(n: number) {
  const others = net.room?.players.filter((p) => p.id !== net.id && p.finishMs === undefined) || []
  follow = others[(others.findIndex((p) => p.id === follow) + n + others.length) % others.length]?.id || ''
  chase.reset()
}
function key(k: string) {
  if (
    k === 'KeyF' &&
    online &&
    hud.page === 'run' &&
    hull &&
    net.room?.options.interaction === 'Soft Bump' &&
    canPush(hull.state) &&
    net.now() >= net.pushReady
  )
    net.send({ type: 'push' })
  if (k === 'KeyM') action('radio')
  if (k === 'Escape' || k === 'KeyP') {
    if (hud.page === 'run' || hud.page === 'pause') pause()
    else if (hud.page !== 'result' && hud.page !== 'title') action('back')
  }
  if (k === 'Enter' && hud.page === 'title') action('solo')
  if (hull && !online && k === 'KeyR' && ['run', 'pause', 'result'].includes(hud.page)) action('retry')
  if (online && hull?.state === State.FINISHED && ['ArrowLeft', 'ArrowRight'].includes(k))
    cycle(k === 'ArrowLeft' ? -1 : 1)
}
function action(s: string) {
  const r = net.room,
    me = r?.players.find((p) => p.id === net.id)
  if (s === 'prev' || s === 'next') {
    hud.track = (hud.track + (s === 'prev' ? 3 : 1)) % 4
    hud.screen('title')
  }
  if (s === 'solo' || s === 'restart' || s === 'retry') begin(false, hud.track)
  if (s === 'pause' || s === 'resume') pause()
  if (s === 'home') {
    clear()
    mountain.reset(SEED, 6000)
    hud.screen('title')
  }
  if (s === 'lodge' || s === 'help') {
    hud.last = hud.page
    s === 'lodge' ? hud.upgrades() : hud.help()
  }
  if (s === 'back') {
    if (hud.page === 'multi') {
      if (r) net.leave()
      action('home')
    } else if (hud.page === 'pause') pause()
    else if (hud.last === 'pause') hud.pause(online)
    else if (hud.last === 'result' && hull && result) hud.results(hull, result, null)
    else action('home')
  }
  if (s.startsWith('color')) {
    lodge.color = s.slice(5)
    rider.recolor(lodge.color)
    lodge.save()
    for (const e of document.querySelectorAll<HTMLElement>('.swatches button'))
      e.classList.toggle('selected', e.dataset.do === s)
  }
  if (s.startsWith('buy')) {
    const scroll = document.querySelector('.sheet')!.scrollTop
    lodge.buy(+s[3])
    hud.upgrades()
    document.querySelector('.sheet')!.scrollTop = scroll
  }
  if (s === 'radio') {
    lodge.radio = audio.mode = (lodge.radio + 1) % 4
    audio.apply()
    lodge.save()
    hud.radio()
    hud.toast(radios[lodge.radio])
    if (hud.page === 'pause') hud.pause(online)
  }
  if (s === 'quality') {
    slow = false
    quality()
  }
  if (s === 'full') {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    else void document.documentElement.requestFullscreen?.().catch(() => {})
  }
  if (s === 'multi') hud.multiplayer()
  if (s === 'create' || s === 'join' || s === 'quick') {
    net.send({
      type: s,
      name: lodge.name,
      color: lodge.color,
      code: (el('joincode') as HTMLInputElement).value,
    })
  }
  if (s === 'copy' && r) {
    const fallback = () => {
      const field = document.createElement('textarea')
      field.value = r.code
      document.body.append(field)
      field.select()
      const ok = document.execCommand('copy')
      field.remove()
      hud.toast(ok ? 'Room code copied' : r.code)
    }
    if (navigator.clipboard)
      void navigator.clipboard
        .writeText(r.code)
        .then(() => hud.toast('Room code copied'))
        .catch(fallback)
    else fallback()
  }
  if (s === 'ready') net.send({ type: 'ready', ready: !me?.ready })
  if (s === 'start' || s === 'rematch' || s === 'lobby') net.send({ type: s })
  if (s === 'leave') networkLeave()
  if (s === 'test') {
    if (r) {
      hud.track = r.options.track
      net.leave()
    }
    begin(false, hud.track)
  }
  if (s === 'left' || s === 'right') cycle(s === 'left' ? -1 : 1)
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    controls.clear()
    audio.suspend()
    unlock()
    if (!online && hud.page === 'run') pause()
  } else {
    previous = performance.now()
    if (!paused) activate()
  }
})
function loop(now: number) {
  const raw = Math.max(0, (now - previous) / 1000),
    dt = Math.min(raw, 0.05),
    time = now / 1000
  previous = now
  if (!slow && lodge.quality === 0 && !document.hidden && time > 2) {
    fpsTime += raw
    frames++
    if (fpsTime > 3.5) {
      if (frames / fpsTime < 42) {
        slow = true
        quality()
      }
      fpsTime = frames = 0
    }
  }
  const active = hull && !result && !paused
  if (hull && active) {
    acc += dt
    let elapsed = online ? (net.now() - go) / 1000 : soloTime
    while (acc >= STEP) {
      if (!online) {
        soloTime += STEP
        elapsed = soloTime
      }
      hull.step(hud.page === 'run' ? controls.read() : neutral(), elapsed >= 0)
      acc -= STEP
    }
    const count = elapsed < 0 ? String(Math.min(3, Math.ceil(-elapsed))) : elapsed < 0.72 ? 'GO!' : ''
    if (count && count !== lastCount) audio.cue(count === 'GO!' ? 'go' : 'tick')
    lastCount = count
    if (online) {
      net.snapshot(hull.snapshot(net.id, net.now()))
      rivals.update(hull, dt, time)
      if (
        hull.state === State.FINISHED &&
        !net.room?.players.some((p) => p.id === follow && p.finishMs == null)
      )
        cycle(1)
    }
    if (hull.state === State.FINISHED && !online) complete()
    if (now > readyTime) {
      hud.draw(hull, Math.max(0, elapsed) * 1000, count, follow)
      readyTime = now + 32
    }
  }
  const pose = hull?.pose() ?? title,
    focus = rivals.map.get(follow)?.pose ?? pose
  rider.update(pose, dt, time)
  if (hull) chase.update(focus, mountain.course, dt, !!hull.boost && !follow)
  else chase.title(time)
  const { px: x, py: y, pz: z } = focus
  sun.target.position.set(x, y, -z - 2)
  sun.position.copy(sun.target.position).add(sunOffset)
  const cave = mountain.course.cave(z)
  const exposure = cave ? 0.89 : z >= 4000 ? 1.055 : 1
  renderer.toneMappingExposure += (exposure - renderer.toneMappingExposure) * (1 - Math.exp(-dt * 3))
  sun.intensity = cave ? 0.14 : 2.48
  fill.intensity = cave ? 1.02 : ibl ? 1.52 : 2.66
  scene.environmentIntensity = cave ? 0.045 : 0.83
  view.update(camera, sun)
  mountain.update(z, camera, time, view)
  if (online && hull && active) rivals.render(focus, dt, time, follow, camera, view)
  effects.update(dt, time, focus, hull?.surf || 0, mountain.course, !!active, !!hull?.boost)
  audio.update(hull, !!active, rivals.volume, rivals.rail)
  reflectSlope(renderer, scene, camera, mountain, groundMat, x, z, !!hull && !mobile && !mountain.low)
  renderer.render(scene, camera)
  if (online && hull) rivals.labels(camera, hull, follow)
  frame = requestAnimationFrame(loop)
}
frame = requestAnimationFrame(loop)
window.addEventListener('pagehide', (e) => {
  if (e.persisted) return
  cancelAnimationFrame(frame)
  clearTimeout(resizeTimer)
  clear()
  net.dispose()
  audio.dispose()
  controls.dispose()
  rider.dispose()
  scene.environment = null
  mountain.sky.dispose()
  scene.traverse((o) => {
    if (o instanceof T.Mesh || o instanceof T.Line || o instanceof T.Points) {
      o.geometry.dispose()
      for (const m of [o.material].flat()) {
        m.map?.dispose()
        m.roughnessMap?.dispose()
        m.aoMap?.dispose()
        m.dispose()
      }
    }
  })
  renderer.dispose()
  releaseMirror()
})
