// 按扫掠中心线求管身的径向法线，端面保留自己的平面法线。
// 同一批喷涂钢板的底色略有起伏，下缘和排水线更暗。
function finishRib(T, mesh, point, stations, clay) {
  const geometry = mesh.geometry
  const { position, normal } = geometry.attributes
  const colors = new Float32Array(position.count * 4).fill(1)
  const p = new T.Vector3(),
    center = new T.Vector3(),
    tangent = new T.Vector3(),
    offset = new T.Vector3()
  // sweep 的侧壁组使用 materialIndex=1，start/count 对有索引几何指向索引缓冲。
  const wall = geometry.groups.find((group) => group.materialIndex === 1)
  if (!wall || wall.count <= 0 || wall.start + wall.count > (geometry.index?.count ?? position.count))
    throw new Error('主拱扫掠未提供有效的管壁分组')
  for (let i = wall.start; i < wall.start + wall.count; i++) {
    const j = geometry.index ? geometry.index.getX(i) : i
    p.fromBufferAttribute(position, j)
    let t = p.x / stations.at(-1)[0]
    for (let k = 0; k < 3; k++) {
      center.fromArray(point(t))
      const epsilon = 0.0001
      tangent
        .fromArray(point(t + epsilon))
        .sub(offset.fromArray(point(t - epsilon)))
        .multiplyScalar(0.5 / epsilon)
      t += offset.subVectors(p, center).dot(tangent) / tangent.lengthSq()
    }
    offset.subVectors(p, center.fromArray(point(t))).normalize()
    normal.setXYZ(j, offset.x, offset.y, offset.z)
    const shade =
      0.91 + 0.078 * offset.y + 0.019 * Math.sin(151 * t + offset.y * 2) + 0.014 * Math.cos(43 * t + offset.z * 7)
    colors.set([shade, shade * (1 - 0.019 * t * t), shade * (1 - 0.033 * t * t), 1], 4 * j)
  }
  if (!clay) geometry.setAttribute('color', new T.BufferAttribute(colors, 4))
}

