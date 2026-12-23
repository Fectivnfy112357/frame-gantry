// 行走面高六米。悬索从每根拱肋独立落至桥缘，桥下净高约五米半。
export function bridge(ctx, kit, m) {
  const { box, rod, beam, arc, stairs, rail, piece } = kit
  const stairCenter = 16.65,
    railOffset = 1.14,
    pier = 14.9
  // 梯梁内缘在 |x|=15.35。拱脚落在桥墩外挑的横梁上，连同承座最外缘止于 15.19。
  const springX = 14.64,
    springY = 5.96,
    springZ = 3.67
  box([0, 5.8, 0], [42, 0.4, 6], m.stone)
  for (const side of [-1, 1]) {
    const z = 3.12 * side
    const crownY = side > 0 ? 15.35 : 14.19
    const crownZ = side > 0 ? 4.02 : 5.12
    const point = (t) => [
      t * springX,
      crownY - (crownY - springY) * t * t,
      side * (crownZ - (crownZ - springZ) * t * t)
    ]
    for (const end of [-1, 1]) {
      const x = end * springX
      box([x, 5.44, side * 2.8], [1.1, 0.36, 2.74], m.ivory)
      rod([end * pier, 3.62, side * 1.9], [x, 5.42, side * springZ], 0.38, m.ivory)
      box([x, 5.69, side * springZ], [0.98, 0.14, 0.95], m.steel)
      box([x, springY, side * springZ], [0.8, 0.4, 0.8], m.ivory)
    }
    arc(
      Array.from({ length: 81 }, (_, i) => point(i / 40 - 1)),
      0.67,
      m.ivory
    )
    for (let i = -7; i <= 7; i++) {
      const a = point(i / 8),
        b = [a[0] + 0.75, 5.8, z]
      rod(a, b, 0.065, m.joint)
      rod(b, [b[0], 6.16, b[2]], 0.12, m.steel)
    }
    for (let j = -18; j <= 18; j++) {
      const [x, y, offset] = point(j / 19)
      const radius = side > 0 ? 0.091 : 0.118
      kit.oval([x + 0.04, y + 0.04, offset + 0.317], [radius, radius, 0.083], m.lamp)
    }
    box([0, 5.68, z], [42, 0.49, 0.27], m.ivory)
    box([0, 5.72, z + 0.15 * side], [29, 0.23, 0.065], m.sign)
    for (let i = -13; i <= 13; i++) box([i, 5.68, z + 0.2 * side], [0.76, 0.05, 0.03], m.cool)
    // 每处梯口只在扶手端点与桥面接续，玻璃板不横穿出口。
    const edge = z * 0.9
    const inside = stairCenter - railOffset,
      outside = stairCenter + railOffset
    for (const [left, right] of [
      [-21, -outside],
      [-inside, inside],
      [outside, 21]
    ]) {
      rail(
        [
          [left, 6, edge],
          [right, 6, edge]
        ],
        1.1,
        1.3,
        0.047,
        m.joint
      )
      box([(left + right) / 2, 6.52, edge], [right - left, 0.94, 0.039], m.glass)
    }
    for (const x of [-outside, -inside, inside, outside])
      beam([x, 7.1, edge], [x, 7.05, side * 3], [0.046, 0.046], m.steel)
  }
  // 波浪膜顶和卷边采用同一条母线，避免独立放样导致漏光缝。
  const roof = (u, v) => [
    26 * u - 13,
    8.92 +
      0.31 * Math.cos(6 * Math.PI * u) +
      0.39 * Math.sin(Math.PI * v) +
      0.16 * Math.sin(4 * Math.PI * u + 0.68 * v),
    -2.6 + 2.7 * v
  ]
  piece(ctx.scene3d.geom.parametric({ segments: [60, 8], position: roof, flip: true }).geometry, m.paper)
  for (const v of [0, 1])
    arc(
      Array.from({ length: 61 }, (_, i) => roof(i / 60, v)),
      0.093,
      m.ivory
    )
  arc(
    Array.from({ length: 61 }, (_, i) => {
      const [x, y, z] = roof(i / 60, 1)
      return [x, y - 0.04, z + 0.027]
    }),
    0.048,
    m.lamp
  )
  for (let i = 0; i <= 6; i++) {
    const top = roof(i / 6, 0)
    rod([top[0], 6, -2.55], top, 0.084, m.steel)
    arc(
      Array.from({ length: 9 }, (_, j) => roof(i / 6, j / 8)),
      0.07,
      m.steel
    )
  }
  for (const s of [-1, 1]) {
    for (const z of [-1.9, 1.9]) {
      rod([s * pier, 0, z], [s * pier, 5.74, z], 0.64, m.ivory)
      rod([s * pier, 3.6, z], [s * 13.6, 5.64, z], 0.34, m.ivory)
    }
    const x = stairCenter * s
    for (const d of [-1, 1]) {
      const a = [x, 0.18, d * 15],
        b = [x, 3.1, d * 9.4],
        c = [x, 3.1, d * 8],
        e = [x, 6, d * 3]
      stairs(a, b, 2.34, 17, m.stone)
      stairs(c, e, 2.34, 17, m.stone)
      box([x, 2.99, d * 8.7], [2.42, 0.22, 1.4], m.stone)
      rod([x, 0.12, d * 8.7], [x, 3, d * 8.7], 0.28, m.steel)
      for (const edge of [-1, 1]) {
        const path = [a, b, c, e].map(([, y, z]) => [x + edge * railOffset, y, z])
        rail(path, 1.05, 0.8, 0.046, m.steel)
        for (let i = 0; i < 3; i++) beam(path[i], path[i + 1], [0.32, 0.135], m.ivory)
      }
    }
    const lift = 19.55 * s
    box([lift, 4, 0], [2.8, 8, 3.52], m.glass)
    for (const dx of [-1.41, 1.41]) for (const z of [-1.78, 1.78]) box([lift + dx, 4, z], [0.112, 8.05, 0.12], m.joint)
    for (const y of [0.2, 2, 4, 6, 8]) box([lift, y, 0], [2.98, 0.1, 3.73], m.steel)
    for (const dx of [-0.62, 0.62]) box([lift + dx, 6.98, 1.69], [1.2, 1.9, 0.09], m.office)
    box([lift, 7.85, 1.81], [2, 0.075, 0.05], m.lamp)
    box([lift, 8.26, 0], [4.25, 0.17, 5.46], m.ivory)
  }
  wayfinding(kit, m)
}

