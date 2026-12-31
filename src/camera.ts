import * as T from 'three'
import type { Course } from './terrain'
import type { Pose } from './riderRig'
import { clamp, State } from '../shared/protocol'
import { mix } from './constants'
export class Chase {
  camera = new T.PerspectiveCamera(63, 1, 0.055, 735)
  shake = 0
  private tilt = 0
  private snap = true
  private target = new T.Vector3()
  private eye = new T.Vector3()
  resize() {
    this.camera.aspect = innerWidth / innerHeight
    this.camera.updateProjectionMatrix()
  }
  reset() {
    this.snap = true
    this.tilt = this.shake = 0
  }
  title(t: number) {
    const c = this.camera,
      a = c.aspect,
      small = a < 1
    c.fov = small ? 55 : 40
    const x = small ? -0.36 : -Math.min(1.39, a * 0.653)
    c.position.set(
      x + Math.sin(t * 0.19) * 0.072,
      small ? 1.21 : 1.18,
      small ? 3.75 : Math.max(4.14, 2.02 + 3.34 / a),
    )
    c.lookAt(x, small ? 0.91 : 1.042, -0.22)
    c.updateProjectionMatrix()
    this.snap = true
  }
  update(p: Pose, course: Course, dt: number, boost: boolean) {
    const c = this.camera,
      z = p.pz,
      x = p.px,
      air = clamp((p.py - p.ground) / 7),
      t = this.snap ? 1 : 1 - Math.exp(-dt * 8.5)
    const speed = clamp(p.speed / 33),
      cave = course.cave(z - 6)
    const back = 5.35 + speed * 0.88 + air * 1.92 + (boost ? 0.56 : 0)
    const curve = (course.center(z + 16) - course.center(z - 4)) / 20
    const behind = x - curve * back - p.lean * 0.95
    const upper = Math.max(p.py + 1.71 + p.speed * 0.017, course.height(behind, z - back) + 1.78)
    this.eye.set(behind, cave ? Math.min(upper, course.base(z - back) + 7.4) : upper, -z + back)
    const future = course.height(x + curve * 8, z + 8)
    const pitch = clamp((future - p.ground) / 8, -0.49, 0.12)
    const aim = p.py + 1.14 + pitch * 3.65 - air * 1.21
    this.target.set(x + curve * 4.8 + p.lean * 1.23, aim, -z - 4.8)
    c.position.lerp(this.eye, t)
    if (!this.snap) c.position.z = -z + back
    c.position.y = Math.max(c.position.y, course.height(c.position.x, -c.position.z) + 1.22)
    c.lookAt(this.target)
    this.tilt = mix(
      this.tilt,
      -p.lean * 0.081 + (p.state === State.STUMBLE ? Math.sin(z * 1.8) * 0.044 : 0),
      t,
    )
    c.rotateZ(this.tilt + this.shake * (Math.random() - 0.5))
    c.position.y += this.shake * (Math.random() - 0.5)
    this.shake *= Math.exp(-dt * 15)
    c.fov = mix(c.fov, 56 + speed * 11 + (boost ? 8 : 0) + air * 4, t)
    c.updateProjectionMatrix()
    this.snap = false
  }
}
