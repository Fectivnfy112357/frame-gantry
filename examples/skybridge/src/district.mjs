const tau = 2 * Math.PI

// 玻璃楼层沿圆角平面环绕。不同高度与进深的窗间板、檐口和窗格共用一套楼层标高。
function tower(ctx, kit, m, x, z, w, d, floors, radius, frame, facade, random) {
  const { box, piece } = kit
  const T = ctx.three
  const a = w / 2,
    b = d / 2,
    r = radius
  const shape = new T.Shape()
  shape.moveTo(-a + r, -b)
  shape.lineTo(a - r, -b)
  shape.quadraticCurveTo(a, -b, a, -b + r)
  shape.lineTo(a, b - r)
  shape.quadraticCurveTo(a, b, a - r, b)
  shape.lineTo(-a + r, b)
  shape.quadraticCurveTo(-a, b, -a, b - r)
  shape.lineTo(-a, -b + r)
  shape.quadraticCurveTo(-a, -b, -a + r, -b)
  const layer = new T.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, curveSegments: 6 }).rotateX(-Math.PI / 2)
  const pitch = 3.25
  const height = floors * pitch
  piece(layer, facade, [x, 0, z], [1, height, 1])
  for (let i = 0; i <= floors; i++) {
    const h = pitch * i
    piece(layer, frame, [x, h, z], [1.012, i % 5 === 0 ? 0.39 : 0.15, 1.016])
    if (i % 5 === 0) piece(layer, m.interior, [x, h + 0.37, z], [1.009, 0.045, 1.014])
    if (i < floors) piece(layer, m.joint, [x, h + 0.42, z], [1.002, 0.47, 1.003])
  }
  for (const side of [false, true]) {
    const half = side ? b : a
    const near = side ? (x > 0 ? -1 : 1) : 1
    const cols = Math.max(2, Math.round(((half - r) * 2) / 1.27))
    const span = ((half - r) * 2) / cols
    const place = (u, y, ext, width, h, depth, material) =>
      side
        ? box([x + near * (a + ext), y, z + u], [depth, h, width], material)
        : box([x + u, y, z + b + ext], [width, h, depth], material)
    for (let i = 0; i < floors; i++) {
      const h = i * pitch
      place(0, h + 1.42, 0.052, 2 * (half - r), 0.068, 0.072, m.joint)
      place(0, h + 2.95, 0.05, 2 * (half - r), 0.051, 0.073, m.joint)
      if (r < 1) {
        place(0, h + 0.15, 0.62, 2 * (half - r), 0.21, 1.45, m.stone)
        place(0, h + 1.21, 1.22, 2 * (half - r), 0.07, 0.07, m.steel)
        place(0, h + 0.62, 1.22, 2 * (half - r), 0.65, 0.04, m.office)
      }
    }
    for (let j = 0; j <= cols; j++) {
      const u = r - half + j * span
      const fin = j % 5 === 0
      place(u, height / 2, 0.04, fin ? 0.18 : 0.063, height, fin ? 0.53 : 0.15, fin ? frame : m.joint)
      if (r < 1 && j % 3 === 0) place(u, height / 2, 1.22, 0.25, height, 0.26, m.stone)
      if (j === cols) break
      for (let i = 0; i < floors; i++) {
        const value = random()
        if (value < 0.55) continue
        const light = value > 0.84
        const glass = light ? (value > 0.97 ? m.interior : m.foyer) : m.officeBlue
        place(u + span / 2, i * pitch + 1.94, 0.024, span - 0.1, 2.35, 0.033, glass)
        if (light) {
          place(u + span / 2, i * pitch + 2.71, 0.056, span - 0.17, 0.09, 0.031, m.interior)
          place(u + span / 3, i * pitch + 1.66, 0.056, 0.081, 1.71, 0.036, m.joint)
          place(u + span * 0.59, i * pitch + 1.57, 0.058, span * 0.48, 0.3 * value, 0.042, m.officeBlue)
        }
      }
    }
    for (const end of [-1, 1])
      for (let i = 1; i <= 5; i++) {
        if (side) continue
        const t = i / 6
        box([x + end * (a - r + r * (2 * t - t * t)), height / 2, z + b - r * t * t], [0.07, height, 0.07], m.joint)
      }
  }
  box([x, height + 0.52, z], [w * 0.62, 1.02, d * 0.58], m.joint)
}

