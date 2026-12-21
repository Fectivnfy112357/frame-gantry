const viewNumbers = (camera: any): number[] => [
  camera.layers.mask,
  Number(camera.view?.enabled === true),
  ...(camera.view
    ? [
        camera.view.fullWidth,
        camera.view.fullHeight,
        camera.view.offsetX,
        camera.view.offsetY,
        camera.view.width,
        camera.view.height
      ]
    : []),
  ...camera.position.toArray(),
  ...camera.quaternion.toArray(),
  ...camera.up.toArray(),
  ...camera.scale.toArray(),
  ...(camera.isOrthographicCamera
    ? [camera.left, camera.right, camera.top, camera.bottom]
    : [camera.fov, camera.aspect, camera.filmGauge, camera.filmOffset]),
  camera.near,
  camera.far,
  camera.zoom,
  ...camera.matrixWorld.elements,
  ...camera.matrixWorldInverse.elements,
  ...camera.projectionMatrix.elements,
  ...camera.projectionMatrixInverse.elements
]

/** A repeated seek is a new publication, not a repeated write to the prior one. */
export function adoptedView(camera: any, owner: string) {
  let seal: number[] | undefined
  let unavailable = false
  return {
    invalidate() {
      seal = undefined
      unavailable = true
    },
    publish() {
      const next = viewNumbers(camera)
      if (!next.every(Number.isFinite)) {
        seal = undefined
        unavailable = true
        throw new Error('E_DOMAIN_CAMERA_COMMIT: invalid view at ' + owner)
      }
      seal = next
      unavailable = false
    },
    read() {
      if (unavailable) throw new Error('E_DOMAIN_CAMERA_COMMIT: no adopted view for this sample at ' + owner)
      if (seal) {
        const current = viewNumbers(camera)
        if (current.length !== seal.length || current.some((value, i) => value !== seal![i]))
          throw new Error('E_DOMAIN_CAMERA_LATE_WRITE: adopted view changed at ' + owner)
      }
      return camera
    }
  }
}

const renderHooks = ['onBeforeRender', 'onAfterRender', 'onBeforeShadow', 'onAfterShadow'] as const

/**
 * Three calls render hooks while the view is live. Check at callback return,
 * before Three can use a modified camera for culling/drawing. Material/shader
 * preparation may still run. This is not a sandbox for arbitrary JS or nested renderer calls.
 */
export function renderWithAdoptedView(
  three: any,
  scene: any,
  camera: any,
  owner: string,
  readFinal: () => unknown,
  draw: () => void
) {
  const pass = adoptedView(camera, owner)
  const restore: Array<() => void> = []
  const materials = new Set<any>()
  function guard(object: any, defaults: any, hooks: readonly (typeof renderHooks)[number][]) {
    if (!object) return
    for (const key of hooks) {
      const original = object[key]
      if (typeof original !== 'function' || original === defaults[key]) continue
      const descriptor = Object.getOwnPropertyDescriptor(object, key)
      const wrapped = function (this: any, ...args: any[]) {
        readFinal()
        pass.read()
        try {
          return original.apply(this, args)
        } finally {
          readFinal()
          pass.read()
        }
      }
      Object.defineProperty(object, key, { configurable: true, writable: true, value: wrapped })
      restore.push(() => {
        if (Object.getOwnPropertyDescriptor(object, key)?.value !== wrapped) return
        if (descriptor) Object.defineProperty(object, key, descriptor)
        else delete object[key]
      })
    }
  }
  readFinal()
  pass.publish()
  try {
    scene.traverse((object: any) => {
      guard(object, three.Object3D.prototype, renderHooks)
      const owned = Array.isArray(object.material) ? object.material : [object.material]
      for (const material of owned) {
        if (!material || materials.has(material)) continue
        materials.add(material)
        guard(material, three.Material.prototype, ['onBeforeRender'])
      }
    })
    draw()
    readFinal()
    pass.read()
  } finally {
    for (const undo of restore.reverse()) undo()
  }
}
