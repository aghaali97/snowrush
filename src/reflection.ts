import * as T from 'three'
import type { Mountain } from './mountain'

const target = new T.WebGLRenderTarget(1, 1)
const matrix = new T.Matrix4(),
  plane = new T.Plane()
const eye = new T.Vector3(),
  rotation = new T.Quaternion(),
  up = new T.Vector3()
const point = new T.Vector3(),
  dir = new T.Vector3(),
  size = new T.Vector2()
const clip = new T.Vector4(),
  corner = new T.Vector4()
export const mirror = {
  reflectionMap: { value: null as T.Texture | null },
  reflectionMatrix: { value: matrix },
  reflectionPlane: { value: new T.Vector4() },
  reflecting: { value: 0 },
}
export function releaseMirror() {
  mirror.reflectionMap.value = null
  mirror.reflecting.value = 0
  target.dispose()
}
export function reflectSlope(
  renderer: T.WebGLRenderer,
  scene: T.Scene,
  camera: T.PerspectiveCamera,
  mountain: Mountain,
  ground: T.Material,
  x: number,
  z: number,
  enabled: boolean,
) {
  mirror.reflecting.value = 0
  if (!enabled) return
  const c = mountain.course
  let ahead = -1
  for (let d = 0; d <= 44; d += 4) {
    const cx = x + c.center(z + d) - c.center(z)
    if ([0, -10, 10].some((offset) => reflectivity(c.surface(cx + offset, z + d)) > 0)) {
      ahead = d
      break
    }
  }
  if (ahead < 0) return
  const s = z + Math.max(3, ahead),
    px = x + c.center(s) - c.center(z)
  const n = plane.normal
    .set((c.height(px - 3, s) - c.height(px + 3, s)) / 6, 1, (c.height(px, s + 5) - c.height(px, s - 5)) / 10)
    .normalize()
  plane.constant = -point.set(px, c.height(px, s), -s).dot(n)
  const distance = plane.distanceToPoint(camera.position)
  if (distance < 0.18) return
  renderer.getDrawingBufferSize(size)
  target.setSize(Math.ceil(size.x / 2), Math.ceil(size.y / 2))
  eye.copy(camera.position)
  rotation.copy(camera.quaternion)
  up.copy(camera.up)
  camera.getWorldDirection(dir).reflect(n)
  camera.position.addScaledVector(n, -2 * distance)
  camera.up.set(0, 1, 0).applyQuaternion(rotation).reflect(n)
  camera.lookAt(dir.add(camera.position))
  camera.updateMatrixWorld()
  // Move the near plane onto the reflecting patch to exclude geometry below it.
  mirror.reflectionPlane.value.set(n.x, n.y, n.z, plane.constant)
  plane.applyMatrix4(camera.matrixWorldInverse)
  clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant)
  corner.set(Math.sign(clip.x), Math.sign(clip.y), 1, 1).applyMatrix4(camera.projectionMatrixInverse)
  clip.multiplyScalar(2 / clip.dot(corner))
  const e = camera.projectionMatrix.elements
  e[2] = clip.x
  e[6] = clip.y
  e[10] = clip.z + 1
  e[14] = clip.w
  matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  const shadows = renderer.shadowMap.autoUpdate
  try {
    renderer.shadowMap.autoUpdate = false
    ground.visible = false
    mountain.sky.position.copy(camera.position)
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    mirror.reflectionMap.value = target.texture
    mirror.reflecting.value = 1
  } finally {
    renderer.setRenderTarget(null)
    renderer.shadowMap.autoUpdate = shadows
    ground.visible = true
    camera.position.copy(eye)
    camera.up.copy(up)
    camera.quaternion.copy(rotation)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    mountain.sky.position.copy(eye)
  }
}
export function reflectivity(s: { base: number; condition: number }) {
  return s.base === 3
    ? 1
    : s.base === 4
      ? 0.48
      : s.base === 7 && s.condition !== 0
        ? 0.38
        : s.base === 2 && s.condition === 2
          ? 0.25
          : 0
}
