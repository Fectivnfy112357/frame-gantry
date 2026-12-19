/** Component owns the authored yard and shelter; the scene engine owns coverage and material sampling. */
export default {
  async mount(el, opts) {
    const { three: T, scene, camera, scene3d, clock } = opts
    const response = await fetch(opts.asset('assets/layout.json'))
    if (!response.ok) throw new Error('E_RAIN_LAYOUT: cannot load layout')
    const layout = await response.json()
    const source = opts.slots?.label ? { ...layout, ...JSON.parse(opts.slots.label) } : layout
    const { origin, size, rainRect, shelterRects, shelterVelocities, shelterYaw, activeSeconds, roughness, equalTint } =
      source
    if (
      !Array.isArray(activeSeconds) ||
      activeSeconds.length !== 2 ||
      !activeSeconds.every(Number.isFinite) ||
      activeSeconds[0] < 0 ||
      activeSeconds[1] > clock.validFrames / clock.fps ||
      !Array.isArray(shelterRects) ||
      shelterRects.length > 16
    )
      throw new Error('E_RAIN_LAYOUT: invalid active window or shelter count')
    const staticMask = source.staticMask
    if (
      staticMask !== undefined &&
      (!staticMask ||
        typeof staticMask !== 'object' ||
        Array.isArray(staticMask) ||
        Object.keys(staticMask).some(
          (key) => !['frame', 'rect', 'activeSeconds', 'amount', 'color', 'environment'].includes(key)
        ) ||
        !Array.isArray(staticMask.activeSeconds) ||
        staticMask.activeSeconds.length !== 2 ||
        !staticMask.activeSeconds.every(Number.isFinite) ||
        staticMask.activeSeconds[0] < 0 ||
        staticMask.activeSeconds[1] > clock.validFrames / clock.fps ||
        staticMask.activeSeconds[0] >= staticMask.activeSeconds[1])
    )
      throw new Error('E_MASK_WINDOW: invalid staticMask declaration')
    const precipitation = source.precipitation
    if (precipitation !== undefined) {
      const allowed = ['seed', 'emitterHeight', 'roofHeight', 'fallSpeed', 'ratePerSecond', 'lifeSeconds']
      if (
        !precipitation ||
        typeof precipitation !== 'object' ||
        Array.isArray(precipitation) ||
        Object.keys(precipitation).some((key) => !allowed.includes(key)) ||
        !Number.isSafeInteger(precipitation.seed) ||
        !['emitterHeight', 'roofHeight', 'fallSpeed', 'ratePerSecond', 'lifeSeconds'].every(
          (key) => Number.isFinite(precipitation[key]) && precipitation[key] > 0
        ) ||
        precipitation.roofHeight >= precipitation.emitterHeight ||
        precipitation.emitterHeight / precipitation.fallSpeed >= precipitation.lifeSeconds ||
        !rainRect ||
        shelterVelocities?.some(([x, z]) => x !== 0 || z !== 0) ||
        shelterYaw?.some(([, rate]) => rate !== 0)
      )
        throw new Error('E_RAIN_PRECIPITATION: expected a finite vertical source above stationary shelters')
    }
    const start = clock.instanceStartFrame / clock.fps
    const fromSeconds = start + activeSeconds[0]
    const toSeconds = start + activeSeconds[1]
    const field = scene3d.coverageSurface(
      {
        descriptor: {
          owner: { instancePath: opts.instancePath, objectId: 'yard', resultName: 'wet' },
          surfaceId: 'yard-top',
          space: 'world-xz',
          rect: { origin, size },
          resolution: [40, 32],
          validWindow: { fromSeconds, toSeconds }
        },
        rainRect,
        shelterRects,
        shelterVelocities,
        shelterYaw,
        subsamples: 4,
        byteLimit: 40 * 32 * 4,
        maxSampleTests: 40 * 32 * 16 * 17,
        ...(staticMask === undefined
          ? {}
          : {
              staticMask: {
                frame: staticMask.frame,
                rect: staticMask.rect,
                amount: staticMask.amount,
                color: staticMask.color,
                environment: staticMask.environment,
                validWindow: {
                  fromSeconds: start + staticMask.activeSeconds[0],
                  toSeconds: start + staticMask.activeSeconds[1]
                }
              }
            })
      },
      { dry: 'color.muted', wet: equalTint ? 'color.muted' : 'color.surface', roughness }
    )
    scene.add(field.mesh)
    if (roughness !== undefined) {
      const x = origin[0] + size[0] / 2,
        z = origin[2] + size[1] / 2
      const light = new T.DirectionalLight(undefined, 2)
      light.position.set(x, origin[1] + Math.max(...size), z)
      light.target.position.set(x, origin[1], z)
      scene.add(light, light.target)
      scene.add(new T.AmbientLight(undefined, 0.5))
    }
    let trim
    if (shelterRects.length) {
      const tint = opts.material('color.accent')
      if (!tint) throw new Error('E_RAIN_LAYOUT: shelter outline requires color.accent')
      try {
        trim = new T.LineBasicMaterial({ color: tint.color })
      } finally {
        tint.dispose()
      }
    }
    const roofs = []
    const shelterMeshes = []
    for (const { min, max } of shelterRects) {
      // Center-local outlines and the material both read the same solver pose.
      const x = min[0] + (max[0] - min[0]) / 2
      const z = min[1] + (max[1] - min[1]) / 2
      const y = origin[1] + (precipitation?.roofHeight ?? 0.01)
      const corners = [
        [min[0] - x, 0, min[1] - z],
        [max[0] - x, 0, min[1] - z],
        [max[0] - x, 0, max[1] - z],
        [min[0] - x, 0, max[1] - z]
      ]
      const outline = new T.BufferGeometry().setFromPoints(corners.map(([x, y, z]) => new T.Vector3(x, y, z)))
      const roof = new T.LineLoop(outline, trim)
      roof.position.set(x, y, z)
      scene.add(roof)
      roofs.push({ roof, x, y, z })
      if (precipitation) {
        const geometry = new T.PlaneGeometry(max[0] - min[0], max[1] - min[1])
        geometry.rotateX(-Math.PI / 2)
        // Bind the exact finite fill of the drawn outline. Keep the ground
        // visible through this diagrammatic roof rather than painting over it.
        const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial())
        mesh.visible = false
        roof.add(mesh)
        shelterMeshes.push(mesh)
      }
    }
    camera.position.set(0, 12, 0)
    camera.up.set(0, 0, -1)
    camera.lookAt(0, 0, 0)
    let falling
    if (precipitation) {
      const width = rainRect.max[0] - rainRect.min[0]
      const depth = rainRect.max[1] - rainRect.min[1]
      const poses = field.shelterPosesAt(fromSeconds)
      roofs.forEach(({ roof, x, y, z }, i) => {
        const pose = poses[i]
        roof.position.set(x + pose.x, y, z + pose.z)
        roof.rotation.y = -pose.yaw
      })
      const emitter = scene3d.precipitation(
        {
          origin: [rainRect.min[0] + width / 2, origin[1] + precipitation.emitterHeight, rainRect.min[1] + depth / 2],
          size: [width, depth],
          yaw: 0,
          seed: precipitation.seed,
          fallSpeed: precipitation.fallSpeed,
          ratePerSecond: precipitation.ratePerSecond,
          lifeSeconds: precipitation.lifeSeconds,
          startSeconds: fromSeconds,
          stopSeconds: toSeconds
        },
        field.mesh,
        shelterMeshes
      )
      const tint = opts.material('color.accent')
      if (!tint) throw new Error('E_RAIN_LAYOUT: precipitation requires color.accent')
      const drops = new T.InstancedMesh(
        new T.SphereGeometry(0.045, 6, 4),
        new T.MeshBasicMaterial({ color: tint.color }),
        emitter.capacity
      )
      tint.dispose()
      drops.name = 'precipitation-drops'
      drops.frustumCulled = false
      drops.count = 0
      scene.add(drops)
      falling = { emitter, drops, matrix: new T.Matrix4() }
    }
    el.__wetCoverage = { field, roofs, falling }
  },
  drawAt(ctx) {
    const { field, roofs, falling } = ctx.el.__wetCoverage
    const seconds = ctx.clock.projectSeconds
    const poses = field.shelterPosesAt(seconds)
    roofs.forEach(({ roof, x, y, z }, i) => {
      const pose = poses[i]
      roof.position.set(x + pose.x, y, z + pose.z)
      roof.rotation.y = -pose.yaw
    })
    // A stale/retired stationary shelter invalidates the shared draw before
    // publishing a new material or drop sample.
    const samples = falling?.emitter.sampleAt(seconds)
    field.at(seconds)
    if (falling) {
      const { drops, matrix } = falling
      drops.count = samples.length
      samples.forEach(({ point }, i) => drops.setMatrixAt(i, matrix.makeTranslation(...point)))
      drops.instanceMatrix.needsUpdate = true
    }
  }
}
