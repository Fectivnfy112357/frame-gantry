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
        maxSampleTests: 40 * 32 * 16 * 17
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
    for (const { min, max } of shelterRects) {
      // Center-local outlines and the material both read the same solver pose.
      const x = min[0] + (max[0] - min[0]) / 2
      const z = min[1] + (max[1] - min[1]) / 2
      const y = origin[1] + 0.01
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
    }
    camera.position.set(0, 12, 0)
    camera.up.set(0, 0, -1)
    camera.lookAt(0, 0, 0)
    el.__wetCoverage = { field, roofs }
  },
  drawAt(ctx) {
    const { field, roofs } = ctx.el.__wetCoverage
    const seconds = ctx.clock.projectSeconds
    field.at(seconds)
    const poses = field.shelterPosesAt(seconds)
    roofs.forEach(({ roof, x, y, z }, i) => {
      const pose = poses[i]
      roof.position.set(x + pose.x, y, z + pose.z)
      roof.rotation.y = -pose.yaw
    })
  }
}
