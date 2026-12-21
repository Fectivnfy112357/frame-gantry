import { createVenuePreset } from './venue-preset.ts'
import { buildWalkway } from './walkway-preset.ts'

export default {
  mount(el, ctx) {
    const { hall } = createVenuePreset(ctx.three, ctx.scene3d)
    ctx.scene.add(
      hall({
        span: 24,
        depth: 60,
        back: -30,
        bays: 13,
        aisle: 6,
        eave: 10,
        rise: 4,
        gallery: 4.7,
        seed: ctx.instanceSeed
      })
    )
    const deck = ctx.scene3d.structure()
    const wood = ctx.scene3d.surface({ kind: 'wood', color: 'color.warning', seed: ctx.instanceSeed, wear: 0.26 })
    const metal = ctx.scene3d.surface({ kind: 'metal', color: 'color.text', seed: ctx.instanceSeed })
    metal.metalness = 0.22
    metal.emissive.copy(metal.color).multiplyScalar(0.17)
    wood.roughness = 0.38
    wood.clearcoat = 0.42
    wood.clearcoatRoughness = 0.28
    wood.color.multiplyScalar(0.89)
    const boards = [
      wood,
      ...[0.56, 1.5, 0.82, 1.15].map((a) => {
        const m = wood.clone()
        m.color.multiplyScalar(a)
        return m
      })
    ]
    for (const platform of [
      {
        objectId: 'main-walk',
        center: [1, 1.21, 5],
        size: [22, 2.85],
        axis: 'x',
        base: -0.35,
        rails: [
          { id: 'edge-1', height: 1, edge: 'negative', from: -10, to: -4 },
          { id: 'edge-2', height: 1, edge: 'negative', from: -2, to: 10 }
        ],
        stairs: [
          [[-3, 1.21, 7], [-5, -0.3, 7], 1, 9],
          [[-1, 1.21, 7], [1, -0.3, 7], 1, 9]
        ]
      },
      { objectId: 'stairs-landing', center: [-2, 1.21, 6.97], size: [2, 1.09], axis: 'x', base: -0.2 },
      {
        objectId: 'left-entry',
        center: [-10.9, 1.21, 5],
        size: [1.8, 2.85],
        axis: 'z',
        base: -0.35,
        stairs: [[[-10.9, 1.21, 3.58], [-10.9, 0.3, 1.93], 1.8, 5]]
      },
      {
        objectId: 'near-walk',
        center: [1, 0.3, -4.5],
        size: [22, 1.75],
        axis: 'x',
        base: -0.35,
        rails: [{ id: 'edge-1', height: 1, edge: 'negative', from: -9, to: 10 }]
      },
      {
        objectId: 'middle-walk',
        center: [1, 0.3, -13],
        size: [22, 1.75],
        axis: 'x',
        base: -0.35,
        rails: [{ id: 'edge-1', height: 1, edge: 'negative', from: -9, to: 10 }]
      },
      {
        objectId: 'far-walk',
        center: [1, 0.3, -21.5],
        size: [22, 1.75],
        axis: 'x',
        base: -0.35,
        rails: [{ id: 'edge-1', height: 1, edge: 'negative', from: -9, to: 10 }]
      },
      { objectId: 'left-walk', center: [-10.9, 0.3, -11.5], size: [1.8, 30], axis: 'z', base: -0.35 },
      {
        objectId: 'upper-deck',
        center: [-8, 4.8, -1],
        size: [2, 1.45],
        axis: 'x',
        chute: { start: [-8, 4.8, -0.275], end: [-4.5, 0.06, 2.15], width: 0.88 },
        base: -0.3,
        rails: [{ id: 'edge-1', height: 1, edge: 'negative', from: -1, to: 1 }],
        stairs: [[[-10.5, 0.3, -1], [-9, 4.8, -1], 1, 16]]
      }
    ])
      buildWalkway(ctx.scene3d.geom.curve, deck, platform, boards, metal)
    ctx.scene.add(deck.build())
    el.take = ctx.scene3d.direct(ctx, {
      samples: 4,
      camera: {
        type: 'path',
        points: [
          [-1.45, 7, 30],
          [-1.05, 7, 27]
        ],
        lookAt: [
          [-3, 3.55, -24],
          [-2.6, 3.8, -24]
        ],
        ease: 'linear'
      },
      sky: {
        kind: 'gradient',
        zenith: 'color.surface',
        horizon: 'color.text',
        sun: { elevation: 28, azimuth: 282 },
        fog: { kind: 'exp', color: 'color.text', density: 0.0045 }
      },
      lights: [
        { id: 'clock', type: 'point', position: [-2, 7, -24], distance: 14 },
        { id: 'balcony', type: 'point', position: [10, 6, -5], distance: 15 },
        { id: 'stairs', type: 'point', position: [-9, 6.5, 5], distance: 12 },
        { id: 'landing', type: 'point', position: [-0.6, 4.3, 10], distance: 8 }
      ],
      water: {
        angularSpeed: 1.44,
        level: 0,
        size: [36, 62],
        amplitude: 0.014,
        wavelength: 1.4,
        segments: 256,
        color: 'color.accent',
        reflection: { kind: 'planar', id: 'basin' }
      },
      pieces: {
        materials: { linen: { kind: 'cloth', color: 'color.text' }, blue: { kind: 'cloth', color: 'color.surface' } },
        groups: [
          {
            parts: [
              { kind: 'box', material: 'linen', at: [3.8, 1.95, 3.68], size: [0.48, 0.61, 0.08] },
              { kind: 'box', material: 'blue', at: [-0.4, 1.9, 3.68], size: [0.33, 0.7, 0.08] }
            ]
          }
        ]
      },
      cast: {
        spectators: [
          { from: [-9.68, 1.21, 5.6], to: [-6, 1.21, 5.6], count: 6, spread: 0.45, facing: 1, walk: 0.3 },
          { from: [-6, 1.21, 4.6], to: [6, 1.21, 4.6], count: 6, spread: 0.65, facing: 3.1, walk: 0.32 },
          { from: [7, 1.21, 5.8], to: [11.5, 1.21, 5.8], count: 6, spread: 0.33, facing: -1, walk: 0.25 },
          { from: [-8, 0.3, -4.5], to: [11, 0.3, -4.5], count: 12, spread: 0.55, facing: 0, walk: 0.3 },
          { from: [-10, 0.3, -13], to: [11, 0.3, -13], count: 14, spread: 0.55, facing: 0, walk: 0.25 },
          { from: [-10, 0.3, -21.5], to: [11, 0.3, -21.5], count: 13, spread: 0.55, facing: 0, walk: 0.4 },
          { from: [12.7, 4.7, -24], to: [12.7, 4.7, 15], count: 32, spread: 0.29, facing: -1.57, walk: 0.22 },
          { from: [13.65, 7.75, -24], to: [13.65, 7.75, 15], count: 48, spread: 0, facing: -1.57, sit: true },
          { from: [14.93, 8.44, -22], to: [14.93, 8.44, 14], count: 25, facing: -1.57, sit: true },
          { from: [-11, 4.7, -27], to: [11, 4.7, -27], count: 17, spread: 0.32, facing: 0, walk: 0.3 }
        ],
        dives: [{ id: 'jump', launch: [-7.14, 4.8, -1], velocity: [3.3, 2.25, 0], takeoff: 6 }],
        swimmers: [
          { id: 'a', from: [-12, 0, 8], to: [-12, 0, 11] },
          { id: 'b', from: [-7, 0, 10], to: [-4, 0, 10], stroke: 'breast' },
          { id: 'c', from: [6, 0, 9], to: [2.5, 0, 9] },
          { id: 'd', from: [-1, 0, 9], to: [-1, 0, 12] },
          { id: 'e', from: [8, 0, 9], to: [9, 0, 12], stroke: 'breast' },
          { id: 'f', from: [-15, 0, 3], to: [-15, 0, 7] },
          { id: 'g', from: [-1, 0, 0], to: [2, 0, 0] },
          { id: 'h', from: [9, 0, 1], to: [6, 0, 1] },
          { id: 'i', from: [-6, 0, -8], to: [-3, 0, -8] },
          { id: 'j', from: [7, 0, -9], to: [4, 0, -9] }
        ]
      },
      spray: { count: 580, radius: 0.009 }
    })
  },
  drawAt({ el, clock }) {
    el.take.setFrame(clock)
  }
}