// 行走面高六米。悬索从每根拱肋独立落至桥缘，桥下净高约五米半。
export function bridge(ctx, kit, m) {
  const { box, rod, beam, arc, stairs, rail, piece } = kit
  const T = ctx.three,
    clay = m.vehicle.clay
  const enamel = clay
    ? m.ivory
    : new T.MeshStandardMaterial({ color: 0xe7dfd8, roughness: 0.53, metalness: 0.19, vertexColors: true })
  const seam = clay ? m.ivory : new T.MeshStandardMaterial({ color: 0xa29b93, roughness: 0.47, metalness: 0.36 })
  const glazing = m.glass.clone()
  glazing.side = T.DoubleSide
  const collar = new T.CylinderGeometry(0.342, 0.342, 0.021, 32, 1, true)
  const lens = clay
    ? m.ivory
    : new T.MeshStandardMaterial({ color: 0xffebc6, emissive: 0xffe0ac, emissiveIntensity: 2.4, roughness: 0.39 })
  const stairCenter = 16.65,
    railOffset = 1.14,
    pier = 14.9
  // 四次项让拱肋在桥面以下迅速收陡。承座最外侧止于 15.26 米，梯梁内缘为 15.35 米。
  const springX = 14.78,
    springY = 0.42,
    springZ = 4.91
  box([0, 5.8, 0], [42, 0.4, 6], m.stone)
  for (const side of [-1, 1]) {
    const z = 3.12 * side
    const crownY = side > 0 ? 14.64 : 13.72
    const crownZ = side > 0 ? 4.02 : 5.12
    const point = (t) => [
      t * springX,
      crownY - (crownY - springY) * t * t * (0.37 + 0.63 * t * t),
      side * (crownZ - (crownZ - springZ) * t * t)
    ]
    for (const end of [-1, 1]) {
      const x = end * springX
      box([x, 0.3, side * springZ], [0.96, 0.28, 1.16], m.stone)
      box([x, 0.463, side * springZ], [0.894, 0.061, 1.03], m.steel)
      for (const dx of [-0.373, 0.373])
        for (const dz of [-0.41, 0.41]) box([x + dx, 0.528, side * springZ + dz], [0.079, 0.094, 0.079], m.joint)
    }
    const stations = Array.from({ length: 121 }, (_, i) => point(i / 60 - 1))
    finishRib(T, arc(stations, 0.67, enamel), point, stations, clay)
    // 在预制段对接处留窄缝。嵌灯沿背面拱肋的真实弧长布置，前拱保持连续轮廓。
    const transform = new T.Matrix4()
    const line = ctx.scene3d.geom.curve(stations, () => transform)
    for (let i = 1; i < 12; i++) {
      const { worldPoint, worldTangent } = line.sampleAt(i / 12, 0, 'local')
      const sleeve = piece(collar, seam, worldPoint)
      sleeve.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), new T.Vector3(...worldTangent))
    }
    for (let i = -7; i <= 7; i++) {
      const a = point(i / 9.5),
        b = [a[0] + (side > 0 ? 0.88 : -0.37), 5.8, z]
      rod(a, b, 0.065, m.joint)
      rod(b, [b[0], 6.16, b[2]], 0.12, m.steel)
    }
    if (side < 0)
      for (let j = 0; j < 42; j++) {
        const [x, y, z] = line.sampleAt((j + 0.5) / 42, 0, 'local').worldPoint
        kit.oval([x, y, z + 0.337], [0.137, 0.137, 0.038], seam)
        kit.oval([x, y, z + 0.355], [0.086, 0.086, 0.039], lens)
      }
    box([0, 5.68, z], [42, 0.49, 0.27], m.ivory)
    for (const y of [5.47, 5.874]) box([0, y, z + side * 0.139], [42, 0.022, 0.016], seam)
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
      const length = right - left
      piece(new T.PlaneGeometry(length, 0.94), glazing, [(left + right) / 2, 6.52, edge])
      for (const y of [6.07, 6.984]) box([(left + right) / 2, y, edge], [length, 0.035, 0.054], m.steel)
    }
    for (const x of [-outside, -inside, inside, outside])
      beam([x, 7.1, edge], [x, 7.05, side * 3], [0.046, 0.046], m.steel)
  }
  // 波浪膜顶和卷边采用同一条母线，避免独立放样导致漏光缝。
  const roof = (u, v) => [
    26 * u - 13,
    8.69 +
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
      // 东南梯的下半段沿街角折向广场，平台两侧分别对准上下梯段。
      const corner = s > 0 && d > 0
      const a = corner ? [x + 6.81, 0.18, 9.2] : [x, 0.18, d * 15],
        b = corner ? [x + 1.21, 3.1, 9.2] : [x, 3.1, d * 9.4],
        c = [x, 3.1, d * 8],
        e = [x, 6, d * 3]
      stairs(a, b, 2.34, 17, m.stone)
      stairs(c, e, 2.34, 17, m.stone)
      const landingZ = corner ? 9.2 : d * 8.7
      box([x, 2.99, landingZ], [2.42, 0.22, corner ? 2.4 : 1.4], m.stone)
      rod([x, 0.12, landingZ], [x, 3, landingZ], 0.28, m.steel)
      function balustrade(path) {
        rail(path, 1.05, 0.8, 0.046, m.steel)
        for (let i = 1; i < path.length; i++) {
          const p = path[i - 1],
            q = path[i]
          beam(p, q, [0.32, 0.135], m.ivory)
          const pane = ctx.scene3d.geom.parametric({
            segments: [1, 1],
            position(u, v) {
              return [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u + 0.114 + v * 0.847, p[2] + (q[2] - p[2]) * u]
            }
          })
          piece(pane.geometry, glazing)
          for (const h of [0.19, 0.973]) beam([p[0], p[1] + h, p[2]], [q[0], q[1] + h, q[2]], [0.044, 0.04], m.steel)
        }
      }
      for (const edge of [-1, 1]) {
        const dx = edge * railOffset
        if (corner) {
          balustrade([
            [a[0], a[1], landingZ + dx],
            [b[0], b[1], landingZ + dx]
          ])
          const landing =
            edge < 0
              ? [
                  [x + 1.21, 3.1, landingZ + railOffset],
                  [x + dx, 3.1, landingZ + railOffset]
                ]
              : []
          balustrade([...landing, [x + dx, 3.1, c[2]], [x + dx, 6, e[2]]])
        } else balustrade([a, b, c, e].map(([, y, z]) => [x + dx, y, z]))
      }
    }
    const lift = 19.55 * s
    box([lift, 4, 0], [2.8, 8, 3.52], m.glass)
    for (const dx of [-1.41, 1.41]) for (const z of [-1.78, 1.78]) box([lift + dx, 4, z], [0.112, 8.05, 0.12], m.joint)
    for (const dx of [-1.12, 1.12]) {
      for (const dz of [-1.43, 1.43]) box([lift + dx, 3.98, dz], [0.076, 7.98, 0.079], m.steel)
      for (const dz of [-0.33, 0.33]) box([lift + dx, 3.98, dz], [0.08, 7.94, 0.038], m.joint)
    }
    for (const y of [1.1, 3.1, 5.05, 7.1]) box([lift, y, 1.797], [2.83, 0.039, 0.074], m.steel)
    box([lift, 1.409, 1.762], [1.64, 2.42, 0.086], m.office)
    box([lift, 1.409, 1.821], [0.051, 2.42, 0.021], m.joint)
    box([lift + 1.05, 1.65, 1.828], [0.281, 0.51, 0.039], m.legend)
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
  function swatches(...colors) {
    return colors.map((color) => {
      if (m.vehicle.clay) return m.paint
      const cloth = m.paint.clone()
      cloth.color.setHex(color)
      cloth.roughness = 0.84
      return cloth
    })
  }
  const [ochre, sage, wool, red, navy, sand, slate] = swatches(
    0xab7942,
    0x52675e,
    0xc5b9a5,
    0x9e3827,
    0x293a4b,
    0xb2a092,
    0x69717b
  )
  const trousers = swatches(0x39424a, 0x5c534d, 0x2b2928, 0x415464, 0x70685d)
  const hair = swatches(0x211c1a, 0x412e27, 0x55453a, 0x2a2422, 0x1a191c, 0x605953)
  let pedestrian = 0
  function person(x, y, z, angle, height, color, stride, bag) {
    const id = pedestrian++
    const pants = trousers[id % trousers.length]
    const locks = hair[(id * 5) % hair.length]
    const style = (id + (bag ? 1 : 0)) % 4
    const coat = id % 3 === 1
    const width = height > 1.74 ? 0.414 : 0.367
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
    // 肩、腰、下摆分别放样，长外套在腰线下略放宽。
    const panel = (from, to, w, depth, mat) => {
      const part = limb(local(0, from, 0), local(0, to, 0), w, mat)
      part.rotation.y = angle
      part.scale.z *= depth / w
    }
    const hem = coat ? 0.755 : 0.913
    panel(hem, 1.106, width * (coat ? 1.04 : 0.94), 0.265, color)
    panel(1.095, 1.354, width, 0.254, color)
    shape(local(0, 1.345, 0), [width + 0.038, 0.193, 0.264], color)
    panel(1.396, 1.47, 0.208, 0.191, color)
    limb(local(0, hem + 0.01, 0.133), local(0, 1.374, 0.126), 0.012, pants)
    for (const side of [-1, 1]) {
      limb(local(side * 0.102, 1.423, 0.046), local(0, 1.287, 0.127), 0.026, coat ? wool : color)
    }
    limb(local(0, 1.42, 0), local(0, 1.56, 0.03), 0.121, m.skin)
    shape(local(0, 1.605, 0.025), [0.185, 0.24, 0.211], m.skin)
    shape(local(0, 1.595, 0.126), [0.04, 0.047, 0.038], m.skin)
    shape(local(0, 1.681, 0.007), [0.21, 0.149, 0.235], locks)
    shape(local(0, 1.617, -0.043), [0.207, 0.216, 0.153], locks)
    if (style === 0) {
      shape(local(0, 1.682, -0.106), [0.125, 0.14, 0.137], locks)
    } else if (style === 1) {
      shape(local(0, 1.507, -0.063), [0.238, 0.294, 0.153], locks)
      for (const side of [-1, 1]) shape(local(side * 0.088, 1.566, 0.019), [0.058, 0.237, 0.136], locks)
    } else if (style === 2) {
      shape(local(0.041, 1.682, 0.072), [0.133, 0.095, 0.105], locks)
    } else {
      shape(local(0, 1.712, 0.021), [0.229, 0.108, 0.241], navy)
      shape(local(0, 1.679, 0.114), [0.204, 0.024, 0.168], navy)
    }
    if (bag) {
      shape(local(0.014, 1.166, -0.184), [0.319, 0.427, 0.199], navy)
      box(
        local(0.013, 1.113, -0.266),
        [0.235, 0.148, 0.06].map((n) => n * scale),
        slate
      ).rotation.y = angle
      for (const side of [-1, 1]) {
        const top = local(side * 0.133, 1.41, 0)
        limb(top, local(side * 0.107, 1.31, -0.167), 0.041, navy)
        limb(top, local(side * 0.174, 1.129, 0.091), 0.039, navy)
      }
    } else if (coat) {
      limb(local(-0.13, 1.407, 0.048), local(0.182, 1.01, 0.101), 0.024, pants)
      shape(local(0.205, 0.973, 0.058), [0.138, 0.24, 0.244], pants)
    }
    for (const s of [-1, 1]) {
      const elbow = local(s * 0.239, 1.115, -stride * s * 0.58)
      const wrist = local(s * 0.222, 0.902, 0.063 - stride * s)
      limb(local(s * 0.158, 1.371, 0), elbow, 0.119, color)
      limb(elbow, wrist, 0.087, color)
      shape(wrist, [0.085, 0.134, 0.074], m.skin)
      const knee = local(s * 0.098, 0.502, stride * s * 0.59 + 0.048)
      limb(local(s * 0.076, 0.928, 0), knee, 0.158, pants)
      const calf = local(s * 0.102, 0.301, stride * s * 0.8 + 0.025)
      limb(knee, calf, 0.14, pants)
      limb(calf, local(s * 0.105, 0.089, stride * s), coat ? 0.107 : 0.124, pants)
      shape(local(s * 0.105, 0.065, stride * s + 0.066), [0.133, 0.12, 0.27], m.rubber)
    }
  }
  const crowd = [
    [-11.9, 0.2, 1.42, 1.77, ochre, 0.207, true],
    [-9.8, 1.8, -0.6, 1.67, sage, 0.032, false],
    [-8.96, 1.66, 0.65, 1.78, wool, 0.043, true],
    [-6.3, 1, 1.37, 1.64, red, 0.213, false],
    [-2.22, 0.42, -1.63, 1.84, navy, 0.21, true],
    [-1.15, 1.79, -1.2, 1.66, sand, 0.122, false],
    [1.71, 2.24, 0.23, 1.72, ochre, 0.04, false],
    [2.43, 2.22, -0.75, 1.58, sage, 0.057, true],
    [5.41, 1.76, 1.82, 1.78, red, 0.177, true],
    [6.42, 0.31, 1.58, 1.68, navy, 0.176, false],
    [8.91, 2.04, -0.3, 1.83, wool, 0.126, false],
    [11.1, 1.13, 1.69, 1.68, sage, 0.232, true],
    [14.57, 2.06, -0.93, 1.72, slate, 0.09, false]
  ]
  for (const [x, z, ...pose] of crowd) person(x, 6, z, ...pose)
  // 红衣行人在上段第 11 级并脚停留，按鞋底高度和鞋心前移量反算身体原点。
  const scale = 1.68 / 1.75
  const treadTop = 3.1 + ((6 - 3.1) * 11) / 17
  const treadCenter = 8 - ((8 - 3) * 10.5) / 17
  person(-16.65, treadTop - (0.065 - 0.06) * scale, treadCenter + 0.066 * scale, Math.PI, 1.68, red, 0, true)
  person(16.63, 3.1, 9.68, 0, 1.8, wool, 0.134, false)
  person(-13.8, 0.18, 4, 0.61, 1.68, sage, 0.157, true)
  person(-14.31, 0.18, -1.17, -0.17, 1.82, navy, 0.197, false)
  person(-18.51, 0.18, 7.03, 2.82, 1.76, navy, 0.202, true)
  person(-18.98, 0.18, 7.05, 2.91, 1.62, sand, 0.16, false)
}
