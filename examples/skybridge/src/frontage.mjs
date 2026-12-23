// 幕墙使用每层独立玻璃，立面曲线转角保留分片。坐标从前排玻璃中心量起。
export function frontage(ctx, kit, m, random) {
  const pane = new ctx.three.PlaneGeometry()
  const { piece, box } = kit
  const turn = (x, z, angle, u, v) => [
    x + Math.cos(angle) * u + Math.sin(angle) * v,
    z - Math.sin(angle) * u + Math.cos(angle) * v
  ]
  function wall(x, z, angle, width, columns, floors, style) {
    const pitch = 3.5
    const span = width / columns
    const { tall, curve, open, room } = style
    function mount(u, y, v, w, h, d, material) {
      const [px, pz] = turn(x, z, angle, u, v)
      const mesh = d === 0 ? piece(pane, material, [px, y, pz], [w, h, 1]) : box([px, y, pz], [w, h, d], material)
      mesh.rotation.y = angle
      return mesh
    }
    // 层高以下的非透视区由暗色裙板封闭，室内后墙低于楼芯前沿。
    mount(0, (floors * pitch) / 2, -room, width, floors * pitch, 0.066, m.lining)
    for (let j = 0; j <= columns; j++) {
      const fin = tall && j % 4 === 0
      mount(
        j * span - width / 2,
        (floors * pitch) / 2,
        0.033,
        fin ? 0.21 : 0.058,
        floors * pitch,
        fin ? 0.48 : 0.097,
        fin ? m.plaster : m.joint
      )
    }
    for (let i = 0; i < floors; i++) {
      const h = i * pitch
      const bright = tall ? i % 5 === 0 : i % 3 === 0
      mount(0, h + 0.073, 0.05, width, 0.146, 0.16, bright ? m.bronze : m.joint)
      mount(0, h + 1.13, 0.033, width, 0.042, 0.075, m.joint)
      if (bright) mount(0, h + 0.165, 0.12, width, 0.042, 0.058, m.interior)
      if (tall || open) {
        mount(0, h + 0.53, 0.072, width, 0.083, 0.19, m.bronze)
        mount(0, h + 2.93, 0.072, width, 0.069, 0.152, m.steel)
      }
      if (open) {
        mount(0, h + 0.07, 0.82, width, 0.21, 1.68, m.stone)
        mount(0, h + 1.2, 1.54, width, 0.068, 0.08, m.steel)
        mount(0, h + 0.66, 1.56, width, 0.82, 0.04, m.officeBlue)
      }
      mount(0, h + 0.3, -0.096, width, 0.55, 0.045, m.officeBlue)
      if (!curve) {
        mount(0, h + 0.2, -room * 0.51, width, 0.18, room * 0.94, m.ash)
        mount(0, h + 3.31, -room * 0.51, width, 0.17, room * 0.94, m.ash)
      }
      const occupied = random() > 0.51
      for (let j = 0; j < columns; j++) {
        const u = (j + 0.5) * span - width * 0.5
        const lit = !curve && i < 10 && random() > (occupied ? 0.72 : 0.96)
        const glass = lit ? m.window : random() > (tall ? 0.55 : 0.81) || open ? m.shade : m.curtain
        const panel = mount(u, h + pitch / 2, 0, span, pitch, 0, glass)
        // 同一排玻璃安装角存在细小偏差，画外楼宇的反射在分格处轻微错开。
        panel.rotation.x = (random() - 0.5) * 0.011
        if (curve) continue
        if (lit || j % 3 === 0) mount(u - span * 0.48, h + 1.74, -0.51 * room, 0.067, 3.06, 0.94 * room, m.ash)
        // 小部分拉下的百叶和未熄的工作灯保留暗房间内的深度变化。
        if (!lit) {
          if ((i * 7 + j * 3) % 6 === 1) mount(u, h + 2.92, -0.29, span - 0.12, 0.74, 0.05, m.ash)
          if ((i * 5 + j) % 7 === 3) mount(u, h + 3, -room * 0.71, span * 0.85, 0.087, 0.24, m.interior)
          continue
        }
        mount(u, h + 1.74, -room + 0.082, span, 2.94, 0.051, random() > 0.36 ? m.foyer : m.shelf)
        mount(u, h + 2.9, -0.67 * room, span * 0.75, 0.1, 0.21 * room, m.ceiling)
        mount(u + 0.18, h + 1.16, -0.58 * room, span * 0.64, 0.08, 0.22 * room, m.wood)
        mount(u + 0.09, h + 1.43, -0.58 * room, span * 0.29, 0.38, 0.061, m.joint)
        if (j % 3 === 0) mount(u - span * 0.31, h + 2, -0.33 * room, 0.28, 2.67, 0.051, m.bronze)
      }
    }
  }
  function tower(x, z, w, angle, r, floors, tall = false, open = false) {
    const front = w - 2 * r
    const depth = 15
    // 房间深度不超过圆角半径，留出两面相邻幕墙的转角和楼芯间隙。
    const room = Math.min(2.2, r - 0.14)
    wall(x, z, angle, front, Math.ceil(front / 1.44), floors, { tall, open, room })
    for (const side of [-1, 1]) {
      const cuts = 5
      for (let j = 0; j < cuts; j++) {
        const theta = ((j + 0.5) * Math.PI) / (2 * cuts)
        const half = r * Math.cos(Math.PI / (4 * cuts))
        const [px, pz] = turn(x, z, angle, side * (front / 2 + half * Math.sin(theta)), half * Math.cos(theta) - r)
        wall(px, pz, angle + side * theta, 2 * r * Math.sin(Math.PI / (4 * cuts)), 1, floors, {
          curve: true,
          room: 0.25
        })
      }
      const [px, pz] = turn(x, z, angle, (side * w) / 2, -depth / 2 - r)
      wall(px, pz, angle + (side * Math.PI) / 2, depth, 10, floors, { open, room })
    }
    const [cx, cz] = turn(x, z, angle, 0, -depth / 2 - r)
    box([cx, floors * 1.75, cz], [w - 5, 3.5 * floors, depth - 3], m.officeBlue).rotation.y = angle
  }
  tower(-19.8, -45, 17.4, 0.335, 3.12, 11)
  tower(-23.3, -11.4, 12.7, 0.15, 1.87, 10, true)
  tower(-41, -5, 16, 0.22, 1, 10, false, true)
  tower(30, -33, 16, -0.13, 1.5, 11)
  // 摄影机右后方和左侧的实体建筑作为反射来源。
  function offices(x, z, w, h) {
    box([x, h / 2, z], [w, h, 11], m.officeBlue)
    box([x, h + 0.72, z], [w * 0.53, 1.44, 7], m.steel)
    for (const s of [-1, 1]) {
      for (let j = 1; j < h / 3; j++) {
        box([x, j * 3, z + s * 5.53], [w, 0.26, 0.22], m.stone)
        for (let i = 1; i < w / 2; i++)
          if (random() > 0.76) box([x - w / 2 + i * 2, j * 3 - 1.35, z + s * 5.58], [1.47, 1.45, 0.061], m.foyer)
      }
      for (let i = 1; i < w / 2; i++) box([x - w / 2 + i * 2, h / 2, z + s * 5.58], [0.13, h, 0.23], m.joint)
    }
  }
  offices(9, 65, 17, 18)
  offices(29, 41, 16, 31)
  offices(26, 21, 11, 14)
  offices(-31, 22, 15, 18)
  skyline(kit, m, random)
}

