export default {
  mount(el, ctx) {
    const { world, scene3d, scene, three: T, slots } = ctx
    el.take = scene3d.direct(ctx, {
      camera: { type: 'fixed', position: [0, 0, 6], lookAt: [0, 0, 0], fov: 45 },
      sky: { kind: 'gradient', zenith: 'color.surface', horizon: 'color.muted', sun: { elevation: 30, azimuth: 90 } }
    })
    if (slots.source === 'yes')
      world.motion('path', {
        partId: 'tip',
        keys: [
          { frame: 0, position: [-1, 0, 0] },
          { frame: 12, position: [1, 0, 0] }
        ]
      })
    world.bind('time')
    const variation = slots.layout === 'slope'
    const { mode } = slots
    const grouped = mode === 'combined'
    const sampled = grouped || mode === 'surface'
    const scatter = grouped || mode === 'spread'
    const morph = grouped || mode === 'morph'
    const wind = grouped || mode === 'flow'
    const n = variation ? 42 : 32
    const origin = { node: scene, local: [0, 0, 0] }
    function region(surfaceId, width, x) {
      const geometry = new T.PlaneGeometry(width, 1.6, variation ? 6 : 1, variation ? 6 : 1)
      const mesh = new T.Mesh(geometry, ctx.material('color.muted'))
      mesh.position.set(x, 0, -0.2)
      if (variation) mesh.rotation.x = -0.65
      scene.add(mesh)
      return { surfaceId, mesh }
    }
    const regions = [region('left', 0.75, -1.125), region('right', 2.25, 0.375)]
    const explicit = (key) => {
      const positions = []
      for (let i = 0; i < n; i++) {
        const a = (i * 2 * Math.PI) / n,
          r = i % 2 ? 1 : 0.65
        if (key === 0)
          positions.push(
            ...(variation
              ? [(i % 7) * 0.4 - 1.2, Math.floor(i / 7) * 0.3 - 0.75, 0]
              : [r * Math.cos(a), r * Math.sin(a), 0])
          )
        if (key === 1)
          positions.push(
            ...(variation ? [(i * 2) / n - 1, Math.sin(i / 3) * 0.8, 0] : [i % 2 ? 0.6 : -0.6, (i / n) * 2 - 1, 0])
          )
        if (key === 2) positions.push((i * 2) / n - 1, i / n - 0.5, 0)
      }
      return {
        kind: 'points',
        owner: origin,
        positions: Float32Array.from(positions),
        ids: Array.from({ length: n }, (_, i) => 'p' + i)
      }
    }
    const keys = [0, 6, 12].map((at, i) => ({
      at,
      parts: [
        {
          partition: 'main',
          count: n,
          samples: sampled && (!morph || i === 2) ? { kind: 'surfaces', regions } : explicit(morph ? i : 0)
        }
      ]
    }))
    const fields = wind
      ? [
          { kind: 'drift', direction: [1, 0, 0], distance: variation ? -0.7 : 0.4 },
          { kind: 'vortex', axis: [0, 0, 1], center: [0, 0, 0], turns: variation ? -0.25 : 0.25, falloff: 0 }
        ]
      : []
    if (variation) fields.reverse()
    if (mode === 'missing') keys[1].parts = []
    el.cloud = scene3d.points({
      id: 'cloud',
      count: n,
      seed: 11,
      span: [0, ctx.frames],
      frame: origin,
      referenceFrame: 0,
      keys: keys.map(({ at, parts }) => ({ at: (at * ctx.fps) / 24, parts })),
      map: sampled ? 'spatial' : 'id',
      spread: scatter ? 0.8 : 0,
      maxDelayFraction: scatter ? 0.3 : 0,
      fields,
      pointRadiusPx: 2.5,
      color: '#ff49da'
    })
  },
  drawAt({ el, world, clock, fps }) {
    el.take.setFrame(clock)
    const [state] = world.read('time')
    el.cloud.drawAt(state.sourceSeconds * fps)
  }
}
