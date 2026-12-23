import { vehicleLight } from './vehicle-light.mjs'
import { viaduct } from './viaduct.mjs'
import { towers } from './towers.ts'
const steel = [0.32, 0.37, 0.43],
  iron = [0.105, 0.138, 0.19],
  silver = [0.63, 0.7, 0.76],
  gold = [2.8, 0.83, 0.13],
  ice = [0.14, 1.7, 2.7],
  red = [3.2, 0.026, 0.043],
  white = [2.4, 2.67, 2.75],
  pink = [2.35, 0.048, 0.41]
const pi = Math.PI
// 静态街区与活动车队共用原型，每组运动只改父节点的绝对变换。
export function build(ctx, scene, surface, hybrid = false) {
  const T = ctx.three
  // 街道与交通从各自装配起点取样，楼群增减构件不会改变沿街店名和车流位置。
  let seed = 1698920899
  const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const pick = (xs) => xs[Math.floor(r() * xs.length)]
  const shapes = {
    box: new T.BoxGeometry(),
    tube: new T.CylinderGeometry(0.5, 0.5, 1, 16),
    face: new T.PlaneGeometry(),
    ring: new T.TorusGeometry(1, 0.034, 10, 120),
    wire: new T.TorusGeometry(1, 0.004, 6, 128)
  }
  const distantTube = new T.CylinderGeometry(0.5, 0.5, 1, 8)
  const stock = ctx.material('color.surface')
  function profile(id, outer, depth, bevel) {
    const part = ctx.scene3d.geom.solid({
      id,
      kind: 'extrude',
      section: { outer, holes: [] },
      totalDepth: depth,
      material: stock,
      edge: bevel ? { lateral: bevel, axial: bevel, steps: 3 } : undefined
    })
    if (part.status !== 'solid') throw Error(id)
    part.object.visible = false
    const g = part.object.geometry.clone()
    g.center()
    shapes[id] = g
  }
  // 同一条圆角剖面用于玻璃、窗台和檐口。引擎在侧面按弧长分配 U，整圈归一化后跨圆角连续。
  const section = []
  for (const [i, [cx, cy]] of [
    [0.32, 0.32],
    [-0.32, 0.32],
    [-0.32, -0.32],
    [0.32, -0.32]
  ].entries()) {
    for (let j = 0; j <= 4; j++) {
      const angle = ((i + j / 4) * pi) / 2
      section.push([cx + 0.18 * Math.cos(angle), cy + 0.18 * Math.sin(angle)])
    }
  }
  profile('rounded', section.reverse(), 1)
  shapes.rounded.rotateX(-pi / 2)
  const { uv } = shapes.rounded.attributes
  const perimeter = 4 * 0.64 + 32 * 0.18 * Math.sin(pi / 16)
  for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) / perimeter)
  profile(
    'cladding',
    [
      [-0.49, -0.42],
      [-0.49, 0.33],
      [-0.34, 0.49],
      [0.41, 0.49],
      [0.49, 0.41],
      [0.49, -0.33],
      [0.33, -0.49],
      [-0.42, -0.49]
    ],
    1,
    0.009
  )
  profile(
    'coach',
    [
      [-1.46, -1.18],
      [-1.74, -0.72],
      [-1.74, 0.6],
      [-1.21, 1.27],
      [1.21, 1.27],
      [1.74, 0.6],
      [1.74, -0.72],
      [1.46, -1.18]
    ],
    14,
    0.115
  )
  profile(
    'chassis',
    [
      [-0.93, -0.35],
      [-1.04, 0.02],
      [-0.88, 0.32],
      [0.88, 0.32],
      [1.04, 0.02],
      [0.93, -0.35]
    ],
    4.9,
    0.072
  )
  profile(
    'canopy',
    [
      [-0.91, -0.32],
      [-0.64, 0.3],
      [0.64, 0.3],
      [0.91, -0.32]
    ],
    2.67,
    0.094
  )
  const groups = new Map(),
    animation = []
  let parent = scene
  function put(type, x, y, z, w, h, d, col, k = 0, ry = 0, rz = 0, rx = 0, v = 0) {
    // 远处圆塔、天线减少环向分段。街口立柱与车轮始终保留完整截面。
    const farTube = type === 'tube' && parent === scene && (Math.abs(x) > 500 || z < -1250 || z > 3000)
    const { geometry, material } = surface(type, k, col, v, w, h, d, farTube ? distantTube : shapes[type])
    // 每个 structure 只放同一几何，材质再由引擎分组，避免生成光追不支持的异构批次。
    if (!groups.has(parent)) groups.set(parent, new Map())
    const prototypes = groups.get(parent)
    if (!prototypes.has(geometry)) prototypes.set(geometry, ctx.scene3d.structure())
    const part = prototypes.get(geometry).place(geometry, material, [x, y, z])
    part.scale.set(w, h, d)
    part.rotation.set(rx, ry, rz, 'YXZ')
  }
  const box = (...a) => put('box', ...a),
    light = (x, y, z, w, h, d, c, ry = 0, rz = 0) => box(x, y, z, w, h, d, c, 2, ry, rz)
  const round = (...a) => put('tube', ...a)
  function wall(x, y, z, w, h, d, c, kind = 1, shape = 'box') {
    put(shape, x, y, z, w, h, d, c, kind, 0, 0, 0, r())
  }
  function sign(x, y, z, w, h, id, angle = 0, power = 1.48) {
    box(x, y, z, w + 0.25, h + 0.34, 0.39, iron, 0, angle)
    put(
      'face',
      x + 0.54 * Math.sin(angle),
      y,
      z + 0.54 * Math.cos(angle),
      w,
      h,
      1,
      [power, power, power],
      3,
      angle,
      0,
      0,
      id
    )
  }
  function beam(a, b, width, col, kind = 0) {
    const p = new T.Vector3(...a),
      q = new T.Vector3(...b)
    const l = p.distanceTo(q)
    const d = q.clone().sub(p)
    const center = p.lerp(q, 0.5)
    box(...center.toArray(), width, l, width, col, kind, Math.atan2(d.x, d.z), 0, Math.acos(d.y / l))
  }
  function antenna(x, y, z, h) {
    round(x, y + h * 0.5, z, 0.67, h, 0.67, steel)
    round(x, y + h * 0.24, z, 2.5, h * 0.48, 2.5, iron)
    light(x, y + h, z, 0.97, 1.35, 0.97, red)
  }
  towers({ put, box, round, sign, light, antenna, steel, iron, silver, ice, white, gold, red, pink })
  viaduct({ box, beam, light, put, steel, iron, silver, gold, ice })
  // 码头双塔、悬空环形船坞和支撑桁架
  function halo(z, y, radius, col) {
    for (const k of [-1, 1]) {
      const x = k * (radius + 13)
      wall(x, y * 0.63, z, 24, y * 1.26, 46, iron)
      for (let n = -1; n < 2; n++) light(x + n * 6, y * 0.68, z + 23.1, 1, y * 0.95, 0.36, col)
      beam([x, 0, z + 65], [x, y, z], 6, steel)
      beam([x, y * 0.28, z], [k * radius * 0.69, y - radius * 0.7, z], 5, silver)
      antenna(x, y * 1.26, z, 42)
      sign(x, y * 1.07, z + 23.55, 18, 29, k === 1 ? 0 : 2)
    }
    for (let m = -1; m <= 1; m++) {
      put('ring', 0, y, z + m * 5, radius, radius, radius, steel)
      put('wire', 0, y, z + m * 5, radius * 0.965, radius * 0.965, radius, col, 2)
    }
    for (let i = 0; i < 78; i++) {
      const a = (i * pi) / 39,
        x = radius * Math.sin(a),
        b = y + radius * Math.cos(a)
      box(x, b, z, 4.5, 9, 18, iron, 0, 0, -a)
      light(x, b, z + 9.1, 3.6, i % 3 ? 0.6 : 4, 0.2, i % 3 ? col : white, 0, -a)
    }
  }
  halo(284, 134, 74, gold)
  halo(-966, 235, 184, ice)
  // 沿岸检修栈桥和港池浮台
  for (const s of [-1, 1]) {
    for (let i = 0; i < 13; i++) {
      const z = 204 - i * 94
      const len = 72 + r() * 213
      box(s * (500 - len / 2), 2.7, z, len, 5.4, 48, iron)
      light(s * (499 - len / 2), 5.45, z + 23, len, 0.52, 0.92, gold)
      for (let j = 0; j < 16; j++) {
        const x = s * (500 - len * r())
        box(x, 7.6, z + 32 * r() - 16, 11, 4.44, 4.2, pick([iron, steel, silver]))
        light(x, 10.11, z, 1.7, 0.5, 1.7, ice)
      }
      const arm = s * (520 - len)
      beam([arm, 3, z], [arm, 67, z], 4.5, steel)
      beam([arm + s * 23, 54, z], [arm - s * 74, 54, z], 2.8, steel)
      beam([arm, 67, z], [arm - s * 72, 54, z], 0.74, iron)
      light(arm, 67, z, 1.75, 2, 1.75, red)
      light(arm - s * 74, 54, z, 1.75, 2, 1.75, gold)
    }
  }
  // 沿街裙楼、空调机组、消防梯和侧挂灯箱
  for (const s of [-1, 1]) {
    for (let j = 0; j < 29; j++) {
      const z = 635 + j * 39
      if (j % 5 === 4) continue
      const h = 25 + 46 * r()
      const hue = pick([gold, ice, pink, red])
      // 沿街裙楼从店招以上向后收进，留出连续的弧形幕墙和深檐。
      const setback = (j + s) % 3 === 0
      const glaze = setback ? [0.32, 0.42, 0.51] : [0.21, 0.35, 0.43]
      put('rounded', s * 27, h / 2, z, 20, h, 38, glaze, 6)
      put('rounded', s * 27, h / 2, z, 18.6, h, 36.6, glaze, 7, 0, 0, 0, r())
      const storeys = Math.floor((h - 12) / 4.25)
      const pitch = (h - 12) / storeys
      for (let floor = 0; floor <= storeys; floor++) {
        const y = 12 + floor * pitch
        const cornice = floor === storeys || floor % 4 === 0
        put(
          'rounded',
          s * 27,
          y,
          z,
          cornice ? 21.08 : 20.43,
          cornice ? 0.47 : 0.18,
          cornice ? 38.91 : 38.31,
          cornice ? steel : iron,
          0
        )
        if (cornice)
          put('rounded', s * 27, y - 0.24, z, 20.99, 0.064, 38.82, setback ? [0.98, 0.54, 0.24] : [0.28, 0.64, 0.86], 2)
      }
      for (let line = -4; line <= 4; line++) {
        const spine = line % 3 === 0
        box(
          s * 16.94,
          (h + 12) / 2,
          z + line * 3,
          spine ? 0.37 : 0.165,
          h - 12,
          spine ? 0.23 : 0.076,
          spine ? silver : iron
        )
      }
      box(s * 17, 6, z, 1.5, 12, 38, iron)
      for (let n = 0; n < 5; n++) {
        const v = z + 7.45 * (n - 2)
        wall(s * 16.1, 3.1, v, 0.6, 5.4, 7, iron)
        // 门楣下方的陈列窗有独立玻璃与暖色照明。竖框留出灯箱的安装宽度。
        if (n % 2 === 0) {
          const side = (-s * pi) / 2
          const lit = (j + n + s) % 3 !== 0
          for (const span of [-1, 1]) {
            const at = v + span * 1.88
            box(s * 15.73, 2.56, at, 0.08, 3.84, 2.94, lit ? [0.29, 0.174, 0.084] : iron, lit ? 2 : 0)
            if (lit) {
              for (let k = -1; k <= 1; k++) {
                box(s * 15.55, 1.53, at + k * 0.78, 0.22, 0.74, 0.56, steel)
                box(s * 15.54, 1.95, at + k * 0.78, 0.21, 0.12, 0.59, silver)
              }
            }
            if (lit) light(s * 15.665, 4.23, at, 0.055, 0.098, 2.81, gold)
            for (const level of [1.12, 3.54]) box(s * 15.54, level, at, 0.29, 0.067, 2.96, steel)
            put('face', s * 15.365, 2.56, at, 2.94, 3.78, 1, iron, 4, side)
            box(s * 15.36, 2.56, at + span * 1.5, 0.088, 3.82, 0.083, steel)
          }
        }
        box(s * 15.6, 3.35, v, 0.66, 6.7, 0.41, silver, 4)
        light(s * 15.69, 4.9, v, 0.34, 0.143, 6.74, hue)
        if (n % 2) {
          sign(s * 15.09, 2.63, v, 2.4, 3.88, 16 + ((j * 3 + n) % 16), (-s * pi) / 2, 1.35)
          for (const k of [-1, 1]) box(s * 15.46, 2.33, v + k * 1.38, 0.58, 4.6, 0.27, iron)
        }
        for (let k = 0; k < 4; k++) box(s * 15.75, 1.1, v + k * 0.31, 0.5, 1.8, 0.082, steel)
        if (n % 2 === 0) {
          box(s * 15.8, 10.6, v, 2.5, 2, 3, steel)
          for (let k = 0; k < 9; k++) box(s * 14.48, 10 + k * 0.16, v, 0.18, 0.095, 2.7, iron)
        }
      }
      for (let k = 0; k < 5; k++)
        round(s * (15.6 + k * 0.32), 7.2 + k * 0.27, z, 0.31, 38, 0.31, steel, 4, 0, 0, pi / 2)
      for (let k = 0; k < 4; k++) round(s * 15.9, h * 0.55, z - 13 + k * 0.54, 0.43, h * 0.9, 0.43, steel, 4)
      box(s * 14.94, 5.67, z, 4, 0.28, 38, iron)
      light(s * 12.91, 5.62, z, 0.12, 0.136, 37, hue)
      for (let k = 0; k < 6; k++) box(s * 14.9, 5.96, z + k * 6 - 15, 4.1, 0.28, 0.12, steel)
      box(s * 14, 0.21, z, 6, 0.42, 39, steel)
      light(s * 10.95, 0.34, z, 0.083, 0.06, 34, hue)
      const num = Math.floor(r() * 12)
      sign(s * 15.6, h * 0.63, z, 19, Math.min(28, h * 0.58), num, (-s * pi) / 2)
      sign(s * 13.68, 13, z + 11, 4.8, 12, 4 + ((j + (s === 1 ? 4 : 0)) % 8), -s * 0.31)
      sign(s * 15.47, 3.2, z - 6, 7, 4, Math.floor(r() * 4), (-s * pi) / 2)
      for (let m = 0; m < 9; m++) {
        const v = z + m * 4 - 16
        round(s * 11.53, 0.92, v, 0.18, 1.22, 0.18, iron)
        round(s * 11.53, 1.3, v, 0.194, 0.17, 0.194, gold, 2)
      }
      round(s * 11.8, 4.73, z, 0.23, 9.4, 0.23, steel)
      beam([s * 11.8, 8, z], [s * 9.2, 9.8, z], 0.18, steel)
      box(s * 8.4, 9.8, z, 2.4, 0.19, 0.63, steel)
      light(s * 8.4, 9.67, z, 2.2, 0.093, 0.52, white)
      if (j % 2 === 0)
        for (let k = 0; k < 3; k++)
          for (let m = -5; m < 5; m++) {
            const y = (u) => 17 + k * 0.73 + 0.11 * u * u
            beam([m * 3, y(m), z - k], [m * 3 + 3, y(m + 1), z - k], 0.064, iron)
          }
    }
  }
  // 横跨干道的列车
  function bridge(z, y, ad) {
    box(0, y, z, 330, 1.5, 6, steel)
    for (const s of [-1, 1]) {
      box(0, y + 0.67, z + s * 2.9, 330, 1.24, 0.54, iron)
      light(0, y - 0.49, z + s * 3.15, 330, 0.19, 0.16, ice)
      box(s * 11.75, y * 0.5, z, 0.85, y, 2, steel)
      beam([s * 11.75, y - 5, z], [s * 6.75, y, z], 0.65, iron)
    }
    for (let n = -15; n <= 15; n++) box(n * 2, y - 0.8, z, 0.24, 0.35, 6.55, iron)
    if (ad) sign(0, y - 1.5, z + 3.4, 7, 3.45, ad)
    parent = new T.Group()
    scene.add(parent)
    for (let j = -7; j <= 7; j++) {
      const a = 14.45 * j
      put('coach', a, 2.64, 0, 1, 1, 1, silver, 4, pi / 2)
      for (let k = -3; k <= 3; k++) {
        box(a + 1.79 * k, 2.78, 1.87, 1.44, 1, 0.11, iron)
        light(a + 1.79 * k, 2.94, 1.954, 1.28, 0.69, 0.04, k % 2 ? gold : white)
        box(a + 1.79 * k, 2.97, 1.998, 0.083, 0.91, 0.035, iron)
      }
      light(a, 1.98, 1.894, 13.76, 0.16, 0.06, red)
      box(a, 1.4, 0, 12, 0.58, 2.3, iron)
    }
    const train = parent
    animation.push((t) => train.position.set((t - (z > 1400 ? 6.4 : z > 1200 ? 9 : z > 900 ? 12.4 : 16)) * 35, y, z))
    parent = scene
  }
  bridge(1444, 37, 0)
  bridge(1222, 13, 12)
  bridge(990, 15, 15)
  bridge(652, 113, 0)
  // 车站顶棚
  for (let j = 0; j < 17; j++) {
    const z = 1040 + j * 5.4
    for (const s of [-1, 1]) {
      beam([s * 12, 0, z], [s * 11, 8, z], 0.54, steel)
      beam([s * 11, 8, z], [s * 7, 11, z], 0.52, steel)
      beam([s * 10.95, 7.6, z], [s * 6.95, 10.6, z], 0.135, j % 3 ? gold : red, 2)
      box(s * 9.8, 10.9, z, 5.8, 0.67, 5.4, iron)
      light(s * 7.2, 10.48, z, 0.12, 0.16, 5.35, ice)
    }
    box(0, 11.12, z, 15, 0.54, 1.12, iron)
    light(0, 10.8, z, 12, 0.16, 0.55, j % 3 ? white : gold)
  }
  const carColors = [iron, silver, [0.84, 0.1, 0.027], [0.95, 0.52, 0.02], [0.016, 0.19, 0.22]]
  for (const s of [-1, 1])
    for (let lane = 0; lane < 2; lane++) {
      parent = new T.Group()
      scene.add(parent)
      const cars = []
      for (let i = 0; i < 36; i++) {
        const z = i * 36 + r() * 18,
          x = s * (lane ? 8.77 : 5.18)
        if (hybrid) cars.push({ x, z })
        const paint = pick(carColors)
        put('chassis', x, 0.66, z, 1, 1, 1, paint, 4)
        put('canopy', x, 1.14, z - 0.13 * s, 1, 1, 1, iron, 4)
        box(x, 1.48, z - 0.12 * s, 1.23, 0.056, 2.6, paint, 4)
        box(x, 0.37, z, 1.96, 0.14, 5.03, iron)
        box(x, 0.433, z - 2.53 * s, 1.876, 0.031, 0.068, silver, 4)
        box(x, 0.532, z - 2.582 * s, 0.49, 0.141, 0.022, iron)
        box(x, 0.706, z - 2.515 * s, 0.188, 0.062, 0.024, silver, 4)
        box(x, 0.54, z - 2.46 * s, 1.63, 0.29, 0.078, iron)
        for (let j = -3; j <= 3; j++) box(x + j * 0.14, 0.55, z - 2.53 * s, 0.056, 0.21, 0.076, steel)
        box(x, 0.96, z + 2.17 * s, 1.92, 0.076, 0.28, iron)
        for (let k = 0; k < 4; k++) box(x, 1.05 + k * 0.085, z + 1.22 * s, 1.64, 0.044, 0.096, steel)
        for (const u of [-1, 1]) {
          for (const v of [-1, 1]) {
            round(x + u * 0.96, 0.39, z + v * 1.56, 0.76, 0.27, 0.76, iron, 0, 0, pi / 2)
            round(x + u * 1.12, 0.39, z + v * 1.56, 0.46, 0.046, 0.46, silver, 4, 0, pi / 2)
            round(x + u * 1.15, 0.39, z + v * 1.56, 0.37, 0.031, 0.37, iron, 0, 0, pi / 2)
            for (let j = 0; j < 4; j++)
              box(x + u * 1.17, 0.39, z + v * 1.56, 0.018, 0.39, 0.037, steel, 4, 0, 0, (j * pi) / 4)
          }
          box(x + u * 0.88, 0.95, z - 0.94 * s, 0.51, 0.13, 0.3, paint, 4)
          light(x + u * 0.67, 0.78, z + 2.47 * s, 0.57, 0.109, 0.061, red)
          box(x + u * 0.678, 0.789, z - 2.47 * s, 0.603, 0.174, 0.078, iron)
          light(x + u * 0.69, 0.828, z - 2.52 * s, 0.535, 0.045, 0.022, white)
          light(x + u * 0.628, 0.754, z - 2.519 * s, 0.203, 0.073, 0.025, white)
          light(x + u * 0.917, 0.753, z - 2.52 * s, 0.064, 0.065, 0.024, gold)
          box(x + u * 0.91, 0.981, z, 0.034, 0.036, 2.72, silver, 4)
          box(x + u * 0.929, 0.79, z, 0.17, 0.34, 2.08, paint)
          box(x + u * 0.975, 0.44, z, 0.13, 0.12, 2.8, iron)
          box(x + u * 0.87, 1.17, z, 0.075, 0.59, 0.108, steel)
        }
        light(x, 0.84, z + 2.47 * s, 1.82, 0.058, 0.062, red)
        box(x, 0.59, z + 2.47 * s, 0.5, 0.156, 0.056, silver)
      }
      const row = parent
      if (hybrid) vehicleLight(T, row, cars, s)
      animation.push((t) => (row.position.z = 450 - s * (t - 10) * (lane ? 20 : 28)))
      parent = scene
    }
  // 高层交通航路
  for (let j = 0; j < 8; j++) {
    const row = new T.Group()
    parent = row
    scene.add(row)
    for (let m = 0; m < 46; m++) {
      const x = m * 93 + r() * 56 - 2140,
        y = 64 + j * 27,
        z = 1600 - j * 363
      put('chassis', x, y, z, 1.75, 2, 1.61, iron, 4, pi / 2)
      put('canopy', x, y + 0.82, z, 1.6, 1.6, 1.7, steel, 4, pi / 2)
      light(x, y - 0.62, z + 1.48, 7.15, 0.23, 0.3, j % 2 ? red : ice)
      light(x - 4, y, z, 0.14, 0.28, 2.72, white)
    }
    animation.push((t) => (row.position.x = (t - 10) * (j % 2 ? 61 : -54)))
    parent = scene
  }
  for (const [root, prototypes] of groups)
    for (const parts of prototypes.values()) {
      const group = parts.build()
      if (root === scene)
        group.traverse((m) => {
          if (m.isMesh) m.userData.fixed = true
        })
      root.add(group)
    }
  groups.clear()
  return (t) => animation.forEach((update) => update(t))
}
