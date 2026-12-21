function slope(ctx) {
  const {
    three: T,
    slots: { kind, heights: samples }
  } = ctx
  const material = ctx.material('color.rail', { emissive: 'color.rail' })
  if (kind === 'elevation')
    return { material, source: { kind, order: 'z-x', origin: [-4, -4], size: [8, 8], datum: 1, segments: 8, samples } }
  const position = samples.flatMap((v, i) => [(i % 9) - 4, 1 + v, Math.floor(i / 9) - 4])
  const index = []
  for (let z = 0; z < 8; z++)
    for (let x = 0; x < 8; x++) {
      const a = z * 9 + x
      index.push(a, a + 9, a + 1, a + 1, a + 9, a + 10)
    }
  if (kind === 'triangles') return { material, source: { kind, position, index } }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  const mesh = new T.Mesh(geometry, material)
  ctx.scene.add(mesh)
  return { source: { kind, mesh } }
}

export default {
  mount(el, ctx) {
    const { three: T, scene, scene3d, camera, slots, world, rect } = ctx
    const { geom } = scene3d
    const rail = [
      [-1.75, 0, -0.5],
      [2.25, 0, -0.5]
    ]
    const tracking = slots.track === 'yes'
    if (tracking)
      world.motion('guide', { partId: 'rail', keys: rail.map((position, i) => ({ frame: i * 240, position })) })
    world.bind('pose')
    const surface = geom.surface({ surfaceId: 'hill', units: 'm', ...slope(ctx) })
    const route = geom.route(rail, 0, [{ fromSeconds: 0, toSeconds: 2, metresPerSecond: 2 }])
    const carriage = new T.Group()
    const joint = new T.Group()
    joint.position.y = 0.25
    joint.add(
      scene3d.structure().box([0, 0, 0], [0.09, 0.5, 0.09], ctx.material('color.accent', { emissive: 'color.accent' }))
    )
    carriage.add(joint)
    scene.add(carriage)
    if (!tracking) {
      camera.position.set(0, 2, 5)
      camera.lookAt(0, 1, -0.5)
    }
    el.carriage = carriage
    el.drive = geom.supportSlide({
      surface,
      route,
      carriage,
      joint,
      mode: tracking || slots.fault === 'writer' ? 'solve' : 'read',
      reader: 'pose',
      axis: [0, 1, 0],
      tip: [0, -0.25, 0],
      range: [0, slots.limit],
      rayHeight: 4,
      maxDistance: 4,
      tolerance: 1e-9,
      archive: true,
      ...(tracking ? { follow: { camera, distance: 4, height: 1 } } : {})
    })
    ctx.domain.publish({
      ref: { instancePath: ctx.instancePath, objectId: 'tip', resultName: 'screen' },
      kind: 'screenProjection',
      space: 'screen',
      dependencies: [],
      window: { fromSeconds: 0, toSeconds: 2 },
      instanceStartSeconds: 0,
      sample: (seconds) =>
        scene3d.projectOpaqueAnchor(
          el.tip,
          { width: rect.w, height: rect.h },
          { objectId: 'tip', resultName: 'screen', viewId: ctx.instancePath, seconds }
        )
    })
  },
  drawAt({ el, world, slots, camera, scene, three: T }) {
    const [sample] = world.read('pose')
    el.tip = el.drive.at(slots.fault === 'stale' && el.cached ? el.cached : sample).support.tip
    el.cached = sample
    if (slots.fault === 'camera') camera.position.x += 1
    if (slots.fault === 'parent') {
      const parent = new T.Group()
      scene.add(parent)
      parent.add(el.carriage)
    }
  }
}
