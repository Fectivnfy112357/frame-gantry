export default {
  mount(el, { three: T, scene, material, world, scene3d, slots }) {
    world.motion('path', {
      partId: 'sail',
      keys: [
        { frame: 0, position: [0, 0, 0] },
        { frame: 120, position: [1, 0, 0] }
      ]
    })
    world.bind('pose')
    const g = new T.PlaneGeometry(0.5, 2, 1, 8)
    const target = g.attributes.position.clone()
    for (let i = 0; i < target.count; i++) {
      const y = target.getY(i)
      target.setX(i, target.getX(i) + 0.9 * ((y + 1) / 2) ** 2)
    }
    g.morphAttributes.position = [target]
    const ink = material('color.accent', { emissive: 'color.accent' })
    ink.side = T.DoubleSide
    el.mast = new T.Mesh(g, ink)
    el.mast.castShadow = slots.shadow === 'yes'
    const wall = new T.Mesh(new T.PlaneGeometry(60, 40), material('color.text'))
    wall.position.z = -1.25
    wall.receiveShadow = true
    const sun = new T.DirectionalLight()
    sun.intensity = 2.5
    sun.position.set(3, 0, 5)
    sun.castShadow = true
    scene.add(el.mast, sun, sun.target, wall)
    const { geom } = scene3d
    el.selectDetail = geom.selectDetail
    el.shape = geom.deformation([{ surfaceId: 'mast', mesh: el.mast }], { units: 'm', record: 'pose', archive: true })
    const reference = el.shape.at({ sourceSeconds: 0 })
    el.anchor = reference.nearest([0, 0.5, 0], 1)
    const tags = material('color.drop', { emissive: 'color.drop' })
    el.fine = new T.Mesh(new T.SphereGeometry(0.12, 32, 16), tags)
    el.coarse = new T.Mesh(new T.SphereGeometry(0.12, 6, 4), tags)
    scene.add(el.fine, el.coarse)
    const surface = geom.surface({
      surfaceId: 'ground',
      units: 'm',
      material: material('color.rail'),
      source: {
        kind: 'elevation',
        segments: 8,
        order: 'z-x',
        size: [8, 8],
        origin: [-4, -4],
        datum: -1,
        samples: Array(81).fill(0)
      }
    })
    const densityField = scene3d.field({
      id: 'roots',
      unit: '1',
      components: 1,
      space: 'world',
      basis: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1]
      ],
      origin: [-2, 0, 0],
      size: [3, 1, 1],
      spacing: [2, 1, 1],
      location: 'vertex',
      interpolation: 'linear',
      encoding: 'float32',
      times: [0],
      values: [0, 1, 1],
      outside: 'clamp'
    })
    const seed = {
      surface,
      rayTop: 2,
      rayBottom: -3,
      seed: 7,
      spacing: 0.25,
      density: 4,
      densityField,
      seconds: 0,
      slopeDegrees: [0, 15],
      alignNormal: true
    }
    const rows = (x) => geom.scatterOn({ ...seed, cells: { x, z: [0, 2] } }).instances
    const all = rows([-4, 4])
    const halves = [...rows([-4, 0]), ...rows([0, 4])]
    if (
      !all.length ||
      all.length >= 16 ||
      halves.length !== all.length ||
      new Set(halves.map((r) => r.id)).size !== all.length ||
      halves.some((r) => !all.some((s) => s.id === r.id && s.matrix.equals(r.matrix)))
    )
      throw Error('placement seam')
    const order = slots.mode === 'reverse' ? halves.reverse() : all
    const bollards = new T.InstancedMesh(new T.BoxGeometry(0.08, 0.3, 0.08), tags, order.length)
    order.forEach((r, i) => bollards.setMatrixAt(i, r.matrix))
    scene.add(bollards)
  },
  drawAt({ el, world, camera, slots }) {
    const [state] = world.read('pose')
    const bend = state.position[0] * 2
    el.mast.morphTargetInfluences[0] = bend
    const shape = el.shape.at(state)
    const [x, y, z] = shape.attach(el.anchor).worldPoint
    const ray = { origin: [x, y, 1], direction: [0, 0, -1], maxDistance: 2 }
    const point = shape.nearest(ray.origin, 2)
    const support = shape.support(ray)
    const hit = shape.ray(ray)[0]
    if (!point || !support || Math.abs(support.distance - 1) > 1e-7 || Math.abs(point.distance - hit.distance) > 1e-7)
      throw Error('missing attachment')
    camera.position.set(0, 0, 4 + 20 * (1 - Math.abs(bend * 2 - 1)))
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld(true)
    const center = [x, y, z + 0.12]
    const level = el.selectDetail({
      levels: [
        { id: 'full', maxError: 0 },
        { id: 'low', maxError: 0.04 }
      ],
      worldCenter: center,
      radius: 0.12,
      maxPixels: 0.95,
      exact: slots.mode === 'full',
      views: [{ camera, width: 320, height: 180 }],
      allViewsKnown: true
    })
    for (const tag of [el.fine, el.coarse]) tag.position.set(...center)
    el.fine.visible = level === 'full'
    el.coarse.visible = !el.fine.visible
  }
}
