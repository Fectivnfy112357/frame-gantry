export default {
  mount(el, ctx) {
    const { world, scene3d, scene, three: T, slots, rect } = ctx
    el.camera = scene3d.direct(ctx, {
      camera: { type: 'fixed', position: [slots.view, 1, 5], lookAt: [0, 0.6, 0], fov: 45 },
      sky: { kind: 'gradient', zenith: 'color.surface', horizon: 'color.muted', sun: { elevation: 30, azimuth: 90 } }
    })
    if (slots.path.length) world.motion('path', { partId: 'sole', keys: slots.path })
    world.bind('performer')
    const { box } = scene3d.structure()
    el.lift = box([0, 0, 0], [4, 0.1, 0.7], ctx.material('color.rail'))
    el.actor = box([0, 0, 0], [0.22, 0.42, 0.22], ctx.material('color.accent'))
    el.spot = new T.SpotLight(undefined, 45, 6, 0.36, 0.45, 1)
    el.spot.target = el.actor
    el.lamp = box([0, 0, 0], [0.16, 0.16, 0.16], ctx.material('color.drop', { emissive: 'color.drop' }))
    scene.add(el.actor, el.lift, el.spot, el.lamp)
    el.wind = scene3d.field(slots.wind[0])
    el.ribbon = box([0, 0, 0], [0.36, 0.05, 0.04], ctx.material('color.success', { emissive: 'color.success' }))
    scene.add(el.ribbon)
    ctx.domain.publish({
      ref: { instancePath: ctx.instancePath, objectId: 'tip', resultName: 'screen' },
      kind: 'screenProjection',
      space: 'screen',
      dependencies: [],
      window: { fromSeconds: 0, toSeconds: ctx.frames / ctx.fps },
      instanceStartSeconds: 0,
      sample: (seconds) =>
        scene3d.projectOpaqueAnchor(
          [el.actor.position.x, el.actor.position.y - 0.21, el.actor.position.z],
          { width: rect.w, height: rect.h },
          { objectId: 'tip', resultName: 'screen', viewId: ctx.instancePath, seconds }
        )
    })
  },
  drawAt({ el, clock, world, theme }) {
    el.spot.color.set(theme['color.drop'])
    el.camera.setFrame(clock)
    const [state] = world.read('performer')
    const [x, y, z] = state.position
    el.actor.position.set(x, y + 0.21, z)
    el.lift.position.y = state.surfaces[0].max[1] - 0.05
    const lit = state.contacts.some((c) => c.surfaceId === 'cue')
    el.lamp.visible = el.spot.visible = lit
    el.lamp.position.set(x, 1.8, 0)
    el.spot.position.set(x, 1.8, 1)
    const [wind] = el.wind.sampleAt(state.position, state.sourceSeconds)
    el.ribbon.rotation.z = wind
    el.ribbon.position.set(x + 0.25, y + 0.36, z)
    const texture = el.wind.uploadAt(state.sourceSeconds)
    if (texture.image.data[0] !== wind) throw Error('field texture mismatch')
  }
}
