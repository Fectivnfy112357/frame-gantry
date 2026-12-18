import type { ChannelKind, createChannelLedger } from './channel-ledger.ts'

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
  drawView: (view: any) => void,
  ledger: ReturnType<typeof createChannelLedger>,
  instance: string
) {
  const passes = new Map<string, { surface: any; size: { width: number; height: number; pixelRatio: number } }>()
  const key = (id: string) => JSON.stringify([instance, 'reflection', id])
  const rasterDemand = (channels: ReadonlySet<ChannelKind>) => channels.has('pass.color') || channels.has('pass.depth')
  const readers = new Set<unknown>()
  function register(spec: ReflectionSpec) {
    if (!spec || typeof spec.id !== 'string' || !spec.id.trim() || passes.has(spec.id))
      throw new Error('E_REFLECTION_ID: ' + spec?.id)
    const { id, surface } = spec as ReflectionSpec & { surface: any }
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
    const size = {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
      pixelRatio: 1
    }
    const normal: ReflectionSpec['normal'] = [...spec.normal]
    passes.set(id, { surface, size })
    ledger.register(key(id), {
      order: 'reflection',
      channels: ['pass.viewProjection', 'pass.color', 'pass.depth'],
      create: () => create(surface, id, normal, size)
    })
  }
  function create(surface: any, id: string, n: ReflectionSpec['normal'], size: { width: number; height: number }) {
    const normal = new T.Vector3(...n).normalize()
    const plane = new T.Plane()
    const mirror = new T.PerspectiveCamera()
    const vp = new T.Matrix4()
    const clip = new T.Vector4()
    const corner = new T.Vector4()
    const aim = new T.Vector3()
    let target: any
    let targetBound = false
    function draw(_: number, demand: ReadonlySet<ChannelKind>) {
      if (!scene.getObjectById(surface.id)) throw new Error('E_REFLECTION_SURFACE: ' + id)
      plane.set(normal, 0).applyMatrix4(surface.matrixWorld)
      const distance = plane.distanceToPoint(camera.position)
      if (!Number.isFinite(distance) || Math.abs(distance) < 1e-7) throw new Error('E_REFLECTION_CAMERA: ' + id)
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
        throw new Error('E_REFLECTION_PROJECTION: ' + id)
      clip.multiplyScalar(2 / denominator)
      const p = mirror.projectionMatrix.elements
      p[2] = clip.x
      p[6] = clip.y
      p[10] = clip.z + 1
      p[14] = clip.w
      mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert()
      vp.multiplyMatrices(mirror.projectionMatrix, mirror.matrixWorldInverse)
      if (!rasterDemand(demand)) return
      if (rasterDemand(demand) && !target)
        target = new T.WebGLRenderTarget(size.width, size.height, { type: T.HalfFloatType })
      if (demand.has('pass.depth') && !target.depthTexture)
        target.depthTexture = new T.DepthTexture(target.width, target.height)
      renderer.setRenderTarget(target)
      targetBound = true
      const gl = renderer.getContext?.()
      if (gl && gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw new Error('E_REFLECTION_FRAMEBUFFER: ' + id)
      drawView(mirror)
    }
    function releaseDepth(keepColor: boolean) {
      const texture = target?.depthTexture
      if (!texture) return
      target.depthTexture = null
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
      const resource = target
      try {
        releaseDepth(false)
      } finally {
        target = undefined
        targetBound = false
        resource?.dispose()
      }
    }
    return {
      draw,
      value(channel: ChannelKind) {
        return channel === 'pass.viewProjection'
          ? vp
          : channel === 'pass.depth'
            ? target?.depthTexture
            : target?.texture
      },
      releaseChannels(remaining: ReadonlySet<ChannelKind>) {
        if (!rasterDemand(remaining)) releaseTarget()
        else if (!remaining.has('pass.depth')) releaseDepth(true)
      },
      dispose: releaseTarget
    }
  }

  const hasActiveViews = () => [...passes.keys()].some((id) => rasterDemand(ledger.demand(key(id))))
  function render() {
    if ([...passes.keys()].some((id) => ledger.demand(key(id)).size)) {
      scene.updateMatrixWorld(true)
      camera.updateMatrixWorld(true)
    }
    if (!hasActiveViews()) {
      ledger.draw('reflection')
      return
    }
    const previous = renderer.getRenderTarget()
    const face = renderer.getActiveCubeFace?.()
    const level = renderer.getActiveMipmapLevel?.()
    const hidden = new Set<any>()
    try {
      // Every reflection reader and reflecting surface is hidden from the mirror passes.
      for (const [id, pass] of passes)
        if (rasterDemand(ledger.demand(key(id))) && pass.surface.visible) hidden.add(pass.surface)
      scene.traverseVisible((o: any) => {
        if (Array.isArray(o.material) ? o.material.some((m: unknown) => readers.has(m)) : readers.has(o.material))
          hidden.add(o)
      })
      for (const o of hidden) o.visible = false
      ledger.draw('reflection')
    } finally {
      for (const o of hidden) o.visible = true
      renderer.setRenderTarget(previous, face, level)
    }
  }
  return {
    register,
    render,
    hasActiveViews,
    readers,
    resource(id: string, source: 'pass.color' | 'pass.depth' | 'pass.viewProjection', reader: string) {
      const pass = passes.get(id)
      if (!pass) return undefined
      return ledger.request({
        id: key(id),
        channel: source,
        reader,
        size: pass.size,
        colorSpace: 'linear-bt709',
        order: 'reflection',
        lifetime: 'instance'
      }).read
    }
  }
}
