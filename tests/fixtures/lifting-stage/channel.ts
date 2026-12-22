export default {
  mount(el, ctx) {
    const { scene, scene3d, three: T, slots, world } = ctx
    const { wind, path } = slots
    if (path.length)
      world.motion('guide', {
        partId: 'gate',
        keys: path,
        spray: { windowSeconds: 0.01, lifeSeconds: 0.2, ratePerSecond: 1, acceleration: [0, -9.81, 0], wind: wind[0] }
      })
    world.bind('track')
    el.take = scene3d.direct(ctx, {
      camera: { type: 'fixed', position: [0, 0.5, 5], lookAt: [0, 0, 0], fov: 42 },
      sky: { kind: 'gradient', zenith: 'color.surface', horizon: 'color.muted', sun: { elevation: 30, azimuth: 90 } }
    })
    el.wind = scene3d.field(wind[0])
    const { box } = scene3d.structure()
    function block(size, color) {
      const mesh = box([0, 0, 0], size, ctx.material(color, { emissive: color }))
      scene.add(mesh)
      return mesh
    }
    el.gate = block([0.14, 0.42, 0.08], 'color.accent')
    el.water = block([1, 0.09, 0.08], 'color.water')
    el.shore = block([1, 0.025, 0.04], 'color.rail')
    el.flag = block([0.55, 0.08, 0.07], 'color.success')
    el.drop = block([0.105, 0.105, 0.07], 'color.marker')
    el.surf = block([0.2, 0.05, 0.05], 'color.text')
    el.wake = Array.from({ length: 12 }, () => block([0.12, 0.06, 0.05], 'color.drop'))
    // 第二机位具有相同网格和灯光，只切换着色法线，不写回几何位置或碰撞面。
    el.ripples = new T.Mesh(new T.PlaneGeometry(1, 0.055, 32, 1), ctx.material('color.water'))
    scene.add(el.ripples)
    const mask = el.wind.uploadAt(0)
    if (mask.type !== T.FloatType || mask.colorSpace !== T.NoColorSpace) throw Error('wrong field texture')
  },
  drawAt({ el, world, clock, slots }) {
    el.take.setFrame(clock)
    const [state] = world.read('track')
    const {
      position,
      sourceSeconds: t,
      surfaces: [surface],
      feedback,
      particles
    } = state
    const { x0, x1, height, base } = surface.wet
    el.gate.position.set(...position)
    el.water.position.set((x0 + x1) / 2, height - 0.045, -0.1)
    el.water.scale.x = x1 - x0
    const run = surface.max[0] - x0,
      rise = run * surface.water.shoreSlopeX
    el.shore.position.set((surface.max[0] + x0) / 2, base + rise / 2, -0.2)
    el.shore.scale.x = Math.hypot(run, rise)
    el.shore.rotation.z = Math.atan2(rise, run)
    const [wind] = el.wind.sampleAt(position, t)
    el.flag.position.set(position[0] + Math.sin(wind) * 0.275, position[1] + 0.3, 0.05)
    el.flag.rotation.z = Math.PI / 2 - wind
    el.drop.visible = particles.length > 0
    if (particles.length) el.drop.position.set(particles[0].position[0], particles[0].position[1], 0.22)
    el.wake.forEach((mesh, i) => {
      const w = feedback[i]
      mesh.visible = !!w
      if (w) {
        mesh.position.set(w.point[0] + w.direction[0] * w.age, height + 0.06, 0.13)
        mesh.scale.x = 0.4 + w.foam
      }
    })
    el.surf.visible = state.contacts.length > 0
    el.surf.position.set(position[0], height, 0.1)
    el.ripples.position.set((x0 + x1) / 2, height - 0.03, -0.02)
    el.ripples.scale.x = x1 - x0
    const normal = el.ripples.geometry.attributes.normal
    for (let i = 0; i < normal.count; i++) {
      const angle = slots.detail === 'yes' ? 0.85 * Math.sin(((i % 33) * Math.PI) / 2 + 6 * t) : 0
      normal.setXYZ(i, 0, Math.sin(angle), Math.cos(angle))
    }
    normal.needsUpdate = true
  }
}
