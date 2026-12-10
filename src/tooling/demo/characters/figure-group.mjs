/**
 * 两个人物的**共用部件组**（带参数）：头 + 五官 + 颈肩 + 耳麦。
 *
 * 这份文件是「共用部分只声明一次」的落点：初音与洛天依的文档各自只写
 * 参数（比例、墨色）与自己独有的部件（双马尾、环形辫、领带、交领…）。
 *
 * 组内约定：
 *   · 引用同组部件用 '#' 前缀（帧、布尔、层序都走这一条规则）；
 *   · 数值参数 { p: 'name' } 或 { p: 'name', k: 系数 }；字符串参数 { s: 'name' }；
 *   · 层序只写相对引用（{after}/{before}），由引擎拓扑排序，不需要魔法数字。
 */

const P = (name, k) => (k === undefined ? { p: name } : { p: name, k })
const S = (name) => ({ s: name })

export const figureGroups = {
  figure: {
    params: {
      hairInk: 'hair',
      skinInk: 'skin',
      lineInk: 'line',
      clothInk: 'cloth',
      eyeInk: 'hair',
      hairHalf: 0.17,
      hairTopV: 0.05,
      hairBottomV: 0.64,
      faceHalf: 0.375,
      chinTight: 0.21,
      faceRight: 1,
      eyeU: 0.31,
      eyeV: 0.46,
      eyeRx: 0.11,
      eyeRy: 0.085,
      browV: 0.33,
      browBend: -0.06,
      mouthV: 0.72,
      neckV: 0.78,
      bodyV: 0.55,
      bodyW: 0.66,
      cupV: 0.46,
      bandBend: 0.2,
      reliefFace: 1.7,
      reliefHair: 1.2
    },
    parts: [
      {
        id: 'hair',
        order: 10,
        tone: 'mid',
        ink: S('hairInk'),
        relief: P('reliefHair'),
        grain: 'strand',
        stroke: { width: { cells: 2 }, tone: 'ink' },
        shape: {
          kind: 'profile',
          frame: 'canvas',
          center: 0.5,
          ridge: [
            [P('hairTopV'), P('hairHalf', 0.29)],
            [0.09, P('hairHalf', 0.7)],
            [0.15, P('hairHalf', 0.93)],
            [0.3, P('hairHalf')],
            [0.46, P('hairHalf')],
            [0.57, P('hairHalf', 0.94)],
            [P('hairBottomV'), P('hairHalf', 0.81)]
          ]
        }
      },
      {
        id: 'body',
        order: { before: '#neck' },
        tone: 'mid',
        structures: [{ kind: 'bump', at: { frame: '#body', u: 0.5, v: 0.35 }, r: { of: '#body', dim: 'w', k: 0.2 }, h: 0.5 }],
        ink: S('clothInk'),
        relief: 0.9,
        shape: {
          kind: 'taper',
          from: { frame: 'canvas', u: 0.5, v: P('bodyV') },
          to: { frame: 'canvas', u: 0.5, v: 1.04 },
          w0: { of: 'canvas', dim: 'w', k: P('bodyW', 0.21) },
          w1: { of: 'canvas', dim: 'w', k: 0.98 },
          cap0: 'flat',
          cap1: 'flat'
        }
      },
      {
        id: 'face',
        order: 20,
        tone: 'light',
        structures: [
          { kind: 'dent', at: { frame: '#face', u: 0.3, v: 0.46 }, r: { of: '#face', dim: 'w', k: 0.15 }, h: -0.55 },
          { kind: 'dent', at: { frame: '#face', u: 0.7, v: 0.46 }, r: { of: '#face', dim: 'w', k: 0.15 }, h: -0.55 },
          { kind: 'ridge', at: { frame: '#face', u: 0.5, v: 0.3 }, to: { frame: '#face', u: 0.5, v: 0.62 }, r: { of: '#face', dim: 'w', k: 0.05 }, h: 0.45 },
          { kind: 'bump', at: { frame: '#face', u: 0.24, v: 0.62 }, r: { of: '#face', dim: 'w', k: 0.17 }, h: 0.35 },
          { kind: 'bump', at: { frame: '#face', u: 0.76, v: 0.62 }, r: { of: '#face', dim: 'w', k: 0.17 }, h: 0.35 },
          { kind: 'bump', at: { frame: '#face', u: 0.5, v: 0.88 }, r: { of: '#face', dim: 'w', k: 0.12 }, h: 0.3 }
        ],
        ink: S('skinInk'),
        relief: P('reliefFace'),
        shape: {
          kind: 'profile',
          frame: '#hair',
          center: 0.5,
          ridge: [
            [0.12, P('faceHalf', 0.53)],
            [0.18, P('faceHalf', 0.85)],
            [0.28, P('faceHalf', 0.97)],
            [0.44, P('faceHalf'), P('faceHalf', 0.97)],
            [0.58, P('faceHalf', 0.96), P('faceHalf', 0.93)],
            [0.68, P('faceHalf', 0.83), P('faceHalf', 0.79)],
            [0.78, P('faceHalf', 0.56), P('faceHalf', 0.51)],
            [0.84, P('chinTight'), P('chinTight', 0.9)]
          ]
        }
      },
      {
        id: 'neck',
        order: { after: '#hair', before: '#face' },
        tone: 'shadow',
        ink: S('skinInk'),
        relief: 0.8,
        shape: {
          kind: 'taper',
          from: { frame: '#face', u: 0.5, v: P('neckV') },
          to: { frame: 'canvas', u: 0.5, v: 0.68 },
          w0: { of: '#face', dim: 'w', k: 0.33 },
          w1: { of: '#face', dim: 'w', k: 0.4 },
          cap0: 'flat',
          cap1: 'flat'
        }
      },
      {
        id: 'eyeWh',
        order: { after: '#face' },
        tone: 'highlight',
        ink: S('lineInk'),
        mirror: true,
        shape: {
          kind: 'ellipse',
          frame: '#face',
          u: P('eyeU'),
          v: P('eyeV'),
          rx: { of: '#face', dim: 'w', k: P('eyeRx') },
          ry: { of: '#face', dim: 'h', k: P('eyeRy') }
        }
      },
      {
        id: 'iris',
        order: { after: '#eyeWh' },
        tone: 'mid',
        ink: S('eyeInk'),
        mirror: true,
        relief: 0.6,
        shape: {
          kind: 'ellipse',
          frame: '#face',
          u: P('eyeU'),
          v: P('eyeV', 1.02),
          rx: { of: '#face', dim: 'w', k: P('eyeRx', 0.55) },
          ry: { of: '#face', dim: 'h', k: P('eyeRy', 0.85) }
        }
      },
      {
        id: 'pupil',
        order: { after: '#iris' },
        tone: 'ink',
        material: 'line',
        ink: S('lineInk'),
        mirror: true,
        shape: {
          kind: 'ellipse',
          frame: '#face',
          u: P('eyeU'),
          v: P('eyeV', 1.04),
          rx: { of: '#face', dim: 'w', k: P('eyeRx', 0.24) },
          ry: { of: '#face', dim: 'w', k: P('eyeRx', 0.24) }
        }
      },
      {
        id: 'glint',
        order: { after: '#pupil' },
        tone: 'highlight',
        ink: S('lineInk'),
        mirror: true,
        shape: {
          kind: 'ellipse',
          frame: '#face',
          u: P('eyeU', 0.95),
          v: P('eyeV', 1.02),
          rx: { of: '#face', dim: 'w', k: P('eyeRx', 0.17) },
          ry: { of: '#face', dim: 'w', k: P('eyeRx', 0.17) }
        }
      },
      {
        id: 'lash',
        order: { after: '#eyeWh' },
        tone: 'ink',
        material: 'line',
        ink: S('lineInk'),
        mirror: true,
        shape: {
          kind: 'ribbon',
          spine: [
            { frame: '#face', u: P('eyeU', 0.6), v: P('eyeV', 0.91) },
            { frame: '#face', u: P('eyeU'), v: P('eyeV', 0.88) },
            { frame: '#face', u: P('eyeU', 1.4), v: P('eyeV', 0.87) }
          ],
          widths: [{ cells: 2 }, { cells: 2 }, { cells: 1 }],
          cap0: 'round',
          cap1: 'point'
        }
      },
      {
        id: 'brow',
        order: { after: '#face' },
        tone: 'ink',
        material: 'line',
        ink: S('lineInk'),
        mirror: true,
        shape: {
          kind: 'ribbon',
          spine: [
            { frame: '#face', u: P('eyeU', 0.55), v: P('browV') },
            { frame: '#face', u: P('eyeU', 1.02), v: P('browV', 0.99) },
            { frame: '#face', u: P('eyeU', 1.38), v: P('browV', 0.9) }
          ],
          widths: [{ cells: 2 }, { cells: 2 }, { cells: 1 }],
          cap0: 'round',
          cap1: 'round'
        }
      },
      {
        id: 'nose',
        order: { after: '#face' },
        tone: 'shadow',
        ink: S('skinInk'),
        relief: 0,
        shape: {
          kind: 'taper',
          from: { frame: '#face', u: 0.5, v: P('mouthV', 0.79) },
          to: { frame: '#face', u: 0.5, v: P('mouthV', 0.87) },
          w0: { cells: 1 },
          w1: { cells: 1 },
          cap0: 'round',
          cap1: 'flat'
        }
      },
      {
        id: 'mouth',
        order: { after: '#face' },
        tone: 'ink',
        material: 'line',
        ink: S('lineInk'),
        clipTo: '#face',
        shape: {
          kind: 'ribbon',
          spine: [
            { frame: '#face', u: 0.43, v: P('mouthV') },
            { frame: '#face', u: 0.5, v: P('mouthV', 1.03) },
            { frame: '#face', u: 0.57, v: P('mouthV') }
          ],
          widths: [{ cells: 2 }, { cells: 2 }, { cells: 2 }],
          cap0: 'round',
          cap1: 'round'
        }
      },
      {
        id: 'bang',
        order: { after: '#face' },
        tone: 'mid',
        ink: S('hairInk'),
        relief: P('reliefHair'),
        shape: {
          kind: 'polygon',
          pts: [
            { frame: '#face', u: 0.0, v: 0.0 },
            { frame: '#face', u: 1.0, v: 0.0 },
            { frame: '#face', u: 1.0, v: 0.24 },
            { frame: '#face', u: 0.8, v: 0.14 },
            { frame: '#face', u: 0.66, v: 0.26 },
            { frame: '#face', u: 0.5, v: 0.12 },
            { frame: '#face', u: 0.34, v: 0.26 },
            { frame: '#face', u: 0.2, v: 0.14 },
            { frame: '#face', u: 0.0, v: 0.24 }
          ]
        }
      },
      {
        id: 'band',
        order: { after: '#bang' },
        tone: 'ink',
        ink: S('lineInk'),
        shape: {
          kind: 'ribbon',
          spine: [
            { frame: '#hair', u: 0.17, v: 0.22 },
            { frame: '#hair', u: 0.5, v: P('bandBend', 1.0) },
            { frame: '#hair', u: 0.83, v: 0.22 }
          ],
          widths: [{ cells: 2 }, { cells: 3 }, { cells: 2 }],
          cap0: 'round',
          cap1: 'round'
        }
      },
      {
        id: 'cup',
        order: 90,
        tone: 'ink',
        ink: S('lineInk'),
        mirror: true,
        shape: {
          kind: 'rrect',
          frame: '#hair',
          u: 0.07,
          v: P('cupV'),
          w: { of: '#hair', dim: 'w', k: 0.1 },
          h: { of: '#hair', dim: 'h', k: 0.13 },
          r: { cells: 1 }
        }
      }
    ]
  }
}
