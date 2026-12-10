/**
 * 场景文档：夜色街角便利店。
 *
 * 这份文档里没有矩阵、没有顶点、没有像素坐标：只有「什么形状、什么材质角色、
 * 放在什么上面、贴着哪一面、朝哪、对齐到哪、间距多少」，以及景别与光照预设。
 * 参考图只用来定构成与画质，渲染链路不读任何位图。
 *
 * 参数化：同一份文档换参数就是另一处店（第二张图就是这么来的）。
 */

let autoId = 0
const box = (id, size, look, place, extra = {}) => ({ id, shape: { kind: 'box', size }, look, place, ...extra })
const cyl = (id, radius, height, look, place, extra = {}) => ({
  id,
  shape: { kind: 'cylinder', radius, height, segments: extra.segments ?? 24, rim: extra.rim ?? 0 },
  look, place
})

export function shopSceneDoc(params = {}) {
  autoId = 0
  const P = {
    // —— 可换的参数（第二张图改这里）
    signText: 'HOSHIZORA',
    signSub: 'MART',
    hoursText: '24H',
    signWidth: 11.4,
    signHeight: 1.1,
    storeWidth: 11.8,
    glassHeight: 2.37,
    upperHeight: 2.0,
    bollardCount: 6,
    bollardPitch: 3.0,
    lightPreset: 'night-street',
    interior: 'open',
    signLit: true,
    shot: 'wide',
    from: 'front-right',
    focal: 24,
    fill: 0.72,
    height: 1.48,
    pitch: -3,
    azimuth: 10,
    width: 1600,
    heightPx: 900,
    exposureTarget: undefined,
    ...params
  }
  const halfW = P.storeWidth / 2
  const mullionPitch = (P.storeWidth - 0.9) / 7

  return {
    units: 'm',
    scale: 'adult-1.72',
    name: 'corner-store-' + P.lightPreset,

    assets: {
      // ——————————————————————————— 场地（世界坐标：路面 y=0，人行道顶 0.12，建筑线 z=0.4）
      site: {
        parts: [
          box('road', [34, 0.2, 12], 'asphalt.wet', { on: 'ground', offset: { y: -0.2, z: -9.6 } }, { tags: ['ground'] }),
          box('walk', [14, 0.24, 4.0], 'paver.wet', { on: 'ground', offset: { y: -0.12, z: -1.6 } }, { tags: ['ground'] }),
          { id: 'kerb', shape: { kind: 'box', size: [14, 0.26, 0.22], radius: 0.035, segments: 3 }, look: 'concrete.pavers', place: { on: 'ground', offset: { y: -0.13, z: -3.49 } } },
          {
            id: 'drain',
            shape: { kind: 'box', size: [0.045, 0.035, 0.42] }, look: 'metal.steel',
            mods: [{ kind: 'array', axis: 'x', count: 7, pitch: 0.075 }],
            place: { on: 'ground', offset: { x: 3.1, y: 0.125, z: -3.28 } }
          },
          {
            id: 'tactile',
            shape: { kind: 'box', size: [0.055, 0.02, 0.055] }, look: 'concrete.pavers',
            mods: [{ kind: 'array', axis: 'x', count: 26, pitch: 0.16 }],
            place: { on: 'ground', offset: { x: -2.0, y: 0.122, z: -2.95 } }
          },
          {
            id: 'lane',
            shape: { kind: 'box', size: [0.9, 0.012, 0.14] }, look: 'road.paint',
            mods: [{ kind: 'array', axis: 'x', count: 17, pitch: 1.9 }],
            place: { on: 'ground', offset: { y: 0.006, z: -5.7 } }
          }
        ],
        slots: {
          storePad: { from: 'walk', face: 'top', u: 0.5, v: 1.0 },
          kerbLine: { from: 'walk', face: 'top', u: 0.5, v: 0.06 },
          lampBase: { from: 'walk', face: 'top', u: 0.16, v: 0.06 }
        }
      },

      // ——————————————————————————— 便利店（局部：x 居中，y=0 地面，z=0 临街立面，+z 向内）
      store: {
        scale: 'adult-1.72',
        parts: [
          box('pad', [P.storeWidth, 0.14, 5.6], 'concrete.cold', { on: 'ground', offset: { y: -0.16, z: 2.8 } }),
          box('interiorFloor', [P.storeWidth - 0.6, 0.05, 5.2], 'floor.tile', { on: 'ground', offset: { z: 2.6 } }),
          box('backWall', [P.storeWidth, 3.4, 0.3], 'interior.wall', { on: 'ground', offset: { z: 5.45 } }),
          box('sideL', [0.3, 3.4, 5.6], 'interior.wall', { on: 'ground', offset: { x: -halfW + 0.15, z: 2.8 } }),
          box('sideR', [0.3, 3.4, 5.6], 'interior.wall', { on: 'ground', offset: { x: halfW - 0.15, z: 2.8 } }),
          box('ceiling', [P.storeWidth, 0.3, 5.6], 'interior.ceiling', { on: 'ground', offset: { y: 3.4, z: 2.8 } }),

          // 店招：深色檐口 + 白色发光面板 + 上墙
          box('signFascia', [P.storeWidth - 0.4, 1.3, 0.45], 'metal.dark', { on: 'ground', offset: { y: 2.96, z: 0.08 } }),
          { id: 'signPanel', shape: { kind: 'box', size: [P.signWidth, P.signHeight, 0.08] }, look: 'sign.panel', place: { on: 'ground', offset: { y: 3.04, z: -0.27 } } },
          box('upperBand', [P.storeWidth + 0.1, 0.3, 0.45], 'metal.dark', { on: 'ground', offset: { y: 4.26, z: 0.1 } }),
          box('upperWall', [P.storeWidth, P.upperHeight, 0.38], 'plaster.panel', { on: 'ground', offset: { y: 4.56, z: 0.12 } }),
          box('parapet', [P.storeWidth + 0.2, 0.18, 0.5], 'metal.dark', { on: 'ground', offset: { y: 4.56 + P.upperHeight, z: 0.14 } }),
          // 立面精度：板缝、檐口线脚、落水管——这些是「细节密度」的来源
          {
            id: 'panelJoint',
            shape: { kind: 'box', size: [0.05, P.upperHeight - 0.2, 0.05] }, look: 'metal.dark',
            mods: [{ kind: 'array', axis: 'x', count: 7, pitch: P.storeWidth / 7 }],
            place: { on: 'ground', offset: { y: 4.66, z: -0.06 } }
          },
          box('cornice', [P.storeWidth + 0.3, 0.1, 0.62], 'metal.dark', { on: 'ground', offset: { y: 4.36, z: -0.12 } }),
          cyl('downpipe', 0.055, 6.3, 'metal.dark', { on: 'ground', offset: { x: -halfW + 0.05, z: -0.14 } }, { segments: 8 }),
          box('pipeBracketA', [0.16, 0.05, 0.12], 'metal.dark', { on: 'ground', offset: { x: -halfW + 0.05, y: 2.2, z: -0.14 } }),
          box('pipeBracketB', [0.16, 0.05, 0.12], 'metal.dark', { on: 'ground', offset: { x: -halfW + 0.05, y: 4.9, z: -0.14 } }),

          // 店面：踢脚、玻璃、竖框、过梁、檐口、柱
          box('kick', [P.storeWidth - 0.6, 0.35, 0.22], 'metal.dark', { on: 'ground', offset: { z: 0.02 } }),
          box('glass', [P.storeWidth - 0.6, P.glassHeight, 0.05], 'glass.clear', { on: 'ground', offset: { y: 0.35, z: 0.05 } }),
          {
            id: 'mullion',
            shape: { kind: 'box', size: [0.07, P.glassHeight, 0.16], radius: 0.008, segments: 2 },
            look: 'metal.dark',
            mods: [{ kind: 'array', axis: 'x', count: 8, pitch: mullionPitch }],
            place: { on: 'ground', offset: { y: 0.35, z: 0.02 } }
          },
          box('headBeam', [P.storeWidth - 0.2, 0.24, 0.34], 'metal.dark', { on: 'ground', offset: { y: 2.72, z: 0.03 } }),
          box('pilasterL', [0.4, 4.45, 0.42], 'metal.dark', { on: 'ground', offset: { x: -halfW + 0.1, z: 0.05 } }),
          box('pilasterR', [0.4, 4.45, 0.42], 'metal.dark', { on: 'ground', offset: { x: halfW - 0.1, z: 0.05 } }),
          box('soffit', [P.storeWidth + 0.1, 0.1, 0.6], 'metal.dark', { on: 'ground', offset: { y: 2.86, z: -0.2 } }),

          // 店内：灯箱、货架、柜台、冷柜
          {
            id: 'lightBar',
            shape: { kind: 'box', size: [2.4, 0.06, 0.8] }, look: 'interior.lightbox',
            mods: [{ kind: 'array', axis: 'x', count: 3, pitch: 3.5 }],
            place: { on: 'ground', offset: { y: 3.36, z: 2.5 } }
          },
          // 垂直于橱窗的货架排：从橱窗望进去是「一排排后退的货架」，而不是一堵被照亮的墙
          { id: 'gondolaA', shape: { kind: 'box', size: [0.85, 1.34, 3.1] }, look: 'shelf.goods', place: { on: 'ground', offset: { x: -4.1, z: 3.2 } } },
          { id: 'gondolaB', shape: { kind: 'box', size: [0.85, 1.34, 3.1] }, look: 'shelf.goods', place: { on: 'ground', offset: { x: -2.0, z: 3.2 } } },
          { id: 'gondolaC', shape: { kind: 'box', size: [0.85, 1.34, 3.1] }, look: 'shelf.goods', place: { on: 'ground', offset: { x: 0.2, z: 3.2 } } },
          { id: 'gondolaD', shape: { kind: 'box', size: [0.85, 1.34, 3.1] }, look: 'shelf.goods', place: { on: 'ground', offset: { x: 2.4, z: 3.2 } } },
          { id: 'gondolaRailA', shape: { kind: 'box', size: [0.9, 0.05, 3.15] }, look: 'shelf.metal', place: { on: 'ground', offset: { x: -4.1, y: 1.34, z: 3.2 } } },
          { id: 'gondolaRailB', shape: { kind: 'box', size: [0.9, 0.05, 3.15] }, look: 'shelf.metal', place: { on: 'ground', offset: { x: -2.0, y: 1.34, z: 3.2 } } },
          { id: 'gondolaRailC', shape: { kind: 'box', size: [0.9, 0.05, 3.15] }, look: 'shelf.metal', place: { on: 'ground', offset: { x: 0.2, y: 1.34, z: 3.2 } } },
          { id: 'gondolaRailD', shape: { kind: 'box', size: [0.9, 0.05, 3.15] }, look: 'shelf.metal', place: { on: 'ground', offset: { x: 2.4, y: 1.34, z: 3.2 } } },
          // 吊装灯带：从橱窗往里看能看到它，室内才有「顶光」的方向感
          { id: 'stripA', shape: { kind: 'box', size: [0.16, 0.05, 4.0] }, look: 'interior.lightbox', place: { on: 'ground', offset: { x: -3.0, y: 3.02, z: 3.0 } } },
          { id: 'stripB', shape: { kind: 'box', size: [0.16, 0.05, 4.0] }, look: 'interior.lightbox', place: { on: 'ground', offset: { x: 1.3, y: 3.02, z: 3.0 } } },
          { id: 'shelfA', shape: { kind: 'box', size: [3.2, 1.42, 0.5] }, look: 'shelf.goods', place: { against: { part: 'backWall', face: 'front' }, u: 0.16, v: 0 } },
          { id: 'shelfB', shape: { kind: 'box', size: [3.2, 1.42, 0.5] }, look: 'shelf.goods', place: { against: { part: 'backWall', face: 'front' }, u: 0.5, v: 0 } },
          { id: 'shelfC', shape: { kind: 'box', size: [3.2, 1.42, 0.5] }, look: 'shelf.goods', place: { against: { part: 'backWall', face: 'front' }, u: 0.84, v: 0 } },
          {
            id: 'shelfRails',
            shape: { kind: 'box', size: [3.25, 0.05, 0.55] }, look: 'shelf.metal',
            mods: [{ kind: 'array', axis: 'y', count: 4, pitch: 0.35 }],
            place: { against: { part: 'backWall', face: 'front' }, u: 0.16, v: 0 }
          },
          box('counter', [2.5, 0.9, 0.8], 'counter.white', { on: 'ground', offset: { x: 2.3, z: 2.1 } }),
          { id: 'shelfRowA', shape: { kind: 'box', size: [4.6, 1.35, 0.55] }, look: 'shelf.goods', place: { on: 'ground', offset: { x: -2.0, z: 2.9 } } },
          { id: 'shelfRowB', shape: { kind: 'box', size: [4.6, 1.35, 0.55] }, look: 'shelf.goods', place: { on: 'ground', offset: { x: -2.0, z: 4.0 } } },
          box('counterTop', [2.5, 0.08, 0.86], 'paper.white', { on: 'ground', offset: { x: 2.3, y: 0.9, z: 2.1 } }),
          box('fridge', [1.3, 2.0, 0.62], 'metal.dark', { on: 'ground', offset: { x: -4.75, z: 4.9 } }),
          { id: 'fridgeDoor', shape: { kind: 'box', size: [1.16, 1.7, 0.03] }, look: 'interior.lightbox', place: { against: { part: 'fridge', face: 'front' }, u: 0.5, v: 0.18 } }
        ],
        anchors: {
          entranceL: { from: 'glass', face: 'front', u: 0.2, v: 0.62 },
          entranceC: { from: 'glass', face: 'front', u: 0.45, v: 0.62 },
          entranceR: { from: 'glass', face: 'front', u: 0.7, v: 0.62 },
          interiorL: { from: 'lightBar', face: 'bottom', u: 0.14, v: 0.5 },
          interiorC: { from: 'lightBar', face: 'bottom', u: 0.5, v: 0.5 },
          interiorR: { from: 'lightBar', face: 'bottom', u: 0.86, v: 0.5 },
          signCenter: { from: 'signPanel', face: 'front', u: 0.5, v: 0.5 },
          aimPoint: { from: 'glass', face: 'front', u: 0.42, v: 0.55 }
        },
        slots: {
          bikeLean: { from: 'glass', face: 'front', u: 0.24, v: 0.35 },
          coneSpot: { from: 'glass', face: 'front', u: 0.33, v: 0.05 },
          binSpot: { from: 'glass', face: 'front', u: 0.58, v: 0.05 },
          vendingPad: { from: 'glass', face: 'front', u: 0.06, v: 0.05 }
        }
      },

      // ——————————————————————————— 护柱（沿路缘阵列）
      bollards: {
        parts: [
          {
            id: 'post',
            shape: { kind: 'cylinder', radius: 0.055, height: 0.92, rim: 0.012, segments: 14 },
            look: 'metal.dark',
            mods: [{ kind: 'array', axis: 'x', count: P.bollardCount, pitch: P.bollardPitch }],
            place: { on: 'ground' }
          },
          {
            id: 'base',
            shape: { kind: 'cylinder', radius: 0.085, height: 0.05, rim: 0.01, segments: 14 },
            look: 'metal.steel',
            mods: [{ kind: 'array', axis: 'x', count: P.bollardCount, pitch: P.bollardPitch }],
            place: { on: 'ground' }
          },
          {
            id: 'band',
            shape: { kind: 'cylinder', radius: 0.058, height: 0.06, segments: 14 },
            look: 'paint.white',
            mods: [{ kind: 'array', axis: 'x', count: P.bollardCount, pitch: P.bollardPitch }],
            place: { on: 'ground', offset: { y: 0.74 } }
          }
        ]
      },

      // ——————————————————————————— 自行车
      bike: {
        parts: [
          { id: 'wheelRear', shape: { kind: 'torus', radius: 0.325, tube: 0.036, segments: 26, tubeSegments: 8 }, look: 'rubber.black', place: { on: 'ground', offset: { z: -0.52 } } },
          { id: 'wheelFront', shape: { kind: 'torus', radius: 0.325, tube: 0.036, segments: 26, tubeSegments: 8 }, look: 'rubber.black', place: { on: 'ground', offset: { z: 0.52 } } },
          { id: 'discRear', shape: { kind: 'cylinder', radius: 0.275, height: 0.006, segments: 22 }, look: 'panel.dark', place: { on: { part: 'wheelRear', face: 'top' }, offset: { y: -0.325 }, pitch: 90 } },
          { id: 'discFront', shape: { kind: 'cylinder', radius: 0.275, height: 0.006, segments: 22 }, look: 'panel.dark', place: { on: { part: 'wheelFront', face: 'top' }, offset: { y: -0.325 }, pitch: 90 } },
          { id: 'downTube', shape: { kind: 'cylinder', radius: 0.028, height: 1.0, segments: 10 }, look: 'metal.steel', place: { span: { from: 'hubRear', to: 'hubFront' } } },
          { id: 'saddleMount', shape: { kind: 'box', size: [0.05, 0.05, 0.05] }, look: 'metal.steel', place: { on: 'ground', offset: { y: 0.62, z: -0.24 } } },
          { id: 'barMount', shape: { kind: 'box', size: [0.05, 0.05, 0.05] }, look: 'metal.steel', place: { on: 'ground', offset: { y: 0.72, z: 0.42 } } },
          { id: 'seatTube', shape: { kind: 'cylinder', radius: 0.02, height: 0.6, segments: 8 }, look: 'metal.steel', place: { span: { from: 'hubRear', to: 'saddleMount' } } },
          { id: 'headTube', shape: { kind: 'cylinder', radius: 0.02, height: 0.6, segments: 8 }, look: 'metal.steel', place: { span: { from: 'hubFront', to: 'barMount' } } },
          { id: 'topTube', shape: { kind: 'cylinder', radius: 0.018, height: 0.6, segments: 8 }, look: 'metal.steel', place: { span: { from: 'saddleMount', to: 'barMount' } } },
          { id: 'saddle', shape: { kind: 'box', size: [0.26, 0.05, 0.1], radius: 0.02, segments: 2 }, look: 'rubber.black', place: { on: { part: 'saddleMount', face: 'top' } } },
          { id: 'handlebar', shape: { kind: 'box', size: [0.42, 0.035, 0.035], radius: 0.012, segments: 2 }, look: 'metal.steel', place: { on: { part: 'barMount', face: 'top' } } }
        ],
        anchors: {
          hubRear: { from: 'wheelRear' },
          hubFront: { from: 'wheelFront' }
        }
      },

      // ——————————————————————————— 路锥
      cone: {
        parts: [
          box('base', [0.32, 0.025, 0.32], 'paint.orange', { on: 'ground' }),
          { id: 'coneBody', shape: { kind: 'revolve', profile: [[0, 0.02], [0.16, 0.02], [0.155, 0.05], [0.04, 0.52], [0.026, 0.56], [0, 0.56]], segments: 20 }, look: 'paint.orange', place: { on: 'ground' } },
          cyl('band', 0.075, 0.06, 'paint.white', { on: 'ground', offset: { y: 0.3 } }, { segments: 16 })
        ]
      },

      // ——————————————————————————— 路边灯
      lamp: {
        parts: [
          cyl('pole', 0.075, 5.3, 'metal.dark', { on: 'ground' }, { segments: 12, rim: 0.01 }),
          box('arm', [0.07, 0.07, 1.15], 'metal.dark', { on: 'ground', offset: { y: 5.26, z: -0.55 } }),
          box('head', [0.34, 0.12, 0.52], 'metal.dark', { on: 'ground', offset: { y: 5.18, z: -1.05 } }),
          { id: 'lampLens', shape: { kind: 'box', size: [0.28, 0.03, 0.44] }, look: 'lamp.lens', place: { on: 'ground', offset: { y: 5.14, z: -1.05 } } }
        ],
        slots: { lampHead: { from: 'lampLens', face: 'bottom', u: 0.5, v: 0.5 } }
      },

      // ——————————————————————————— 邻栋：把便利店嵌进一整条沿街建筑里
      neighbors: {
        parts: [
          box('massL', [12, 7.4, 6.4], 'plaster.panel', { on: 'ground', offset: { x: -11.9, z: 3.2 } }, { tags: ['adjacent'] }),
          box('massR', [11, 7.4, 6.4], 'plaster.panel', { on: 'ground', offset: { x: 10.9, z: 3.2 } }, { tags: ['adjacent'] }),
          {
            id: 'neighborWindows',
            shape: { kind: 'box', size: [0.8, 0.55, 0.06] }, look: 'lamp.lens',
            mods: [{ kind: 'array', axis: 'x', count: 4, pitch: 2.0 }],
            place: { on: 'ground', offset: { x: -16.5, y: 4.4, z: -0.06 } }
          },
          { id: 'neon', shape: { kind: 'box', size: [0.12, 1.6, 0.1] }, look: 'neon.red', place: { on: 'ground', offset: { x: -7.6, y: 2.2, z: -0.1 } } }
        ]
      },

      // ——————————————————————————— 街对面的楼
      block: {
        parts: [
          box('blockA', [10, 9.5, 8], 'concrete.cold', { on: 'ground', offset: { x: -26, z: 14 } }),
          box('blockB', [12, 12.0, 9], 'concrete.cold', { on: 'ground', offset: { x: -12, z: 17 } }),
          box('blockC', [9, 8.0, 8], 'concrete.cold', { on: 'ground', offset: { x: 20, z: 15 } }),
          {
            id: 'windowsA',
            shape: { kind: 'box', size: [0.9, 0.5, 0.05] }, look: 'sign.glow',
            mods: [{ kind: 'array', axis: 'x', count: 4, pitch: 1.6 }],
            place: { on: 'ground', offset: { x: -28.5, y: 5.2, z: 10.1 } }
          },
          {
            id: 'windowsB',
            shape: { kind: 'box', size: [0.7, 0.45, 0.05] }, look: 'lamp.lens',
            mods: [{ kind: 'array', axis: 'x', count: 3, pitch: 2.4 }],
            place: { on: 'ground', offset: { x: -15.2, y: 7.2, z: 12.7 } }
          }
        ]
      }
    },

    instances: [
      { asset: 'site', as: 'site' },
      { asset: 'store', as: 'store', at: { anchor: 'site.slots.storePad' } },
      { asset: 'bollards', as: 'bollards', at: { anchor: 'site.slots.kerbLine' }, nudge: { x: -9.0 } },
      { asset: 'bike', as: 'bike', at: { anchor: 'store.slots.bikeLean', drop: 'ground' }, turn: 94, tilt: 8, nudge: { x: 0.35, z: -0.8 } },
      { asset: 'cone', as: 'cone', at: { anchor: 'store.slots.coneSpot', drop: 'ground' }, nudge: { z: -0.5 } },
      { asset: 'lamp', as: 'lamp', at: { anchor: 'site.slots.lampBase' }, nudge: { x: -6.5 } },
      { asset: 'neighbors', as: 'neighbors' },
      { asset: 'block', as: 'block' }
    ],

    lights: [
      { anchor: 'lamp.slots.lampHead', role: 'street-lamp' },
      { anchor: 'store.anchors.entranceL', role: 'entrance', offset: { z: -1.5, y: 0.15 } },
      { anchor: 'store.anchors.entranceC', role: 'entrance', offset: { z: -1.5, y: 0.15 } },
      { anchor: 'store.anchors.entranceR', role: 'entrance', offset: { z: -1.5, y: 0.15 } },
      { anchor: 'store.anchors.interiorL', role: 'interior' },
      { anchor: 'store.anchors.interiorC', role: 'interior' },
      { anchor: 'store.anchors.interiorR', role: 'interior' }
    ],

    light: {
      preset: P.lightPreset, key: 'behind-left', colorTemp: 4200, interior: P.interior, sign: P.signLit,
      exposureTarget: P.exposureTarget
    },

    camera: {
      shot: P.shot,
      subject: 'store',
      from: P.from,
      aim: 'store.anchors.aimPoint',
      offset: P.azimuth,
      height: P.height,
      pitch: P.pitch,
      focal: P.focal,
      fill: P.fill,
      size: [P.width, P.heightPx]
    },

    /** 招牌文字：不是几何，是材质贴花；引擎按这一段覆写 sign.panel 的 decal */
    signLabel: { text: P.signText, sub: P.signSub, hours: P.hoursText, panelHeight: P.signHeight, panelWidth: P.signWidth },

    /** 诊断用的角色标签 */
    roles: {
      'store.signPanel': 'sign',
      'store.shelfA': 'shelf',
      'store.shelfB': 'shelf',
      'store.shelfC': 'shelf',
      'store.counter': 'counter',
      'cone.coneBody': 'cone'
    }
  }
}

export default shopSceneDoc