// 远街在地平线上保留不同的进深、檐口与机房尺度。按实体窗带和独立竖梃分格。
function skyline({ box, rod }, m, random) {
  function block(x, z, w, levels, style) {
    const pitch = 2.98
    const h = levels * pitch,
      d = 9 + style
    const face = z + d / 2
    const masonry = [m.plaster, m.stone, m.bronze][style]
    box([x, h / 2, z], [w, h, d], m.officeBlue)
    box([x, h + 0.14, z], [w + 0.56, 0.28, d + 0.55], masonry)
    box([x + w * 0.11, h + 0.8, z], [w * 0.62, 1.38, d * 0.72], m.joint)
    if (style === 2) rod([x, h + 0.41, z], [x, h + 3.47, z], 0.13, m.steel)
    for (const edge of [-1, 1]) {
      box([x + edge * (w / 2 - 0.26), h / 2, face + 0.18], [0.51, h, 0.62], masonry)
      for (let j = 0; j < 4; j++)
        box([x + edge * (w / 2 + 0.04), h / 2, z + (d * (j - 1.5)) / 4], [0.27, h, 0.22], masonry)
    }
    const cols = Math.floor(w / 1.55)
    for (let j = 1; j < cols; j++) {
      const fin = j % 3 === 0 && style !== 1
      box(
        [x + w * (j / cols - 0.5), h / 2, face + 0.14],
        [fin ? 0.33 : 0.11, h, fin ? 0.68 : 0.25],
        fin ? masonry : m.steel
      )
    }
    for (let k = 0; k < levels; k++) {
      box([x, k * pitch + 0.21, z], [w + 0.31, style === 1 ? 0.48 : 0.29, d + 0.46], masonry)
      box([x, k * pitch + 1, face + 0.135], [w, 0.11, 0.29], m.joint)
      for (let j = 0; j < cols; j++) {
        const v = random()
        if (v < 0.52) continue
        const width = w / cols
        const u = x + w * ((j + 0.5) / cols - 0.5)
        box([u, k * pitch + 1.95, face + 0.063], [width - 0.16, 1.62, 0.11], v > 0.92 ? m.foyer : m.office)
        if (v > 0.97) box([u, k * pitch + 2.57, face + 0.14], [width - 0.27, 0.125, 0.07], m.interior)
      }
    }
  }
  block(-30, -79, 14, 15, 0)
  block(-20, -97, 13, 12, 1)
  block(32, -83, 14, 7, 2)
  block(20, -121, 11, 6, 0)
  block(-20, -134, 10, 7, 2)
  for (let j = 0; j < 13; j++)
    block(-48 + 10 * j, -168 + random() * 11, 7 + random() * 2.6, j === 6 ? 8 : 3 + Math.floor(random() * 4), j % 3)
  for (let j = 0; j < 13; j++)
    block(-62 + 11 * j, -202 - random() * 35, 8 + random() * 2, 5 + Math.floor(random() * 5), (j + 1) % 3)
}

