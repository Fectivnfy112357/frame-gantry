/** Component owns the authored yard and shelter; the scene engine owns coverage and material sampling. */
export default {
  async mount(el, opts) {
    const { three: T, scene, camera, scene3d, clock } = opts
    const response = await fetch(opts.asset('assets/layout.json'))
    if (!response.ok) throw new Error('E_RAIN_LAYOUT: cannot load layout')
    const layout = await response.json()
    const source = opts.slots?.label ? { ...layout, ...JSON.parse(opts.slots.label) } : layout
    const { origin, size, rainRect, shelterRects, shelterVelocities, activeSeconds, roughness, equalTint } = source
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
    const moving = []
    for (const [i, { min, max }] of shelterRects.entries()) {
      // The roof footprint is shown in plan as an outline so the shaded ground stays visible.
      const y = origin[1] + 0.01
      const corners = [
        [min[0], y, min[1]],
        [max[0], y, min[1]],
        [max[0], y, max[1]],
        [min[0], y, max[1]]
      ]
      const outline = new T.BufferGeometry().setFromPoints(corners.map(([x, y, z]) => new T.Vector3(x, y, z)))
      const roof = new T.LineLoop(outline, trim)
      scene.add(roof)
      const velocity = shelterVelocities?.[i]
      if (velocity?.some((value) => value !== 0)) moving.push({ roof, velocity })
    }
    camera.position.set(0, 12, 0)
    camera.up.set(0, 0, -1)
    camera.lookAt(0, 0, 0)
    el.__wetCoverage = { field, moving, fromSeconds, toSeconds }
  },
  drawAt(ctx) {
    const { field, moving, fromSeconds, toSeconds } = ctx.el.__wetCoverage
    const seconds = ctx.clock.projectSeconds
    field.at(seconds)
    const elapsed = Math.max(0, Math.min(toSeconds, seconds) - fromSeconds)
    for (const { roof, velocity } of moving) roof.position.set(elapsed * velocity[0], 0, elapsed * velocity[1])
  }
}
