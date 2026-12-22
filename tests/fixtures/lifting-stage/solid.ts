export default {
  mount(el, ctx) {
    const { world, scene3d, scene, three: T, slots } = ctx
    const reverse = slots.layout === 'slope'
    const mode = slots.mode
    el.take = scene3d.direct(ctx, {
      camera: { type: 'fixed', position: [reverse ? -2 : 2, 2.4, 5.5], lookAt: [0, 0.15, 0], fov: 39 },
      sky: { kind: 'gradient', zenith: 'color.surface', horizon: 'color.muted', sun: { elevation: 30, azimuth: 90 } }
    })
    el.light = new T.PointLight(undefined, 18, 8)
    scene.add(el.light)
    if (slots.source === 'yes')
      world.motion('path', {
        partId: 'tip',
        keys: [
          { frame: 0, position: [-1, 0, 0] },
          { frame: 12, position: [1, 0, 0] }
        ]
      })
    world.bind('time')
    const ink = ctx.material('color.accent'),
      sky = ctx.material('color.drop'),
      dark = ctx.material('color.rail')
    const build = (input) => {
      const result = scene3d.geom.solid(input)
      if (result.status === 'solid' && input.id !== 'template') {
        el.solid = result
        el.query = scene3d.geom.query([{ surfaceId: input.id, mesh: result.object }], { units: 'm', record: 'time' })
      }
      return result
    }
    if (mode === 'invalid')
      build({
        kind: 'boolean',
        id: 'invalid',
        left: new T.Mesh(new T.PlaneGeometry(), ink),
        right: new T.Mesh(new T.BoxGeometry(), sky),
        op: 'union'
      })
    if (mode === 'still') {
      scene.add(new T.Mesh(new T.BoxGeometry(1.6, 1.6, 1.6), ink))
    }
    if (mode === 'revolve' || mode === 'combined') {
      const solid = build({
        kind: 'revolve',
        id: 'body',
        material: ink,
        slots: { rim: sky, round: dark },
        axis: [0, 1, 0],
        radiusHeight: reverse
          ? [
              [0.9, -1],
              [0.9, 0.55],
              [0.7, 0.55],
              [0.7, 1]
            ]
          : [
              [0.5, -1],
              [1, 0],
              [0.5, 0.65],
              [0.5, 1]
            ],
        divisions: 40,
        profile: 'open',
        caps: reverse ? 'both' : 'start',
        hardVertices: [2],
        bands: ['wall', 'neck', 'rim'],
        fillets: mode === 'combined' ? [{ vertex: 1, radius: reverse ? 0.12 : 0.25, arcSteps: 6, slot: 'round' }] : []
      })
      if (solid.sourceAt(0).slot !== 'start') throw Error('missing cap')
    }
    if (mode === 'fillet' || mode === 'sharp') {
      build({
        kind: 'revolve',
        id: 'roll',
        material: ink,
        slots: { roll: sky },
        axis: [0, 1, 0],
        radiusHeight: [
          [0.9, -0.9],
          [0.9, 0.6],
          [0.4, 0.6],
          [0.4, -0.9]
        ],
        profile: 'closed',
        caps: 'none',
        divisions: 36,
        hardVertices: [0, 2, 3],
        bands: ['wall', 'cap', 'inner', 'base'],
        fillets: mode === 'fillet' ? [{ vertex: 1, radius: reverse ? 0.25 : 0.4, arcSteps: 8, slot: 'roll' }] : []
      })
    }
    if (mode === 'extrude' || mode === 'bevel') {
      const holes = reverse
        ? [
            [
              [-0.5, -0.5],
              [0.5, -0.5],
              [0.5, 0.5],
              [-0.5, 0.5]
            ]
          ]
        : [
            [
              [-0.95, -0.6],
              [-0.35, -0.6],
              [-0.35, 0.6],
              [-0.95, 0.6]
            ],
            [
              [0.35, -0.6],
              [0.95, -0.6],
              [0.95, 0.6],
              [0.35, 0.6]
            ]
          ]
      build({
        kind: 'extrude',
        id: 'stamp',
        material: ink,
        slots: { 'outer/front': sky, 'hole/0': dark, 'hole/1': dark },
        section: {
          outer: [
            [-1.36, -1],
            [-1.36, 1],
            [1.36, 1],
            [1.36, -1]
          ],
          holes
        },
        totalDepth: 0.55,
        ...(mode === 'bevel' ? { edge: { lateral: 0.14, axial: 0.11, steps: 4 } } : {})
      })
    }
    if (mode === 'array' || mode === 'combined') {
      el.template = new T.Mesh(new T.BoxGeometry(0.29, 0.5, 0.36), sky)
      el.template.position.set(reverse ? 1.4 : -1.5, mode === 'combined' ? -0.85 : 0, reverse ? 0 : 0.5)
      build({
        kind: 'array',
        id: 'seats',
        source: el.template,
        pattern: reverse ? 'radial' : 'linear',
        count: reverse ? 10 : 6,
        pitch: reverse ? 36 : 0.6,
        pivot: [0, 0, 0],
        axis: reverse ? [0, 1, 0] : [1, 0, 0],
        followRotation: true,
        mode: 'instances'
      })
    }
    if (mode === 'cutplate') {
      const plate = build({
        kind: 'extrude',
        id: 'template',
        material: ink,
        section: {
          outer: [
            [-1.2, -1],
            [-1.2, 1],
            [1.2, 1],
            [1.2, -1]
          ],
          holes: []
        },
        totalDepth: 0.7,
        edge: { lateral: 0.12, axial: 0.1, steps: 3 }
      })
      const left = new T.Mesh(plate.object.geometry.clone(), plate.object.material)
      plate.object.removeFromParent()
      const right = new T.Mesh(new T.BoxGeometry(0.8, 0.8, 2), dark)
      right.position.set(reverse ? -0.1 : 0.1, 0, 0.25)
      build({ kind: 'boolean', id: 'cutplate', left, right, op: 'subtract', cutSlot: 'hole', cutMaterial: sky })
      left.geometry.dispose()
      right.geometry.dispose()
    }
    if (mode === 'boolean' || mode === 'union') {
      const left = new T.Mesh(new T.BoxGeometry(1.6, 1.6, 1.6), ink)
      const right = new T.Mesh(new T.BoxGeometry(1.6, 1.6, 1.6), sky)
      right.position.set(reverse ? -0.8 : 0.8, 0.8, 0.8)
      const op = mode === 'union' ? 'union' : 'subtract'
      build({
        kind: 'boolean',
        id: 'cut',
        left,
        right,
        op,
        ...(op === 'subtract' ? { cutSlot: 'cut', cutMaterial: sky } : {})
      })
      left.geometry.dispose()
      right.geometry.dispose()
    }
  },
  drawAt({ el, world, clock }) {
    el.take.setFrame(clock)
    const [state] = world.read('time')
    el.light.position.set(2 * state.position[0], 1.6, 2)
    if (el.query) {
      const hits = el.query.ray({ origin: [0.2, 0.13, 3], direction: [0, 0, -1], maxDistance: 6 })
      if (
        el.solid.object.name === 'cut' &&
        el.solid.sourceAt(hits[0].faceId).slot !== 'cut' &&
        state.position[0] === 0 &&
        hits[0].worldPoint[2] === 0
      )
        throw Error('missing Boolean cut tag')
    }
  }
}