// 以十个设计单位作字高。中文和英文按各自的字宽与字距排版，字面由独立笔画形成。
function wayfinding({ box, beam }, m) {
  box([0, 5.73, 3.5], [5.88, 1.26, 0.42], m.ivory)
  box([0, 5.73, 3.74], [5.58, 1.09, 0.08], m.sign)
  for (const sign of [-1, 1]) {
    const x = sign * 2.24
    box([x, 5.73, 3.795], [0.61, 0.065, 0.028], m.legend)
    for (const up of [-1, 1])
      beam([x + sign * 0.3, 5.73, 3.795], [x + sign * 0.086, 5.73 + up * 0.183, 3.795], [0.068, 0.028], m.legend)
  }
  const strokes = {
    云: [
      [1, 1, 9, 1],
      [0, 4.2, 10, 4.2],
      [4.6, 4.2, 0.85, 9.1, 8.55, 8.35],
      [6.9, 6, 9.7, 10]
    ],
    桥: [
      [0, 3, 3.55, 3],
      [1.9, 0, 1.9, 10],
      [1.9, 3, 0.1, 7.1],
      [1.9, 3.9, 3.6, 6.1],
      [9.4, 0.2, 4.3, 1],
      [3.8, 3, 10, 3],
      [6.5, 0.6, 6.1, 3, 5.4, 4.5, 3.8, 6],
      [7.25, 3, 8.1, 4.7, 10.3, 6.1],
      [5.4, 5.75, 5.3, 8.13, 4.2, 10],
      [8.3, 5.74, 8.3, 10]
    ],
    S: [[7, 0.5, 1.6, 0.5, 0.3, 2, 0.3, 3.5, 1.7, 5, 5.5, 5, 6.7, 6.3, 6.7, 8.3, 5.5, 9.6, 0, 9.6]],
    K: [
      [0, 0, 0, 10],
      [0.1, 5.9, 7, 0],
      [2.4, 4, 7, 10]
    ],
    Y: [
      [0, 0, 3.5, 5, 7, 0],
      [3.5, 5, 3.5, 10]
    ],
    B: [
      [0, 10, 0, 0, 5, 0, 6.5, 1.3, 6.5, 3.3, 5, 5, 0, 5],
      [5, 5, 7, 6.7, 7, 8.4, 5.2, 10, 0, 10]
    ],
    R: [
      [0, 10, 0, 0, 5, 0, 7, 1.4, 7, 4.1, 5, 5.5, 0, 5.5],
      [3.5, 5.5, 7, 10]
    ],
    I: [
      [1, 0, 6, 0],
      [3.5, 0, 3.5, 10],
      [1, 10, 6, 10]
    ],
    D: [[0, 10, 0, 0, 4, 0, 7, 2.7, 7, 7.3, 4, 10, 0, 10]],
    G: [[7, 1, 5.6, 0, 2.5, 0, 0, 2.5, 0, 7.5, 2.5, 10, 7, 10, 7, 5.8, 3.6, 5.8]],
    E: [
      [7, 0, 0, 0, 0, 10, 7, 10],
      [0, 5, 5.8, 5]
    ]
  }
  function line(text, top, unit, advance, offset, weight) {
    for (let i = 0; i < text.length; i++) {
      const x = (i - (text.length - 1) / 2) * advance
      for (const path of strokes[text[i]]) {
        const at = (j) => [x + (path[j] - offset) * unit, top - path[j + 1] * unit, 3.795]
        for (let j = 2; j < path.length; j += 2) beam(at(j - 2), at(j), [weight, 0.025], m.legend)
      }
    }
  }
  line('云桥', 6.145, 0.052, 0.79, 5, 0.055)
  line('SKYBRIDGE', 5.477, 0.0215, 0.247, 3.5, 0.037)
}