// 玻璃书廊紧邻左侧电梯，外圈环形阅览室包围通高书架。
export function library(ctx, kit, m) {
  const { rod, box, arc, piece } = kit
  const x = -26.68,
    z = -1.9
  const ring = (r, h) => {
    const points = Array.from({ length: 49 }, (_, j) => [
      x + r * Math.sin((j * Math.PI) / 24),
      h,
      z + r * Math.cos((j * Math.PI) / 24)
    ])
    return points
  }
  const cylinder = new ctx.three.CylinderGeometry(1, 1, 1, 64)
  const disk = (r, h, y, material) => piece(cylinder, material, [x, y, z], [r, h, r])
  disk(5.65, 0.36, 5.81, m.bronze)
  disk(5.93, 0.23, 9.03, m.ivory)
  disk(2.26, 0.18, 10.71, m.brass)
  disk(2.04, 4.67, 8.33, m.shelf)
  disk(3.36, 5.49, 2.925, m.glass)
  disk(2.74, 5.49, 2.925, m.wood)
  disk(4.93, 0.32, 0.33, m.stone)
  disk(4.62, 0.21, 5.54, m.ash)
  for (let j = 0; j < 14; j++) {
    const a = (j * Math.PI) / 7
    const at = (r, y) => [x + Math.sin(a) * r, y, z + Math.cos(a) * r]
    rod(at(4.18, 0.38), at(4.18, 5.57), 0.24, m.plaster)
    rod(at(4.18, 4.63), at(5.27, 5.72), 0.143, m.brass)
    rod(at(3.36, 0.48), at(3.36, 5.6), 0.095, m.joint)
    box(at(3.13, 3.23), [0.58, 3.99, 0.14], j % 3 === 0 ? m.interior : m.foyer).rotation.y = a
  }
  box([x + 6.06, 5.77, z + 1.33], [2.51, 0.46, 2.41], m.stone)
  box([x + 5.85, 8.94, z + 1.33], [2.89, 0.14, 2.51], m.ivory)
  for (const y of [6.03, 8.92, 10.58]) arc(ring(y > 9 ? 2.17 : 5.63, y), 0.071, m.lamp)
  const pane = new ctx.three.PlaneGeometry()
  for (let i = 0; i < 24; i++) {
    const a = (i * Math.PI) / 12,
      dx = Math.sin(a),
      dz = Math.cos(a)
    const at = (r, y) => [x + r * dx, y, z + r * dz]
    if (i % 2 === 0) rod(at(5.39, 6), at(5.39, 9), 0.12, m.brass)
    if (i % 3 === 0) {
      rod(at(3.81, 6), at(3.81, 6.75), 0.088, m.ash)
      piece(cylinder, m.brass, at(3.81, 6.77), [0.41, 0.064, 0.41])
      rod(at(3.81, 6.8), at(3.81, 7.13), 0.051, m.joint)
      piece(cylinder, m.lamp, at(3.81, 7.13), [0.126, 0.094, 0.126])
    }
    piece(pane, m.window, at(5.36, 7.52), [1.406, 3.03, 1]).rotation.y = a
    box(at(2.1, 8.27), [0.062, 4.76, 0.15], m.wood).rotation.y = a
    if (i > 6 && i < 19) continue
    for (let j = 0; j < 12; j++) {
      const h = 6.16 + 0.363 * j
      box(at(2.11, h), [0.545, 0.065, 0.19], m.brass).rotation.y = a
      for (let k = 0; k < 4; k++) {
        const angle = a + k * 0.061
        box(
          [x + 2.105 * Math.sin(angle), h + 0.151, z + 2.105 * Math.cos(angle)],
          [0.095, 0.192 + 0.06 * Math.sin(k + j), 0.104],
          [m.wood, m.plaster, m.brass, m.foyer][(i * 3 + j + k) % 4]
        ).rotation.y = angle
      }
    }
  }
}