function foliage(ctx, kit, m, random) {
  const { piece, rod } = kit
  // 同一簇的新叶由多个独立小曲面组成，中心密实、轮廓不规则。
  const cluster = ctx.scene3d.geom.parametric({
    segments: [5, 3],
    wrapU: true,
    patches: 13,
    position(u, v, patch) {
      const angle = tau * u,
        n = patch * 2.4,
        radius = 0.235 + 0.07 * Math.sin(n)
      const ring = radius * (v === 0 || v === 1 ? 0 : Math.sin(Math.PI * v)) * (1 + 0.31 * Math.cos(angle * 3 + n))
      return [
        0.28 * Math.cos(n) + ring * Math.cos(angle),
        0.25 * Math.sin(n * 3) + radius * (1 - 2 * v),
        0.29 * Math.sin(n) + ring * Math.sin(angle)
      ]
    }
  }).geometry
  const spray = Array.from({ length: 340 }, () => [random() * tau, random() - 0.5, random() * 0.38])
  const leaf = ctx.scene3d.geom.parametric({
    segments: [1, 1],
    patches: spray.length,
    position(u, v, p) {
      const [n, y, variation] = spray[p],
        r = Math.sqrt(0.25 - y * y) * (0.81 + variation)
      return [
        (r + 0.08 * u) * Math.cos(n) + 0.058 * v * Math.sin(n),
        y + 0.056 * v - 0.036 * u,
        (r + 0.08 * u) * Math.sin(n) - 0.058 * v * Math.cos(n)
      ]
    }
  }).geometry
  return (x, y, z, h, colors, detail = false) => {
    const crown = h * 0.29
    rod([x, y, z], [x - 0.12, y + 0.78 * h, z], h * 0.032, m.bark)
    for (let i = 0; i < 6; i++) {
      const a = i * 2.4 + z * 0.59 + random() * 0.65
      const p = [x + Math.cos(a) * h * 0.159, y + h * (0.56 + 0.052 * i + 0.084 * random()), z + Math.sin(a) * h * 0.19]
      rod([x, y + h * 0.38, z], p, h * 0.016, m.bark)
      const s = crown * (1 + random() * 0.3)
      piece(cluster, colors[i % colors.length], p, [s, s, s]).rotation.y = a
      if (detail) {
        for (let j = 0; j < 4; j++) {
          const t = a + j * 1.67
          rod(
            [p[0], p[1] - 0.5 * s, p[2]],
            [p[0] + s * 0.45 * Math.cos(t), p[1] + s * 0.31, p[2] + s * 0.45 * Math.sin(t)],
            h * 0.005,
            m.bark
          )
        }
        piece(leaf, colors[(i + 1) % colors.length], p, [s * 1.16, s * 1.07, s * 1.11]).rotation.y = a
        piece(leaf, colors[(i + 2) % colors.length], p, [s * 1.04, s, s * 1.13]).rotation.y = -a
      }
    }
  }
}