// 桥面和站前广场用同一套人体比例，按姿势改变肩胯朝向、手臂和步幅。
export function pedestrians(kit, m) {
  const { oval, rod, box } = kit
  function person(x, y, z, angle, height, color, stride, bag) {
    const scale = height / 1.75
    const local = (u, h, v) => [
      x + scale * (u * Math.cos(angle) + v * Math.sin(angle)),
      y + scale * h,
      z + scale * (v * Math.cos(angle) - u * Math.sin(angle))
    ]
    const shape = (p, size, mat) => {
      oval(
        p,
        size.map((n) => n * scale),
        mat
      ).rotation.y = angle
    }
    const limb = (a, b, d, mat) => rod(a, b, d * scale, mat)
    shape(local(0, 1.16, 0), [0.454, 0.69, 0.294], color)
    limb(local(0, 1.18, 0), local(0, 0.91, 0), 0.324, color)
    limb(local(0, 1.42, 0), local(0, 1.56, 0.03), 0.121, m.skin)
    shape(local(0, 1.612, 0.023), [0.208, 0.252, 0.228], m.skin)
    shape(local(0, 1.676, -0.012), [0.225, 0.172, 0.239], m.rubber)
    if (bag) {
      shape(local(0.014, 1.17, -0.186), [0.341, 0.458, 0.191], m.jeans)
      box(local(0.013, 1.13, -0.273), [0.23, 0.128, 0.048], m.rubber).rotation.y = angle
    }
    for (const s of [-1, 1]) {
      const elbow = local(s * 0.239, 1.115, -stride * s * 0.58)
      const wrist = local(s * 0.222, 0.902, 0.063 - stride * s)
      limb(local(s * 0.158, 1.371, 0), elbow, 0.119, color)
      limb(elbow, wrist, 0.087, color)
      shape(wrist, [0.085, 0.134, 0.074], m.skin)
      const knee = local(s * 0.098, 0.502, stride * s * 0.59 + 0.048)
      limb(local(s * 0.076, 0.928, 0), knee, 0.157, m.jeans)
      limb(knee, local(s * 0.105, 0.089, stride * s), 0.126, m.jeans)
      shape(local(s * 0.105, 0.065, stride * s + 0.066), [0.133, 0.12, 0.27], m.rubber)
    }
  }
  const crowd = [
    [-11.9, 0.2, 1.42, 1.77, m.saffron, 0.207, true],
    [-9.8, 1.8, -0.6, 1.67, m.mint, 0.032, false],
    [-8.96, 1.66, 0.65, 1.78, m.paint, 0.043, true],
    [-6.3, 1, 1.37, 1.64, m.coat, 0.213, false],
    [-2.22, 0.42, -1.63, 1.84, m.jeans, 0.21, true],
    [-1.15, 1.79, -1.2, 1.66, m.ivory, 0.122, false],
    [1.71, 2.24, 0.23, 1.72, m.saffron, 0.04, false],
    [2.43, 2.22, -0.75, 1.58, m.mint, 0.057, true],
    [5.41, 1.76, 1.82, 1.78, m.coat, 0.177, true],
    [6.42, 0.31, 1.58, 1.68, m.jeans, 0.176, false],
    [8.91, 2.04, -0.3, 1.83, m.paint, 0.126, false],
    [11.1, 1.13, 1.69, 1.68, m.mint, 0.232, true],
    [14.57, 2.06, -0.93, 1.72, m.steel, 0.09, false]
  ]
  for (const [x, z, ...pose] of crowd) person(x, 6, z, ...pose)
  // 红衣行人在上段第 11 级并脚停留，按鞋底高度和鞋心前移量反算身体原点。
  const scale = 1.68 / 1.75
  const treadTop = 3.1 + ((6 - 3.1) * 11) / 17
  const treadCenter = 8 - ((8 - 3) * 10.5) / 17
  person(-16.65, treadTop - (0.065 - 0.06) * scale, treadCenter + 0.066 * scale, Math.PI, 1.68, m.coat, 0, true)
  person(16.63, 3.1, 8.6, 0, 1.8, m.paint, 0.134, false)
  person(-13.8, 0.18, 4, 0.61, 1.68, m.mint, 0.157, true)
  person(-14.3, 0.18, -1.6, -0.17, 1.82, m.jeans, 0.197, false)
}
