import { shell } from './coachwork.mjs'

// 红灯前的静止车队远离动画车道的行程。复用近车的剖面生成器，只保留远处能分辨的外形和灯具。
function crossing(ctx, { box, rod, piece }, m) {
  const v = m.vehicle
  const body = shell(
    ctx,
    [
      [-2.26, 0, 0.56, 0.56],
      [-2.22, 0.81, 0.26, 0.81],
      [-1.62, 0.91, 0.2, 0.95],
      [1.28, 0.91, 0.2, 0.9],
      [2.17, 0.82, 0.24, 0.74],
      [2.2, 0, 0.51, 0.51]
    ],
    0.46
  )
  const cabin = shell(
    ctx,
    [
      [-1.79, 0, 0.85, 0.85],
      [-1.49, 0.8, 0.87, 1.05],
      [-0.81, 0.72, 0.9, 1.46],
      [0.34, 0.71, 0.87, 1.46],
      [1.16, 0.79, 0.83, 0.98],
      [1.23, 0, 0.86, 0.86]
    ],
    0.5
  )
  const tire = new ctx.three.CylinderGeometry(0.31, 0.31, 0.23, 8)
  function waiting(x, z, paint) {
    const toward = x < 0
    for (const [shape, material] of [
      [body, paint],
      [cabin, m.officeBlue]
    ]) {
      piece(shape, material, [x, 0, z]).rotation.y = toward ? 0 : Math.PI
    }
    box([x, 1.45, z + (toward ? -0.22 : 0.22)], [1.32, 0.064, 1.24], paint)
    for (const s of [-1, 1]) {
      for (const axle of [-1.36, 1.36]) piece(tire, m.rubber, [x + s * 0.83, 0.31, z + axle]).rotation.z = Math.PI / 2
      box([x + s * 0.61, 0.67, z + 2.22], [0.42, 0.125, 0.09], toward ? v.dipped : v.stop)
    }
    box([x, 0.46, z + 2.24], [0.45, 0.12, 0.04], m.mint)
  }
  waiting(2.76, -146.4, v.silver)
  waiting(2.76, -139.7, v.blue)
  waiting(6.3, -145.7, v.black)
  waiting(9.8, -144.2, v.pearl)
  waiting(-6.3, -161.7, v.pearl)
  waiting(-2.76, -162.4, v.black)
  for (let i = -11; i <= 11; i++) box([i, 0.008, -154], [0.5, 0.016, 3.85], m.paint)
  for (const side of [-1, 1]) {
    box([side * 6, 0.008, -154 + side * 4.1], [11.18, 0.016, 0.35], m.paint)
    for (const z of [-125, -138, -163]) {
      rod([side * 12.38, 0.17, z], [side * 12.38, 7.1, z], 0.134, m.steel)
      rod([side * 12.38, 7.05, z], [side * 10.47, 7.48, z], 0.089, m.steel)
      box([side * 10.41, 7.47, z], [1.14, 0.12, 0.31], m.joint)
      box([side * 10.41, 7.4, z], [1.04, 0.078, 0.26], m.lamp)
    }
    const z = -154 - side * 3.33
    rod([side * 12.23, 0.12, z], [side * 12.23, 6.4, z], 0.2, m.joint)
    rod([side * 12.23, 6.31, z], [side * 2.25, 6.31, z], 0.16, m.joint)
    for (const x of [3.15, 8.41]) {
      box([x * side, 5.89, z], [1.44, 0.61, 0.25], v.frame)
      for (let j = -1; j <= 1; j++)
        rod(
          [x * side + j * 0.44, 5.89, z],
          [x * side + j * 0.44, 5.89, z + side * 0.21],
          0.323,
          j === -1 ? v.stop : m.joint
        )
    }
  }
}