export function district(ctx, kit, m, random) {
  const { box, rod, rail } = kit
  box([0, -0.12, -78], [380, 0.2, 244], m.stone)
  box([0, -0.041, -80], [24, 0.082, 244], m.road)
  for (const s of [-1, 1]) {
    box([s * 24, 0.08, -66], [24, 0.2, 204], m.stone)
    box([s * 11.97, 0.07, -68], [0.17, 0.17, 204], m.stone)
    rail(
      [
        [s * 12.12, 0.18, 32],
        [s * 12.12, 0.18, -62]
      ],
      0.75,
      1.04,
      0.044,
      m.steel
    )
    box([s * 12.12, 0.4, -15], [0.04, 0.04, 94], m.steel)
    box([s * 0.95, 0.004, -61], [0.11, 0.008, 179], m.yellow)
    box([s * 11.63, 0.004, -61], [0.12, 0.008, 179], m.paint)
    for (const x of [4.5, 8.08]) for (let i = -21; i <= 4; i++) box([s * x, 0.004, i * 7], [0.125, 0.008, 3.3], m.paint)
    for (let i = -9; i <= 2; i++) {
      const z = i * 13 + 5
      if (Math.abs(z) < 6 || z > 12) continue
      rod([s * 12.38, 0.17, z], [s * 12.38, 7.1, z], 0.134, m.steel)
      rod([s * 12.38, 7.05, z], [s * 10.47, 7.48, z], 0.089, m.steel)
      box([s * 10.41, 7.47, z], [1.14, 0.12, 0.31], m.joint)
      box([s * 10.41, 7.4, z], [1.04, 0.046, 0.26], m.lamp)
    }
  }
  // 绿篱按修剪后的横截面连续放样，顶部和两侧点缀不同朝向的叶片。
  const clipped = (t) => Math.sign(t) * Math.abs(t) ** 0.32
  const line = ctx.scene3d.geom.parametric({
    segments: [16, 78],
    wrapU: true,
    position(u, v) {
      const a = tau * u
      return [
        clipped(Math.cos(a)) * (0.59 + 0.034 * Math.cos(v * 145 + a * 3)),
        0.36 * clipped(Math.sin(a)) + 0.036 * Math.sin(v * 93 + a * 5),
        v * 8.2 - 4.1
      ]
    }
  }).geometry
  const tips = Array.from({ length: 1800 }, () => [random() * Math.PI, 8.15 * (random() - 0.5), random() * 0.095])
  const hedge = ctx.scene3d.geom.parametric({
    segments: [1, 1],
    patches: tips.length,
    position(u, v, p) {
      const [a, z, r] = tips[p]
      return [(0.6 + r * u) * clipped(Math.cos(a)), (0.36 + (r + 0.021) * u) * clipped(Math.sin(a)), z + 0.062 * v]
    }
  }).geometry
  for (let i = -10; i < 3; i++) {
    const z = 10 * i
    box([0, 0.26, z], [1.39, 0.52, 8.42], m.stone)
    kit.piece(line, m.pine, [0, 0.68, z])
    if (i >= -2) {
      kit.piece(hedge, m.leaf, [0, 0.68, z])
      kit.piece(hedge, m.pine, [0, 0.716, z]).rotation.y = Math.PI
    }
  }
  const tree = foliage(ctx, kit, m, random)
  for (const s of [-1, 1]) {
    for (let i = 0; i < 13; i++) {
      const z = -8 - 6 * i
      tree(
        s * (14 + random() * 3),
        0.15,
        z,
        5 + random() * 3,
        i % 4 === 1 ? [m.gold, m.olive] : [m.leaf, m.pine, m.olive],
        i < 3
      )
    }
    for (const z of [8, 1, -6, -13]) tree(s * 21, 0.17, z, 6 + random() * 2, [m.leaf, m.pine], true)
  }
  for (const x of [-5.1, 4.7]) {
    box([x, 6.24, -1.59], [1.9, 0.47, 1.13], m.bronze)
    tree(x, 6.45, -1.59, 2.35, [m.rose, m.cherry], true)
  }
  const site = (x, z, w, d, n, r, frame, facade) => tower(ctx, kit, m, x, z, w, d, n, r, frame, facade, random)
  site(-34, -9, 18, 24, 13, 0.4, m.stone, m.officeBlue)
  site(-29, -34, 19, 21, 17, 1, m.steel, m.office)
  site(-19, -56, 18, 20, 15, 3, m.bronze, m.officeBlue)
  site(-27, -82, 31, 25, 18, 2, m.stone, m.office)
  site(-13.4, -104, 21, 16, 13, 3.4, m.joint, m.officeBlue)
  site(36, -21, 17, 23, 17, 0.7, m.stone, m.officeBlue)
  site(31, -53, 20, 21, 14, 3.5, m.joint, m.office)
  site(25, -83, 17, 19, 12, 0.5, m.bronze, m.officeBlue)
  for (let i = 0; i < 25; i++) {
    const x = (i - 12) * 11.8,
      z = -135 - random() * 61,
      h = 6 + random() * 11
    box([x, h / 2, z], [10, h, 10], i % 3 ? m.stone : m.officeBlue)
    for (let y = 3; y < h; y += 3.3) box([x, y, z], [10.33, 0.39, 10.33], m.joint)
  }
}
