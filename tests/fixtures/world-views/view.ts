export default {
  async mount(el, ctx) {
    const { slots, three: T, scene, world, scene3d, rect } = ctx
    const stage = scene3d.structure()
    const native = slots.style === 'native'
    el.take = scene3d.direct(ctx, {
      camera: { type: 'fixed', position: [0, 0, slots.depth], lookAt: [0, 0, 0], fov: 45 },
      sky: { kind: 'gradient', zenith: 'color.surface', horizon: 'color.muted', sun: { elevation: 30, azimuth: 90 } }
    })
    el.items = slots.sources.map(({ key, keys, copies }, index) => {
      if (keys)
        world.motion(key, {
          partId: 'tip',
          keys,
          spray: { ratePerSecond: 1, windowSeconds: 1 / 16, lifeSeconds: 1 / 8, acceleration: [0, -9.81, 0] }
        })
      world.bind(key)
      const objects = Array.from({ length: copies }, () => {
        const color = index ? 'color.success' : 'color.accent'
        const mesh = native
          ? new T.Mesh(new T.CylinderGeometry(0.036, 0.036, 0.26, 16), new T.MeshBasicMaterial())
          : stage.box([0, 0, 0], [0.07, 0.26, 0.07], ctx.material(color, { emissive: color }))
        const drop = stage.box([0, 0, 0], [0.078, 0.078, 0.04], ctx.material('color.drop', { emissive: 'color.drop' }))
        scene.add(mesh, drop)
        return { mesh, drop, color }
      })
      return { key, objects }
    })
    const plate = ctx.material('color.rail')
    let panel
    if (slots.panel === 'board') {
      panel = stage.box([0, -0.55, -1.03], [4, 0.14, 0.06], plate)
      scene.add(panel)
    } else if (slots.panel === 'model') {
      const model = await ctx.model(ctx.asset('rail.gltf'))
      panel = model.scene.getObjectByName('rail')
      scene.add(model.scene)
      plate.dispose()
    } else {
      const positions = [-2, -0.7, -1, 2, -0.7, -1, 0, -0.4, -1]
      const geom = new T.BufferGeometry()
      geom.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
      geom.computeVertexNormals()
      panel = slots.panel === 'local' ? stage.place(geom, plate, [0, 0, 0]) : new T.Mesh(geom, plate)
      scene.add(panel)
    }
    el.query = scene3d.geom.query([{ surfaceId: 'scale', mesh: panel }], {
      record: el.items[0].key,
      units: 'm',
      archive: slots.archive === 'yes'
    })
    el.water = stage.box([0, 0, 0], [1, 1, 1], ctx.material('color.water', { emissive: 'color.water' }))
    el.rims = [0, 1].map(() =>
      stage.box([0, 0, 0], [0.022, 0.18, 0.06], ctx.material('color.text', { emissive: 'color.text' }))
    )
    scene.add(el.water, ...el.rims)
    if (slots.ruler === 'yes') {
      const ink = ctx.material('color.text', { emissive: 'color.text' })
      scene.add(stage.box([0, 0.2, 0], [3, 0.012, 0.006], ink))
      for (let i = -18; i <= 18; i++) {
        const h = i % 3 ? 0.063 : 0.083
        scene.add(stage.box([i / 12, 0.2 + h / 2, 0], [0.036, h, 0.006], ink))
      }
    }
    ctx.domain.publish({
      ref: { instancePath: ctx.instancePath, objectId: 'tip', resultName: 'screen' },
      kind: 'screenProjection',
      space: 'screen',
      dependencies: [],
      window: {
        fromSeconds: ctx.clock.instanceStartFrame / ctx.fps,
        toSeconds: (ctx.clock.instanceStartFrame + ctx.frames) / ctx.fps
      },
      instanceStartSeconds: ctx.clock.instanceStartFrame / ctx.fps,
      sample: (seconds) =>
        scene3d.projectOpaqueAnchor(
          el.items[0].objects[0].mesh.position.toArray(),
          { width: rect.w, height: rect.h },
          { objectId: 'tip', resultName: 'screen', viewId: ctx.instancePath, seconds }
        )
    })
  },
  drawAt({ el, world, clock, slots, theme }) {
    el.take.setFrame(clock)
    for (const { key, objects } of el.items) {
      const states = world.read(key)
      if (states.length > objects.length) throw Error('unexpected playback')
      objects.forEach(({ mesh, drop, color }, i) => {
        const state = states[i]
        mesh.visible = Boolean(state)
        drop.visible = false
        if (!state) return
        mesh.position.set(...state.position)
        if (slots.style === 'native') mesh.material.color.set(theme[color])
        if (state.particles.length > 1) throw Error('only one droplet per object in this scene')
        if (state.particles.length && slots.show === 'all') {
          drop.visible = true
          drop.position.set(...state.particles[0].position)
        }
        const { min, max } = state.surfaces[0]
        el.water.position.set((min[0] + max[0]) / 2, -0.29, 0)
        el.water.scale.set(max[0] - min[0], 0.08, 0.04)
        el.rims[0].position.set(min[0], -0.29, 0.04)
        el.rims[1].position.set(max[0], -0.29, 0.04)
      })
      if (states.length === 1 && key === el.items[0].key) {
        for (const x of [0, 3])
          el.query.ray({ origin: [x, -0.6, 1], direction: [0, 0, -2], maxDistance: 2.01 }, 'scale')
      }
    }
  }
}
