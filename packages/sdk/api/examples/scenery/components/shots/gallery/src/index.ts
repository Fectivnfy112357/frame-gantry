export default {
  mount(el, ctx) {
    ctx.light('fill').position.set(-4, 2, -3)
    el.take = ctx.scene3d.direct(ctx, {
      camera: {
        type: 'path',
        points: [
          [-0.775, 2.7, 11.5],
          [0.775, 2.7, 10.3]
        ],
        lookAt: [0, 0.07, 0],
        ease: 'linear'
      },
      sky: {
        kind: 'gradient',
        zenith: 'color.surface',
        horizon: 'color.surface',
        sun: { elevation: 55, azimuth: 309 }
      },
      pieces: {
        materials: {
          ink: { kind: 'stone', color: 'color.muted' },
          brass: { kind: 'metal', color: 'color.warning', wear: 0.08 },
          porcelain: { kind: 'stone', color: 'color.text' },
          lens: { kind: 'luminous', color: 'color.accent', power: 2.8 },
          white: { kind: 'luminous', color: 'color.text', power: 3 }
        },
        floor: { id: 'floor', size: [38, 38], tint: 'color.muted' },
        groups: [
          {
            parts: [
              { kind: 'box', at: [0, 3, -7], size: [28, 7, 0.6], material: 'ink' },
              {
                kind: 'box',
                at: [-12, 2.8, -6.5],
                size: [0.16, 5.7, 0.26],
                material: 'brass',
                repeat: { count: 25, step: [1, 0, 0] }
              },
              {
                kind: 'box',
                at: [-11.68, 3, -6.55],
                size: [0.06, 6, 0.1],
                material: 'white',
                repeat: { count: 25, step: [1, 0, 0] }
              },
              {
                kind: 'beam',
                from: [-5, 0, -6],
                to: [-4, 4.8, -6],
                section: [0.32, 0.42],
                material: 'porcelain',
                repeat: { count: 9, step: [0, 0, 1.28] }
              },
              {
                kind: 'beam',
                from: [-4, 4.8, -6],
                to: [0, 5.5, -6],
                section: [0.2, 0.38],
                material: 'porcelain',
                repeat: { count: 9, step: [0, 0, 1.28] }
              },
              {
                kind: 'beam',
                from: [-4.05, 0, -6],
                to: [-3.94, 3, -6],
                section: [0.07, 0.07],
                material: 'white',
                repeat: { count: 9, step: [0, 0, 1.28] }
              },
              {
                kind: 'beam',
                from: [5, 0, -6],
                to: [4, 4.8, -6],
                section: [0.32, 0.42],
                material: 'porcelain',
                repeat: { count: 9, step: [0, 0, 1.28] }
              },
              {
                kind: 'beam',
                from: [4, 4.8, -6],
                to: [0, 5.5, -6],
                section: [0.2, 0.38],
                material: 'porcelain',
                repeat: { count: 9, step: [0, 0, 1.28] }
              },
              {
                kind: 'beam',
                from: [4.05, 0, -6],
                to: [3.94, 3, -6],
                section: [0.07, 0.07],
                material: 'white',
                repeat: { count: 9, step: [0, 0, 1.28] }
              },
              {
                kind: 'box',
                at: [-2, 1.6, 1.8],
                size: [0.39, 3.2, 0.57],
                material: 'ink',
                repeat: { count: 2, step: [3.7, 0, 0] }
              },
              {
                kind: 'box',
                at: [-2.16, 1.59, 2.106],
                size: [0.034, 3.12, 0.036],
                material: 'brass',
                repeat: { count: 2, step: [3.7, 0, 0] }
              }
            ]
          },
          {
            from: [-3.6, 0, 0],
            to: [3.6, 0, 0],
            spin: [0, 0.768, 0],
            parts: [
              { kind: 'box', at: [0, 1.55, 0], size: [0.94, 3.1, 0.94], material: 'lens' },
              {
                kind: 'box',
                at: [0, 0.15, 0],
                size: [0.96, 0.055, 0.96],
                material: 'ink',
                repeat: { count: 7, step: [0, 0.44, 0] }
              },
              { kind: 'box', at: [0, 3.15, 0], size: [0.61, 0.1, 0.61], material: 'white' }
            ]
          }
        ]
      }
    })
  },
  drawAt({ el, clock }) {
    el.take.setFrame(clock)
  }
}