// 住宅沿街从低层裙房过渡到后排塔楼。楼间留出街巷，屋顶高度和窗扇宽度都按米计。
export function skyline(ctx, { box, piece, rod }, m) {
  crossing(ctx, { box, piece, rod }, m)
  const T = ctx.three
  const pane = new T.PlaneGeometry()
  const tank = new T.CylinderGeometry(0.68, 0.68, 1.47, 10)
  const surface = (color, roughness, metalness) =>
    m.vehicle.clay ? m.plaster : new T.MeshStandardMaterial({ color, roughness, metalness })
  const walls = [0xbcb2a6, 0x5b5553, 0x839197, 0xa27d66].map((c) => surface(c, 0.84, 0))
  const sashes = [0x09111a, 0x404a52, 0x1a242d, 0x82898b, 0xab9988].map((c) => surface(c, 0.31, 0.37))
  const reveal = surface(0x16181f, 0.72, 0.09)
  const trim = surface(0xbcc1c0, 0.57, 0.24)
  // 接续主街的路基。地块顶面接零标高，路面微抬，留到第一排住宅前。
  box([0, -0.1, -341], [380, 0.2, 278], m.stone)
  for (const side of [-1, 1]) box([101 * side, -0.1, -201], [178, 0.2, 2], m.stone)
  box([0, 0.005, -215], [24, 0.01, 26], m.road)
  // 主街右侧连续商铺与二层雨棚，背后通往住宅。
  for (let i = 0; i < 6; i++) {
    const z = -70 - i * 11
    const height = 3.82 + (i % 3) * 0.38
    box([26, height / 2, z], [9, height, 10.7], m.lining)
    box([25.48, height, z], [10.08, 0.22, 10.84], walls[i % 4])
    box([25.5, height - 0.42, z], [10, 0.46, 10.81], m.joint)
    for (let j = 0; j < 8; j++) {
      const v = z + (j - 3.5) * 1.31
      const light = (i * 5 + j) % 6 === 1
      box([21.44, 1.58, v], [0.06, 2.92, 1.18], light ? m.foyer : m.officeBlue)
      box([21.4, 1.54, v - 0.62], [0.26, 3.08, 0.092], trim)
      if (light) box([20.46, height - 0.45, v], [0.08, 0.14, 1.16], m.interior)
    }
    box([21.1, 3.1, z], [1.37, 0.13, 10.77], m.plaster)
    box([20.5, 0.12, z], [1.97, 0.24, 10.88], m.stone)
  }
  function apartment(x, z, w, floors, style, angle) {
    const random = ctx.prim.det.rng(714, 'apartment-' + x + '-' + z).next
    const pitch = 2.95
    const d = 8.2 + random() * 3
    const h = floors * pitch
    const wall = walls[style]
    const cos = Math.cos(angle),
      sin = Math.sin(angle)
    const at = (u, y, v) => [x + cos * u + sin * v, y, z + cos * v - sin * u]
    function solid(u, y, v, width, height, depth, mat) {
      box(at(u, y, v), [width, height, depth], mat).rotation.y = angle
    }
    solid(0, h / 2, 0, w, h, d, wall)
    // 正面和两面山墙的窗洞按开间组合。凸出的楼板和护栏在窗扇上实际投影。
    function elevation(side) {
      const width = side ? d : w
      const bays = Math.round(width / (style === 0 ? 2.34 : 2.62))
      const span = width / bays
      const face = (side ? w : d) / 2
      const point = (u, y, v) => (side ? at(side * (face + v), y, -side * u) : at(u, y, face + v))
      function mount(u, y, v, b, a, t, mat) {
        const pos = point(u, y, v)
        const part = t ? box(pos, [b, a, t], mat) : piece(pane, mat, pos, [b, a, 1])
        part.rotation.y = angle + (side * Math.PI) / 2
      }
      for (let j = 0; j < bays; j++) {
        const u = (j + 0.5) * span - width / 2
        const loggia =
          !side && (style === 0 ? j === 0 || j === bays - 1 : j === (style === 2 ? 0 : Math.floor(bays / 2)))
        const frame = loggia ? span - 0.34 : span - (style === 2 ? 0.31 : 0.59)
        const height = loggia ? 2.3 : style === 1 ? 1.47 : 1.84
        if (loggia) {
          for (const sign of [-1, 1]) mount(u + sign * (span / 2 - 0.11), h / 2, 0.43, 0.2, h, 0.86, wall)
        } else if (style === 2) mount(u - span / 2 + 0.11, h / 2, 0.13, 0.17, h, 0.26, m.plaster)
        const exposed = !side || side * x < 0
        if (exposed && z > -365 && !loggia) {
          mount(u - span / 2 + 0.07, h / 2, 0.168, 0.127, h, 0.36, style === 1 ? reveal : trim)
          mount(u - span / 2 + 0.159, h / 2, 0.34, 0.093, h, 0, reveal)
        }
        for (let k = 0; k < floors; k++) {
          const y = pitch * k
          const mid = y + 2.59 - height / 2
          mount(u, mid, 0.029, frame, height, 0, trim)
          mount(u, y + 2.59, 0.065, frame + 0.066, 0.16, 0, reveal)
          const count = Math.max(2, Math.round(frame / 0.69))
          const lit = random() < (z < -300 ? 0.017 : 0.054)
          const tint = sashes[Math.floor(random() * 3)]
          for (let f = 0; f < count; f++) {
            const glass = lit
              ? random() < 0.32
                ? m.shelf
                : m.foyer
              : random() < 0.31
                ? sashes[random() < 0.6 ? 3 : 4]
                : tint
            mount(
              u + ((f + 0.5) / count - 0.5) * frame,
              mid - 0.025,
              0.05,
              frame / count - 0.115,
              height - 0.21,
              0,
              glass
            )
          }
          if (!side || z > -280) {
            mount(u, mid + 0.18, 0.072, frame, 0.081, 0, trim)
            if (random() < 0.39) mount(u, y + 2.25, 0.083, frame - 0.19, 0.33, 0, random() < 0.5 ? m.ash : m.plaster)
          }
          if (exposed && z > -365 && !loggia) {
            mount(u, mid - height / 2 - 0.035, 0.161, frame + 0.11, 0.107, 0.323, trim)
            mount(u, mid - height / 2 - 0.167, 0.071, frame + 0.089, 0.15, 0, reveal)
            if (style === 1 || style === 3)
              mount(u, y + 2.771, 0.1, span - 0.15, 0.193, 0, style === 1 ? m.lining : m.ash)
          }
          if (loggia) {
            mount(u, y + 0.1, 0.57, span, 0.2, 1.14, wall)
            mount(u, y + 0.42, 1.04, span - 0.16, 0.44, 0, style === 0 ? reveal : m.lining)
            mount(u, y + 1.13, 1.04, span - 0.11, 0.09, 0.09, trim)
            for (const dx of [-0.27, 0, 0.27]) mount(u + dx * span, y + 0.88, 1.05, 0.061, 0.52, 0, trim)
          } else if (z > -346 && random() < 0.34) {
            mount(u + frame / 2 - 0.35, y + 0.38, 0.2, 0.74, 0.43, 0.4, m.plaster)
            mount(u + frame / 2 - 0.4, y + 0.38, 0.405, 0.49, 0.3, 0, m.joint)
          }
        }
      }
      if (!side && (style === 1 || style === 2)) {
        for (let k = 1; k < floors; k++) {
          mount(0, k * pitch - 0.12, 0.29, w + 0.05, 0.14, 0.62, trim)
          mount(0, k * pitch - 0.28, 0.118, w, 0.18, 0, reveal)
        }
      }
    }
    elevation(0)
    elevation(1)
    elevation(-1)
    solid(0, h + 0.13, 0.41, w + 0.42, 0.26, d + 1.55, wall)
    // 退台上的楼梯间、水箱与天线使相邻檐口错开。
    const roofX = (random() - 0.5) * w * 0.38
    const roofH = style === 0 ? 2.25 : 0.52 + random() * 0.89
    const roofW = w * (0.18 + random() * 0.26)
    solid(roofX, h + 0.26 + roofH / 2, -0.67, roofW, roofH, 4.8, style === 2 ? m.lining : wall)
    if (style !== 1) {
      solid(roofX, h + roofH + 0.35, -0.67, roofW + 0.25, 0.18, 5.12, m.steel)
      for (let i = -1; i <= 1; i++)
        solid(roofX + i * roofW * 0.31, h + roofH * 0.53 + 0.26, 1.76, roofW * 0.24, roofH * 0.49, 0.08, m.joint)
    } else {
      for (let i = 0; i < 4; i++) solid(roofX - 2.48 + i * 1.29, h + 0.61, 2.65, 1.06, 0.7, 0.68, m.steel)
    }
    if (style === 0 || style === 3) {
      const u = (roofX > 0 ? -1 : 1) * w * 0.36
      solid(u, h + 0.43, 0, 1.76, 0.34, 1.76, m.lining)
      piece(tank, m.steel, at(u, h + 1.335, 0))
      rod(at(roofX, h + roofH + 0.43, 0), at(roofX, h + roofH + 2.26, 0), 0.117, m.joint)
    }
  }
  // 近两排不封住车道，中心留低，较高的住宅沿远街两端集中。
  apartment(-32, -209, 9, 6, 1, 0.18)
  apartment(-27, -250, 9.2, 6, 2, 0.09)
  apartment(-26, -283, 12.1, 8, 3, 0.27)
  apartment(-20, -324, 12, 7, 0, -0.17)
  apartment(-20, -215, 10.4, 4, 1, 0.31)
  apartment(-5, -242, 14, 4, 2, -0.1)
  apartment(-7, -375, 9.6, 11, 1, 0.19)
  apartment(7, -304, 11, 7, 2, -0.24)
  apartment(11, -352, 12.5, 8, 1, 0.09)
  apartment(26, -273, 11.2, 9, 0, -0.15)
  apartment(20, -248, 9.4, 5, 3, 0.3)
  apartment(38, -239, 10, 6, 1, 0.1)
  apartment(52, -330, 14, 10, 3, -0.08)
  apartment(41, -308, 10.5, 11, 1, 0.28)
  apartment(12, -393, 9.5, 10, 2, -0.16)
  apartment(26, -195, 9.8, 4, 2, -0.24)
  for (let j = 0; j < 12; j++)
    apartment(-62 + j * 14, -407 - (j % 3) * 23, 12, 5 + ((j * 3) % 4), j % 4, 0.14 * ((j % 3) - 1))
}
