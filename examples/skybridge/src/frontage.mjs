import { skyline } from './skyline.mjs'

// 每株叶片沿茎尖向外垂弯，叶根收在阳台花箱中。
function balconyLeaves(ctx) {
  const random = ctx.prim.det.rng(714, 'planter').next
  const shoots = Array.from({ length: 54 }, () => ({
    x: random() - 0.5,
    angle: random() * 2 * Math.PI,
    rise: 0.17 + random() * 0.35,
    bend: 0.12 + random() * 0.19
  }))
  return ctx.scene3d.geom.parametric({
    segments: [1, 2],
    patches: shoots.length,
    position(u, v, i) {
      const { x, angle, rise, bend } = shoots[i]
      const extent = bend * v * v
      const w = (u - 0.5) * (0.09 - 0.075 * v * v)
      return [
        x + extent * Math.sin(angle) + w * Math.cos(angle),
        rise * v - extent * 0.54,
        extent * Math.cos(angle) - w * Math.sin(angle)
      ]
    }
  }).geometry
}

// 幕墙使用每层独立玻璃，立面曲线转角保留分片。坐标从前排玻璃中心量起。
export function frontage(ctx, kit, m, random) {
  const pane = new ctx.three.PlaneGeometry()
  const { piece, box } = kit
  const smoke = m.shade.clone()
  if (!m.vehicle.clay) smoke.color.multiplyScalar(0.43)
  const reading = m.foyer.clone()
  const studio = m.cool.clone()
  if (!m.vehicle.clay) {
    reading.emissiveIntensity = 1.65
    studio.emissiveIntensity = 0.37
  }
  const leaves = balconyLeaves(ctx)
  // 偏斜的百叶、室内隔墙和窄灯带分开着色，玻璃仍然从场景接收真实倒影。
  const mullion = m.joint.clone()
  const stone = m.plaster.clone()
  const spandrel = m.officeBlue.clone()
  const voile = m.plaster.clone()
  const glow = m.interior.clone()
  const balconyGlass = m.glass.clone()
  const reflector = m.curtain.clone()
  if (!m.vehicle.clay) {
    mullion.color.setHex(0x1c2129)
    stone.color.setHex(0xc6b9a6)
    spandrel.color.setHex(0x25303c)
    spandrel.roughness = 0.33
    voile.color.setHex(0xa99b89)
    glow.emissiveIntensity = 3.14
    balconyGlass.color.setHex(0x9ba6ac)
    balconyGlass.transmission = 0.92
    reflector.color.setHex(0xb0a8a0)
    reflector.roughness = 0.062
    reflector.metalness = 0.276
  }
  const shrub = m.pine.clone()
  shrub.side = ctx.three.DoubleSide
  const turn = (x, z, angle, u, v) => [
    x + Math.cos(angle) * u + Math.sin(angle) * v,
    z - Math.sin(angle) * u + Math.cos(angle) * v
  ]
  function wall(x, z, angle, width, columns, floors, style) {
    const pitch = 3.5
    const span = width / columns
    const { tall, curve, open, room } = style
    const deep = z < -85
    const facade = ctx.prim.det.rng(764, 'facade-' + x + '-' + z).next
    function mount(u, y, v, w, h, d, material) {
      const [px, pz] = turn(x, z, angle, u, v)
      const mesh = d === 0 ? piece(pane, material, [px, y, pz], [w, h, 1]) : box([px, y, pz], [w, h, d], material)
      mesh.rotation.y = angle
      return mesh
    }
    // 层高以下的非透视区由暗色裙板封闭，室内后墙低于楼芯前沿。
    mount(0, (floors * pitch) / 2, -room, width, floors * pitch, 0.066, m.lining)
    for (let j = 0; j <= columns; j++) {
      const fin = (tall && j % 3 === 0) || (deep && !curve && j % 2 === 0)
      if (fin) {
        const u = j * span - width / 2
        mount(u - 0.134, (floors * pitch) / 2, 0.125, 0.073, floors * pitch, 0.337, mullion)
        mount(u + 0.108, (floors * pitch) / 2, 0.224, 0.05, floors * pitch, 0.18, m.steel)
      }
      mount(
        j * span - width / 2,
        (floors * pitch) / 2,
        0.033,
        fin ? (deep ? 0.34 : 0.19) : 0.065,
        floors * pitch,
        fin ? 0.48 : 0.097,
        fin ? m.plaster : m.joint
      )
      if (!curve && j < columns) {
        const offset = (j + 0.5) * span - width / 2
        mount(offset, (floors * pitch) / 2, 0.044, 0.038, floors * pitch, 0.064, m.joint)
        if (j % 3 === 0) mount(offset, (floors * pitch) / 2, 0.096, 0.043, floors * pitch, 0.093, m.steel)
      }
    }
    for (let i = 0; i < floors; i++) {
      const h = i * pitch
      const bright = !deep && (tall ? i % 5 === 0 : i % 3 === 0)
      if (deep) {
        // 远端塔楼的石材窗套跨越两扇窗。外挑的檐口在下层玻璃上形成实阴影。
        mount(0, h + 0.29, 0.171, width, 0.53, 0.38, stone)
        mount(0, h + 0.611, 0.186, width, 0.093, 0.45, mullion)
        mount(0, h + 3.249, 0.092, width, 0.355, 0.2, spandrel)
        if (!curve) mount(0, h + 3.287, 0.214, width, 0.049, 0.08, m.steel)
        if (i === floors - 1) mount(0, h + 3.43, 0.187, width, 0.246, 0.46, stone)
      } else if (open) {
        mount(0, h + 0.038, 0.977, width, 0.343, 1.784, m.plaster)
        mount(0, h + 0.227, 1.814, width, 0.062, 0.081, mullion)
        mount(0, h + 3.11, 0.065, width, 0.665, 0.147, spandrel)
      } else if (!curve) {
        mount(0, h + 3.113, 0.053, width, 0.273, 0.144, spandrel)
        mount(0, h + 3.279, 0.091, width, 0.043, 0.087, mullion)
      }
      mount(0, h + 0.073, 0.05, width, 0.146, 0.16, bright ? m.bronze : m.joint)
      mount(0, h + 1.13, 0.033, width, 0.042, 0.075, m.joint)
      mount(0, h + 0.46, 0.02, width, 0.51, 0, m.lining)
      mount(0, h + 0.73, 0.072, width, 0.06, 0.15, m.steel)
      if (!curve) mount(0, h + 2.66, 0.041, width, 0.059, 0.09, m.joint)
      if (bright) mount(0, h + 0.165, 0.12, width, 0.042, 0.058, m.interior)
      if (tall || open) {
        mount(0, h + 0.53, 0.072, width, 0.083, 0.19, m.bronze)
        mount(0, h + 2.93, 0.072, width, 0.069, 0.152, m.steel)
      }
      if (open) {
        mount(0, h + 0.07, 0.82, width, 0.21, 1.68, m.stone)
        mount(0, h + 1.2, 1.54, width, 0.068, 0.08, m.steel)
        mount(0, h + 0.23, 1.56, width, 0.103, 0.075, m.joint)
        for (let j = 0; j < columns; j++) {
          const u = (j + 0.5) * span - width / 2
          mount(u, h + 0.71, 1.56, span - 0.055, 0.88, 0, balconyGlass)
          mount(u - span / 2, h + 0.71, 1.56, 0.043, 0.95, 0.06, m.steel)
          if ((i * 5 + j) % 7 === 0) {
            mount(u, h + 0.42, 1.16, span * 0.78, 0.45, 0.4, m.bronze)
            const [px, pz] = turn(x, z, angle, u, 1.16)
            piece(leaves, shrub, [px, h + 0.63, pz], [span * 0.71, 1, 1]).rotation.y = angle
          }
        }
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
        const tinted = !lit && (open || (deep && facade() < 0.41) || (!tall && (j % 3 === 1 || i % 4 === 0)))
        // 临街阅览区成组亮灯，不改变原有幕墙倾角与其他楼栋的灯位序列。
        const interval = open ? 14 : 23
        const lounge = !curve && z > -80 && (i * 7 + j + Math.floor(Math.abs(x))) % interval < 2
        const panel = mount(
          u,
          h + pitch / 2,
          0,
          span,
          pitch,
          0,
          lounge || lit ? m.window : tinted ? smoke : !open && (j + 3 * i) % 7 === 2 ? reflector : glass
        )
        if (!curve) {
          // 开启扇的下沿向外推，窗框与玻璃同步倾斜。
          if (!open && (i * 7 + j * 3) % 11 === 1) {
            const flap = mount(u, h + 1.894, 0.151, span * 0.879, 1.37, 0, m.shade)
            flap.rotation.order = 'YXZ'
            flap.rotation.x = -0.13
            mount(u, h + 1.211, 0.241, span * 0.887, 0.069, 0.073, mullion)
            for (const d of [-1, 1])
              mount(u + d * span * 0.433, h + 1.894, 0.151, 0.04, 1.37, 0.05, mullion).rotation.set(
                -0.13,
                angle,
                0,
                'YXZ'
              )
          }
          const depth = room * 0.66
          if (facade() < (deep ? 0.54 : 0.29)) {
            const drop = 0.25 + facade() * 1.25
            mount(u, h + 3.11 - drop / 2, -0.212, span * 0.89, drop, 0, facade() < 0.65 ? voile : m.ash)
            for (let k = 0; k < 4; k++) mount(u, h + 3.08 - (drop * (k + 1)) / 4, -0.19, span * 0.89, 0.043, 0, mullion)
          }
          if ((deep && facade() < 0.53) || (open && facade() < 0.54) || (lit && facade() < 0.73)) {
            mount(u, h + 2.651, -depth, span * 0.73, 0.126, 0, glow)
            if ((deep || open) && !lit && !lounge)
              mount(u, h + 2.18, -room + 0.115, span * 0.924, 1.673, 0, facade() < 0.26 ? studio : reading)
            mount(u - 0.09, h + 1.175, -0.54 * room, span * 0.62, 0.125, 0, stone)
            mount(u + 0.177, h + 1.411, -0.54 * room, 0.397, 0.372, 0, mullion)
            mount(u - 0.211, h + 1.33, -0.54 * room, 0.126, 0.22, 0, m.interior)
          }
          if (deep && j % 2 === 1) mount(u, h + 1.629, 0.074, span, 0.093, 0.071, mullion)
        }
        // 同一排玻璃安装角存在细小偏差，画外楼宇的反射在分格处轻微错开。
        panel.rotation.set((random() - 0.5) * 0.022, angle, 0, 'YXZ')
        if (curve) continue
        if (lit || lounge || j % 3 === 0)
          mount(u - span * 0.48, h + 1.74, -0.51 * room, 0.067, 3.06, 0.94 * room, m.ash)
        // 小部分拉下的百叶和未熄的工作灯保留暗房间内的深度变化。
        if (!lit && !lounge) {
          if ((i * 7 + j * 3) % 6 === 1) mount(u, h + 2.92, -0.29, span - 0.12, 0.74, 0.05, m.ash)
          if ((i * 5 + j) % 7 === 3) mount(u, h + 3, -room * 0.71, span * 0.85, 0.087, 0.24, m.interior)
          continue
        }
        const interior = lit ? (random() > 0.36 ? m.foyer : m.shelf) : reading
        const back = lounge ? (tall && i % 3 === 0 ? studio : reading) : interior
        mount(u, h + 1.74, -room + 0.082, span - 0.065, 2.94, 0, back)
        if (lounge) {
          mount(u, h + 2.53, -room * 0.38, span * 0.67, 0.083, 0.17, m.interior)
          mount(u, h + 2.83, -room * 0.38, 0.028, 0.52, 0.028, m.joint)
        }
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
      if (open) {
        // 四分之一圆楼板衔接正面与侧廊，玻璃与压顶共用相同的转心。
        const [bx, bz] = turn(x, z, angle, (side * front) / 2, -r)
        const sector = (radius, height, openEnds) =>
          new ctx.three.CylinderGeometry(radius, radius, height, 16, 1, openEnds, 0, Math.PI / 2)
        const slab = sector(r + 1.66, 0.21, false)
        const balustrade = sector(r + 1.56, 0.88, true)
        const sill = sector(r + 1.59, 0.103, true)
        const rail = sector(r + 1.58, 0.068, true)
        for (let i = 0; i < floors; i++) {
          const y = i * 3.5
          function band(shape, material, lift) {
            piece(shape, material, [bx, y + lift, bz]).rotation.y = angle + (side < 0 ? -Math.PI / 2 : 0)
          }
          band(slab, m.stone, 0.07)
          band(balustrade, balconyGlass, 0.71)
          band(sill, m.joint, 0.23)
          band(rail, m.steel, 1.2)
          for (let j = 0; j <= 4; j++) {
            const a = angle + (side * j * Math.PI) / 8
            box(
              [bx + Math.sin(a) * (r + 1.56), y + 0.71, bz + Math.cos(a) * (r + 1.56)],
              [0.043, 0.95, 0.06],
              m.steel
            ).rotation.y = a
          }
        }
      }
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
    const [rx, rz] = turn(x, z, angle, 0, -(depth + r) / 2)
    box([rx, 3.5 * floors + 0.11, rz], [w + 0.18, 0.22, depth + r + 0.23], m.steel).rotation.y = angle
    box([rx, 3.5 * floors + 1.12, rz], [w * 0.62, 1.8, depth * 0.62], m.lining).rotation.y = angle
    for (let i = 0; i < 5; i++)
      box([rx, 3.5 * floors + 0.42 + i * 0.35, rz], [w * 0.64, 0.105, depth * 0.64], m.steel).rotation.y = angle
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
  // 上部从临街裙楼后退，独立的弧面幕墙在拱肋背后形成两层轮廓。
  tower(-24.35, -106, 14.5, -0.14, 2.6, 10)
  tower(-28.5, -137, 12.6, 0.14, 2.1, 15)
  skyline(ctx, kit, m)
}

// 玻璃书廊紧邻左侧电梯，外圈环形阅览室包围通高书架。
export function library(ctx, kit, m) {
  const { rod, box, arc, piece } = kit
  const x = -26.68,
    z = -0.18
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
  disk(6.47, 0.184, 9.042, m.ivory)
  disk(6.39, 0.049, 8.932, m.interior)
  disk(2.26, 0.18, 10.71, m.brass)
  disk(2.04, 4.67, 8.33, m.shelf)
  for (let i = 0; i < 13; i++) disk(2.185, 0.034, 6.068 + i * 0.363, m.interior)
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
    rod(at(5.39, 6), at(5.39, 9), i % 2 === 0 ? 0.114 : 0.045, m.brass)
    if (i % 2 === 0) rod(at(5.39, 0.18), at(5.39, 5.69), 0.145, m.plaster)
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
