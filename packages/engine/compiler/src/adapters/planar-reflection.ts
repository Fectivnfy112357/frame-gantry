/** 每个实例一份登记表。平面法线取表面局部空间，平面经过该对象原点。 */
export interface ReflectionSpec {
  id: string
  surface: unknown
  normal: [number, number, number]
  scale?: number
}

export function reflectionPasses(
  T: any,
  renderer: any,
  scene: any,
  camera: any,
  width: number,
  height: number,
  drawView: (view: any) => void
) {
  const passes = new Map<string, ReturnType<typeof create>>()
  const readers = new Set<unknown>()
  function create(spec: ReflectionSpec) {
    const surface = spec.surface as any
    const scale = spec.scale === undefined ? 1 : spec.scale
    if (
      !surface?.isObject3D ||
      !Array.isArray(spec.normal) ||
      spec.normal.length !== 3 ||
      !spec.normal.every(Number.isFinite) ||
      !Math.hypot(...spec.normal) ||
      !Number.isFinite(scale) ||
      scale <= 0 ||
      scale > 1
    )
      throw new Error('E_REFLECTION_PLANE: ' + spec.id)
    const normal = new T.Vector3(...spec.normal).normalize()
    const plane = new T.Plane()
    const mirror = new T.PerspectiveCamera()
    const vp = new T.Matrix4()
    const clip = new T.Vector4()
    const corner = new T.Vector4()
    const aim = new T.Vector3()
    let target: any
    let depth = false
    let targetBound = false
    const consumers = new Map<unknown, Set<string>>()
    function resource(source: string, reader: unknown) {
      const channels = consumers.get(reader) ?? new Set<string>()
      channels.add(source)
      consumers.set(reader, channels)
      // A matrix depends on the adopted view and plane, not any raster pass.
      if (source === 'pass.viewProjection') return vp
      if (!target)
        target = new T.WebGLRenderTarget(
          Math.max(1, Math.round(width * scale)),
          Math.max(1, Math.round(height * scale)),
          { type: T.HalfFloatType }
        )
      if (source === 'pass.depth' && !depth) {
        target.depthTexture = new T.DepthTexture(target.width, target.height)
        depth = true
      }
      return source === 'pass.depth' ? target.depthTexture : target.texture
    }
    function draw() {
      if (!consumers.size) return
      if (!scene.getObjectById(surface.id)) throw new Error('E_REFLECTION_SURFACE: ' + spec.id)
      plane.set(normal, 0).applyMatrix4(surface.matrixWorld)
      const distance = plane.distanceToPoint(camera.position)
      if (!Number.isFinite(distance) || Math.abs(distance) < 1e-7) throw new Error('E_REFLECTION_CAMERA: ' + spec.id)
      if (distance < 0) plane.negate()
      mirror.copy(camera, false)
      mirror.position.addScaledVector(plane.normal, -2 * Math.abs(distance))
      mirror.up.set(0, 1, 0).transformDirection(camera.matrixWorld).reflect(plane.normal)
      camera.getWorldDirection(aim).reflect(plane.normal).add(mirror.position)
      mirror.lookAt(aim)
      mirror.updateMatrixWorld(true)
      // 在镜像相机空间把水面设为近裁剪面，剔除位于水下的几何。
      plane.applyMatrix4(mirror.matrixWorldInverse)
      clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant)
      corner.set(Math.sign(clip.x), Math.sign(clip.y), 1, 1).applyMatrix4(mirror.projectionMatrixInverse)
      const denominator = clip.dot(corner)
      if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-7)
        throw new Error('E_REFLECTION_PROJECTION: ' + spec.id)
      clip.multiplyScalar(2 / denominator)
      const p = mirror.projectionMatrix.elements
      p[2] = clip.x
      p[6] = clip.y
      p[10] = clip.z + 1
      p[14] = clip.w
      mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert()
      vp.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse)
      if (!target) return
      renderer.setRenderTarget(target)
      targetBound = true
      const gl = renderer.getContext?.()
      if (gl && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw new Error('E_REFLECTION_FRAMEBUFFER: ' + spec.id)
      drawView(mirror)
    }
    function releaseDepth(keepColor: boolean) {
      const texture = target?.depthTexture
      if (!texture) return
      target.depthTexture = null
      depth = false
      try {
        if (keepColor && targetBound) {
          // Three reattaches the backing depth renderbuffer at this bind;
          // deleting the sampled texture alone leaves the old FBO wiring.
          const prior = renderer.getRenderTarget()
          const face = renderer.getActiveCubeFace?.()
          const level = renderer.getActiveMipmapLevel?.()
          try {
            renderer.setRenderTarget(target)
          } finally {
            renderer.setRenderTarget(prior, face, level)
          }
        }
      } finally {
        texture.dispose()
      }
    }
    function releaseTarget() {
      releaseDepth(false)
      target?.dispose()
      target = undefined
      targetBound = false
    }
    function dispose() {
      releaseTarget()
      consumers.clear()
    }
    function release(reader: unknown) {
      if (!consumers.delete(reader)) return
      const active = [...consumers.values()]
      const needsDepth = active.some((c) => c.has('pass.depth'))
      const needsColor = active.some((c) => c.has('pass.color'))
      if (!needsColor && !needsDepth) releaseTarget()
      else if (!needsDepth) releaseDepth(true)
    }
    return { surface, draw, resource, release, dispose, active: () => consumers.size > 0, raster: () => !!target }
  }
  function register(spec: ReflectionSpec) {
    if (!spec || typeof spec.id !== 'string' || !spec.id.trim() || passes.has(spec.id))
      throw new Error('E_REFLECTION_ID: ' + spec?.id)
    passes.set(spec.id, create(spec))
  }
  const hasActiveViews = () => [...passes.values()].some((p) => p.raster())
  function render() {
    if (![...passes.values()].some((p) => p.active())) return
    scene.updateMatrixWorld(true)
    camera.updateMatrixWorld(true)
    if (!hasActiveViews()) {
      for (const pass of passes.values()) pass.draw()
      return
    }
    const previous = renderer.getRenderTarget()
    const hidden = new Set<any>()
    try {
      // 所有读取镜像目标的对象和反射面都从镜像绘制中排除，禁止多镜递归。
      for (const pass of passes.values()) if (pass.raster() && pass.surface.visible) hidden.add(pass.surface)
      scene.traverseVisible((o: any) => {
        if (Array.isArray(o.material) ? o.material.some((m: unknown) => readers.has(m)) : readers.has(o.material))
          hidden.add(o)
      })
      for (const o of hidden) o.visible = false
      for (const pass of passes.values()) pass.draw()
    } finally {
      for (const o of hidden) o.visible = true
      renderer.setRenderTarget(previous)
    }
  }
  return {
    register,
    render,
    hasActiveViews,
    readers,
    resource: (id: string, source: string, reader: unknown) => passes.get(id)?.resource(source, reader),
    release(reader: unknown) {
      for (const p of passes.values()) p.release(reader)
    },
    dispose() {
      readers.clear()
      for (const p of passes.values()) p.dispose()
      passes.clear()
    }
  }
}
