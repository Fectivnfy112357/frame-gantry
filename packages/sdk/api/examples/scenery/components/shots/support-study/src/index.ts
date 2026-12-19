// Author a moving support in this work, not as a reusable engine prop.
export default {
  mount(el, ctx) {
    const support = { instancePath: ctx.instancePath, objectId: 'carrier', resultName: 'landing' }
    // Stable asset manifest reference. The committed contact, not this call,
    // decides whether and when the SDK places the sample in the final mix.
    ctx.asset('assets/contact.wav')
    const miss = ctx.slots.impact === 'miss' || ctx.slots.impact === 'floor-miss'
    const floor = ctx.slots.impact === 'floor' || ctx.slots.impact === 'floor-miss'
    el.take = ctx.scene3d.direct(ctx, {
      camera: { type: 'fixed', position: [3.2, 2.8, 6.5], lookAt: [0, 1, 0] },
      sky: {
        kind: 'gradient',
        zenith: 'color.surface',
        horizon: 'color.muted',
        sun: { elevation: 48, azimuth: 30 }
      },
      pieces: {
        materials: { wood: { kind: 'wood', color: 'color.warning' } },
        groups: [
          {
            id: 'carrier',
            from: [-0.65, 1.1, 0],
            to: [0.85, 1.1, 0],
            spin: [0, 1.2, 0],
            parts: [
              {
                kind: 'box',
                at: [0, 0.02, 0],
                size: [1.4, 0.12, 0.65],
                material: 'wood',
                topAnchors: { landing: [0.25, 0] }
              }
            ]
          }
        ]
      },
      cast: {
        stances: [
          { id: 'actor', support, foot: 'left', height: 1.62, pelvis: [0.63, 0.02], fromSeconds: 0.04, toSeconds: 1.35 }
        ]
      },
      drops: [
        {
          id: 'sample',
          model: {
            materials: { shell: { base: 'color.success' } },
            nodes: [{ id: 'body', type: 'box', size: [0.16, 0.18, 0.16], material: 'shell' }]
          },
          support,
          offset: [0.52, 0.28, miss ? 7 : 0.26],
          fromSeconds: 0.04,
          releaseSeconds: 0.51,
          toSeconds: 1.5
        }
      ],
      ...(floor
        ? {
            contactFloor: {
              id: 'yard',
              level: 0,
              size: [4, 3.2],
              wetness: {
                radius: 0.31,
                lifetimeSeconds: 0.42,
                resolution: [40, 32],
                dry: 'color.warning',
                wet: 'color.accent'
              }
            }
          }
        : {
            water: { level: 0, angularSpeed: 1.44, size: [4, 3.2], color: 'color.accent', segments: 24 },
            spray: { count: 16, radius: 0.012 }
          }),
      contactSound: { asset: 'assets/contact.wav', gain: 0.7 }
    })
  },
  drawAt({ el, clock }) {
    el.take.setFrame(clock)
  }
}
