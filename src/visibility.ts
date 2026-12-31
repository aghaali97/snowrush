import * as T from 'three'

// One camera test per frame, shared by the course and multiplayer visuals.
export class View {
  readonly camera = new T.Frustum()
  private projection = new T.Matrix4()
  private shadows?: T.Frustum
  private eye = new T.Vector3()
  private blockers: T.Box3[] = []
  update(camera: T.Camera, sun: T.DirectionalLight) {
    this.eye.copy(camera.position)
    this.blockers.length = 0
    camera.updateMatrixWorld()
    this.camera.setFromProjectionMatrix(
      this.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    this.shadows = undefined
    if (sun.castShadow) {
      // A tree outside the screen can still cast a shadow across the trail.
      sun.updateMatrixWorld()
      sun.target.updateMatrixWorld()
      sun.shadow.updateMatrices(sun)
      this.shadows = sun.shadow.getFrustum()
    }
  }
  // Only solid axis-aligned facades qualify. Project onto the plane one
  // metre downhill from the eye. This test is independent of camera tilt.
  addFacade(box: T.Box3) {
    const e = this.eye,
      d = e.z - box.max.z
    if (d < 1 || d > 170 || !this.camera.intersectsBox(box)) return
    this.blockers.push(box)
  }
  private hidden(box: T.Box3) {
    if (!this.blockers.length) return false
    const e = this.eye,
      near = e.z - box.max.z,
      far = e.z - box.min.z
    if (near <= 1) return false
    const l = box.min.x - e.x,
      r = box.max.x - e.x
    const b = box.min.y - e.y,
      t = box.max.y - e.y
    const left = l / (l < 0 ? near : far),
      right = r / (r > 0 ? near : far)
    const bottom = b / (b < 0 ? near : far),
      top = t / (t > 0 ? near : far)
    for (const wall of this.blockers) {
      const d = e.z - wall.max.z
      if (d >= near - 0.1) continue
      // Require the entire silhouette to fit inside one face with margin.
      if (
        left * d + e.x > wall.min.x + 0.1 &&
        right * d + e.x < wall.max.x - 0.1 &&
        bottom * d + e.y > wall.min.y + 0.1 &&
        top * d + e.y < wall.max.y - 0.1
      )
        return true
    }
    return false
  }
  intersects(box: T.Box3, casts = true) {
    return (
      (this.camera.intersectsBox(box) && !this.hidden(box)) || !!(casts && this.shadows?.intersectsBox(box))
    )
  }
  casts(box: T.Box3) {
    return !!this.shadows?.intersectsBox(box)
  }
}

// Keep a stable source for each instance. Rewrite GPU slots only when their
// occupant changes, so unchanged views require no instance buffer uploads.
export class StaticBatch {
  private readonly casts: boolean
  private extra?: T.InstancedBufferAttribute
  private bounds: T.Box3[]
  private slots: Int32Array
  private colors: T.Color[]
  constructor(
    readonly mesh: T.InstancedMesh,
    private data: [T.Matrix4, number, T.Vector4?][],
  ) {
    const g = mesh.geometry
    this.casts = mesh.castShadow
    if (data[0][2]) {
      this.extra = new T.InstancedBufferAttribute(new Float32Array(data.length * 4), 4)
      this.extra.setUsage(T.DynamicDrawUsage)
      g.setAttribute('instanceFinish', this.extra)
    }
    if (!g.boundingBox) g.computeBoundingBox()
    this.bounds = data.map(([matrix]) => g.boundingBox!.clone().applyMatrix4(matrix))
    this.slots = new Int32Array(data.length).fill(-1)
    this.colors = data.map(([, color]) => new T.Color(color))
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    // The camera and shadow passes share the compacted list. Keep the full
    // batch bounds stable even when the first rendered frame has few trees.
    mesh.boundingBox = new T.Box3()
    for (const box of this.bounds) mesh.boundingBox.union(box)
    mesh.boundingSphere = mesh.boundingBox.getBoundingSphere(new T.Sphere())
    mesh.setColorAt(0, this.colors[0])
    mesh.instanceColor!.setUsage(T.DynamicDrawUsage)
  }
  cull(view: View) {
    const mesh = this.mesh
    mesh.visible = view.intersects(mesh.boundingBox!, this.casts)
    if (!mesh.visible) return
    mesh.castShadow = false
    let count = 0,
      dirty = false
    for (let i = 0; i < this.bounds.length; i++) {
      if (!view.intersects(this.bounds[i], this.casts)) continue
      if (this.casts && !mesh.castShadow && view.casts(this.bounds[i])) mesh.castShadow = true
      if (this.slots[count] !== i) {
        this.slots[count] = i
        mesh.setMatrixAt(count, this.data[i][0])
        mesh.setColorAt(count, this.colors[i])
        if (this.extra) this.data[i][2]!.toArray(this.extra.array, count * 4)
        dirty = true
      }
      count++
    }
    mesh.count = count
    mesh.visible = count > 0
    if (dirty) mesh.instanceMatrix.needsUpdate = mesh.instanceColor!.needsUpdate = true
    if (dirty && this.extra) this.extra.needsUpdate = true
  }
}

// Both the slope and ridgeline are triangles ordered in strips. Trim just
// the hidden ends, retaining a single draw and shared normals at the seams.
export class Strips {
  private boxes: T.Box3[] = []
  private world = new T.Box3()
  constructor(
    private mesh: T.Mesh,
    private stride: number,
  ) {
    const { index, attributes } = mesh.geometry
    const p = attributes.position,
      point = new T.Vector3()
    const count = index ? index.count : p.count
    for (let start = 0; start < count; start += stride) {
      const box = new T.Box3()
      for (let i = start; i < Math.min(count, start + stride); i++) {
        box.expandByPoint(point.fromBufferAttribute(p, index ? index.getX(i) : i))
      }
      this.boxes.push(box)
    }
  }
  cull(view: View, offset?: T.Vector3) {
    let first = this.boxes.length,
      last = -1
    for (let i = 0; i < this.boxes.length; i++) {
      const box = this.boxes[i]
      if (!view.camera.intersectsBox(offset ? this.world.copy(box).translate(offset) : box)) continue
      first = Math.min(first, i)
      last = i
    }
    this.mesh.visible = last >= first
    if (this.mesh.visible)
      this.mesh.geometry.setDrawRange(first * this.stride, (last - first + 1) * this.stride)
  }
}
