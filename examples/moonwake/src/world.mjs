export function build(ctx, joints) {
  const T = ctx.three,
    stage = ctx.authoring.solve.stage
  const { sin, cos, PI, sqrt, max, min, pow, abs, exp, floor } = Math,
    tau = PI * 2
  const r = ctx.prim.det.rng(1234, 'construction').next,
    rand = () => r() - 0.5
  const V = (...p) => new T.Vector3(...p),
    smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x))
  const array = (count, origin, step, fn) =>
    stage({ instances: [{ count, origin, step }] }).instances.forEach(({ translate }, i) => fn(...translate, i))
  const library = ctx.scene3d.build({
    units: 'm',
    nodes: [
      { id: 'beam', type: 'box', size: [1, 1, 1] },
      { id: 'column', type: 'cylinder', radiusTop: 0.96, radiusBottom: 1, height: 1, radialSegments: 24 },
      { id: 'reed', type: 'cylinder', radiusTop: 1, radiusBottom: 1, height: 1, radialSegments: 7 },
      { id: 'pebble', type: 'sphere', radius: 1, widthSegments: 10, heightSegments: 6 },
      { id: 'orb', type: 'sphere', radius: 1, widthSegments: 32, heightSegments: 24 },
      {
        id: 'bell',
        type: 'lathe',
        segments: 48,
        points: [
          [0.98, 0],
          [1, 0.05],
          [1, 0.12],
          [0.9, 0.18],
          [0.77, 0.38],
          [0.71, 1.14],
          [0.75, 1.16],
          [0.75, 1.2],
          [0.71, 1.23],
          [0.67, 1.5],
          [0.5, 1.61],
          [0.1, 1.65],
          [0, 1.65]
        ]
      },
      {
        id: 'lamp',
        type: 'lathe',
        segments: 32,
        points: [
          [0.36, -1],
          [0.63, -0.94],
          [0.88, -0.72],
          [1, -0.31],
          [1, 0.31],
          [0.88, 0.72],
          [0.63, 0.94],
          [0.36, 1]
        ]
      },
      {
        id: 'base',
        type: 'lathe',
        segments: 24,
        points: [
          [1, 0],
          [1, 0.19],
          [0.87, 0.24],
          [0.86, 0.3],
          [0.72, 0.35],
          [0.71, 0.53],
          [0.87, 0.59],
          [0.87, 0.68],
          [0.97, 0.75],
          [1, 0.89],
          [0.95, 0.98],
          [0, 1]
        ]
      },
      { id: 'fang', type: 'cone', radius: 1, height: 1, radialSegments: 8 }
    ]
  })
  const stock = Object.fromEntries(Object.entries(library.nodeIndex).map(([k, m]) => [k, m.geometry]))
  const { geom } = ctx.scene3d
  const scene = new T.Scene(),
    body = new T.Group(),
    skins = [],
    batches = []
  ctx.scene.add(scene)
  scene.add(body)
  scene.visible = false
  const stockMaterial = new T.MeshStandardMaterial(),
    identity = new T.Quaternion()
  const bins = new Map()
  let parent = scene
  function flush(bin) {
    const { meshes, colors, m } = bin
    if (!meshes.length) return
    const group = geom.batch(meshes)
    if (group.children.length !== 1) throw Error('批次属性不一致 ' + m)
    const mesh = group.children[0]
    if (meshes.length > 1) colors.forEach((color, i) => mesh.setColorAt(i, color))
    parent.add(mesh)
    batches.push({ mesh, m, fallback: colors[0] })
    meshes.length = colors.length = 0
  }
  function next(name) {
    bins.forEach(flush)
    bins.clear()
    if (name === 'leviathan') parent = body
  }
  function queue(g, m, matrix, b, u = 0, v = 0) {
    const geometry = typeof g === 'string' ? stock[g] : g
    const key = m + ':' + (typeof g === 'string' ? g : [!!g.index, ...Object.keys(g.attributes).sort()].join(','))
    if (!bins.has(key)) bins.set(key, { meshes: [], colors: [], m })
    const bin = bins.get(key)
    const mesh = new T.Mesh(geometry, stockMaterial)
    mesh.matrixAutoUpdate = false
    mesh.matrix.copy(matrix)
    mesh.frustumCulled = false
    bin.meshes.push(mesh)
    bin.colors.push(new T.Color(b, u, v))
    if (bin.meshes.length === 4096) flush(bin)
  }
  const matrix = new T.Matrix4()
  function add(g, m, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, b = 1, rot = null, u = 0, v = 0) {
    queue(g, m, matrix.compose(V(x, y, z), rot ?? identity, V(sx, sy, sz)), b, u, v)
  }
  function rod(a, b, w, m, c = 1, shape = 'reed') {
    queue(shape, m, geom.align(a, b, [w, w]), c)
  }
  function box(x, y, z, w, h, d, m, c = 1, rot = 0) {
    add('beam', m, x, y, z, w, h, d, c, new T.Quaternion().setFromAxisAngle(V(0, 0, 1), rot))
  }
  function grid(nx, ny, fn, m, b = 1) {
    const { geometry } = geom.parametric({
      segments: [nx, ny],
      wrapU: m === ice || m === rock,
      wrapV: m === 20 || m === 26 || m === 27,
      position: fn
    })
    if (m === undefined) return geometry
    if (m < 20) {
      add(geometry, m, 0, 0, 0, 1, 1, 1, b)
      return
    }
    // 吻端到尾柄由引擎沿最近脊柱段连续赋权。胸鳍和尾叶各自刚性附着。
    const fin = m === 26,
      tail = m === 27
    const chain = fin ? joints : joints.slice(0, 9)
    const rig = geom.skin({
      geometry,
      parent: body,
      material: stockMaterial,
      joints: chain,
      ...(fin || tail ? { weights: ([, , z]) => [[tail ? 'spine8' : z < 0 ? 'port' : 'starboard', 1]] } : {})
    })
    skins.push((rotations) => rig.setPose(rotations.slice(0, chain.length)))
    batches.push({ mesh: rig.mesh, m, fallback: new T.Color(b, 0, 0) })
  }
  const wood = 1,
    red = 2,
    gilt = 3,
    tile = 4,
    snow = 5,
    paper = 6,
    silk = 7,
    stone = 8,
    pine = 9,
    rock = 10,
    ice = 11,
    brass = 12
  // 灯笼两端的铜箍与流苏
  function lamp(x, y, z, s) {
    rod([x, y, z], [x, y + 2 * s, z], 0.018 * s, brass)
    add('lamp', silk, x, y, z, 0.318 * s, 0.44 * s, 0.318 * s, 0.8 + r() * 0.4, null, y, s)
    for (let d of [-1, 1]) {
      add('column', brass, x, y + d * 0.45 * s, z, 0.18 * s, 0.085 * s, 0.18 * s)
      add('column', gilt, x, y + d * 0.42 * s, z, 0.195 * s, 0.022 * s, 0.195 * s)
    }
    rod([x, y - 0.48 * s, z], [x, y - 0.79 * s, z], 0.022 * s, gilt)
    add('orb', red, x, y - 0.64 * s, z, 0.056 * s, 0.08 * s, 0.056 * s, 1.43)
    add('column', gilt, x, y - 0.714 * s, z, 0.041 * s, 0.037 * s, 0.041 * s)
    for (let i = 0; i < 17; i++) {
      let a = (tau * i) / 17
      rod(
        [x + 0.022 * s * cos(a), y - 0.73 * s, z + 0.022 * s * sin(a)],
        [x + 0.07 * s * cos(a), y - (1.14 + 0.043 * sin(5 * a)) * s, z + 0.07 * s * sin(a)],
        s * 0.0124,
        red,
        1.23 + 0.56 * sin(a)
      )
    }
  }
  function roof(x, y, z, w, d, h, s, hero = false) {
    const height = (a, t) => y + h * (0.64 * t * t + 0.36 * t) + s * (0.11 * a * a + 1.23 * a ** 6) * (1 - t) ** 2
    for (let side = 0; side < 4; side++) {
      const flip = side % 2,
        l = flip ? d : w,
        ridge = flip ? 0 : w - d
      function pt(a, t, dh = 0, ext = 0) {
        let u = a * (l * (1 - t) + ridge * t + ext),
          v = (flip ? w : d) - t * d + ext
        const b = height(a, t) + dh
        return side === 0
          ? [x + u, b, z + v]
          : side === 1
            ? [x + v, b, z - u]
            : side === 2
              ? [x - u, b, z - v]
              : [x - v, b, z + u]
      }
      const detail = hero && side === 0
      grid(52, 12, (u, t) => pt(u * 2 - 1, t, 0), tile)
      grid(60, 2, (u, t) => pt(u * 2 - 1, 0, -0.19 * s * t), wood)
      function rail(curve, radius, m, steps) {
        const path = Array.from({ length: steps + 1 }, (_, i) => curve(i / steps))
        const profile = Array.from({ length: 12 }, (_, i) => [
          radius * cos((tau * i) / 12),
          radius * sin((tau * i) / 12)
        ])
        // 引擎保留路径的全部折点，避免等距分段和已有点在单精度下重合。
        add(ctx.scene3d.geom.sweep({ path, profile, steps: 1 }).geometry, m)
      }
      for (let a of [-0.16, -0.045]) rail((t) => pt(2 * t - 1, 0, a * s), 0.048 * s, a < -0.1 ? red : gilt, 52)
      const count = Math.ceil((2 * l) / (0.24 * s))
      for (let i = 0; i < count; i++) {
        let a = ((i + 0.5) * 2) / count - 1
        rod(
          pt(a, 0.27, 0.062 * s),
          pt(a, 0, 0.062 * s, 0.11 * s),
          0.107 * s,
          tile,
          0.7 + r() * 0.5,
          detail ? 'column' : 'reed'
        )
        rod(
          pt(a, 0, 0.062 * s, 0.113 * s),
          pt(a, 0, 0.062 * s, 0.139 * s),
          0.082 * s,
          brass,
          0.91,
          detail ? 'column' : 'reed'
        )
        if (detail) {
          rod(pt(a, 0, 0.062 * s, 0.141 * s), pt(a, 0, 0.062 * s, 0.148 * s), 0.018 * s, gilt)
          for (let j = 0; j < 9; j++) {
            let v = (j * tau) / 9
            let [X, Y, Z] = pt(a, 0, 0.062 * s, 0.141 * s)
            add(
              'pebble',
              brass,
              X + 0.052 * cos(v),
              Y + 0.052 * sin(v),
              Z,
              0.014,
              0.021,
              0.012,
              1.95,
              new T.Quaternion().setFromAxisAngle(V(0, 0, 1), v - PI / 2)
            )
          }
          rod(pt(a, 0, -0.22 * s, -0.04 * s), pt(a, 0.31, -0.29 * s), 0.079 * s, red)
        }
      }
      const thick = (a, t) =>
        s *
        (0.413 +
          0.049 * sin(a * 23 + t * 6) +
          0.035 * sin(a * 48 - t * 22) +
          0.015 * sin(a * 165 + t * 27) +
          0.01 * sin(a * 273 + t * 46) +
          0.021 * rand())
      grid(
        detail ? 528 : 166,
        detail ? 64 : 34,
        (u, v) => {
          let a = 2 * u - 1,
            t = max(0, (v - 0.17) / 0.83),
            ang = (min(v / 0.17, 1) * PI) / 2
          return pt(
            a,
            t,
            (0.135 - 0.075 * cos(ang) ** 4 + 0.025 * sin(a * 135) * cos(ang)) * s + thick(a, t) * sin(ang),
            s * (0.176 * cos(ang) + 0.013 * sin(a * 49) + 0.011 * sin(a * 112)) * (1 - t)
          )
        },
        snow
      )
      if (detail) {
        for (let i = 0; i < 49; i++) {
          const start = rand() * 1.94,
            scale = 0.05 + r() ** 2 * 0.29
          for (let j = 0; j < 2 + 4 * r(); j++) {
            const a = start + 0.008 * j,
              sz = scale * (0.26 + 0.8 * r()),
              w = 0.009 + sz * 0.054
            const [X, Y, Z] = pt(a, 0, 0.132 * s, 0.157 * s)
            grid(
              8,
              9,
              (u, v) => {
                const rad = w * (1 - v) ** 0.73 * (1 + 0.18 * cos(25 * v + X) + 0.71 * exp(-v * 12))
                return [X + cos(u * tau) * rad + 0.007 * sin(7 * v), Y - sz * v, Z + sin(u * tau) * rad + 0.012 * v]
              },
              ice,
              0.41 + 0.53 * r()
            )
          }
        }
      }
      rail((t) => pt(1, t, s * 0.45), 0.14 * s, brass, 26)
      rail((t) => pt(1, t, s * 0.58), 0.1 * s, snow, 26)
      for (let i = 0; i < 5; i++) add('orb', gilt, ...pt(1, i * 0.043, 0.75 * s), 0.078 * s, 0.165 * s, 0.078 * s)
      let tip = pt(1, 0, 0.1 * s)
      add('bell', brass, tip[0], tip[1] - 0.84 * s, tip[2], 0.18 * s, 0.22 * s, 0.18 * s)
      rod(tip, [tip[0], tip[1] - 1.14 * s, tip[2]], 0.017 * s, gilt)
    }
    const ll = w - d
    if (ll > 0.01) {
      box(x, y + h + s * 0.53, z, ll * 2 + 0.28 * s, 0.52 * s, 0.38 * s, tile)
      box(x, y + h + s * 0.85, z, ll * 2 + 0.29 * s, 0.17 * s, 0.41 * s, snow)
      for (let sign of [-1, 1])
        for (let i = 0; i < 9; i++) {
          let a = i / 8
          add(
            'pebble',
            brass,
            x + sign * (ll + a * 0.55 * s),
            y + h + s * (0.62 + a * a * 0.91),
            z,
            s * (0.33 - a * 0.23),
            s * 0.26,
            s * (0.33 - a * 0.21)
          )
        }
    }
  }
  function hall(x, y, z, s, hero = false) {
    const X = (a) => x + a * s,
      Y = (a) => y + a * s,
      Z = (a) => z + a * s
    box(x, Y(0.45), z, 16 * s, 0.98 * s, 10 * s, stone)
    box(x, Y(0.92), z, 16.38 * s, 0.18 * s, 10.4 * s, stone, 1.35)
    box(x, Y(2.93), z, 13 * s, 3.9 * s, 6 * s, wood)
    for (let f of [1, -1]) {
      array(6, [X(-5), Y(3.14), Z(3.02 * f)], [s * 2, 0, 0], (cx, cy, cz) => {
        box(cx, cy, cz, s * 1.85, s * 2.39, s * 0.06, paper, 0.78 + r() * 0.48)
        if (f < 0) return
        for (let u = -6; u <= 6; u++)
          box(cx + u * 0.15 * s, cy, cz + 0.06 * s, (u % 3 ? 0.023 : 0.047) * s, 2.58 * s, 0.067 * s, wood)
        for (let v = -6; v <= 6; v++)
          box(cx, cy + v * 0.194 * s, cz + 0.07 * s, 1.86 * s, (v % 4 ? 0.025 : 0.055) * s, 0.058 * s, wood)
        if (hero) {
          for (let u of [-1, 1]) {
            for (let i = -2; i <= 2; i++) {
              let px = cx + 0.45 * u
              for (let q = 0; q < 4; q++) {
                const pt = (k) => [
                  px + 0.145 * cos((k * PI) / 2),
                  cy + i * 0.39 + 0.167 * sin((k * PI) / 2),
                  cz + 0.111
                ]
                rod(pt(q), pt(q + 1), 0.017, wood)
              }
              add('pebble', gilt, px, cy + i * 0.39, cz + 0.114, 0.035, 0.035, 0.019)
            }
          }
        }
        for (let u of [-0.93, 0, 0.93]) {
          box(cx + u * s, Y(2.86), cz + 0.09 * s, 0.084 * s, 3.77 * s, 0.13 * s, red)
          for (let v of [1.35, 1.76, 4.43])
            box(cx + 0.46 * s * Math.sign(u || 1), Y(v), cz + 0.08 * s, 0.87 * s, 0.065 * s, 0.11 * s, gilt, 0.58)
        }
      })
      array(7, [X(-6), Y(2.92), Z(4.23 * f)], [2 * s, 0, 0], (cx, cy, cz, i) => {
        add('column', red, cx, cy, cz, 0.181 * s, 4.15 * s, 0.181 * s, 0.82 + r() * 0.28)
        add('base', stone, cx, Y(1), cz, 0.31 * s, 0.41 * s, 0.31 * s)
        for (let v of [1.42, 1.5, 4.04, 4.18, 4.58]) add('column', gilt, cx, Y(v), cz, 0.19 * s, 0.048 * s, 0.19 * s)
        for (let k = 0; k < 3; k++) {
          box(cx, Y(4.33 + k * 0.21), cz, (0.57 + k * 0.44) * s, 0.155 * s, (0.52 + k * 0.43) * s, k % 2 ? brass : red)
          for (let j of [-1, 1]) {
            box(cx + j * (0.17 + k * 0.18) * s, Y(4.41 + k * 0.21), cz, 0.27 * s, 0.17 * s, (0.21 + k * 0.44) * s, wood)
            box(
              cx + j * (0.36 + k * 0.25) * s,
              Y(4.46 + k * 0.21),
              cz,
              0.23 * s,
              0.093 * s,
              (0.5 + k * 0.41) * s,
              gilt,
              1,
              j * 0.6
            )
          }
        }
        if (i % 2 === 0) lamp(cx, Y(3.69), Z(4.98 * f), s * 1.13)
      })
      for (let [b, h, m] of [
        [4.95, 0.35, wood],
        [4.76, 0.052, gilt],
        [4.66, 0.084, red],
        [4.36, 0.32, brass],
        [4.13, 0.052, gilt]
      ]) {
        box(x, Y(b), Z(f * 4.13), 15 * s, h * s, 0.26 * s, m)
      }
    }
    if (hero) {
      for (const { min: a, max: b } of stage({
        modules: [{ kind: 'stair', params: { steps: 7, run: 0.37, rise: 0.145, width: 5 } }]
      }).boxes) {
        box(0, b[1] / 2, 7.68 - (a[0] + b[0]) / 2, 5, b[1], 0.373, stone)
        box(0, b[1], 7.68 - (a[0] + b[0]) / 2, 5, 0.055, 0.39, snow, 0.91)
      }
      box(0, 4.42, 4.84, 2.46, 0.87, 0.14, wood)
      for (let j of [-1, 1]) {
        box(0, 4.42 + j * 0.387, 4.92, 2.35, 0.032, 0.02, gilt)
        box(j * 1.164, 4.42, 4.92, 0.032, 0.775, 0.02, gilt)
      }
      // 莲瓣和卷云纹
      function line(count, pt, w = 0.012, m = gilt) {
        for (let j = 0; j < count; j++) rod(pt(j / count), pt((j + 1) / count), w, m)
      }
      for (let d of [-1, 1]) {
        line(
          84,
          (t) => [d * (0.28 + t * 0.81), 4.42 + 0.119 * sin(t * tau * 1.33) + 0.043 * cos(3 * t * tau), 4.94],
          0.016
        )
        for (let k = 0; k <= 2; k++)
          for (let l of [-1, 1]) {
            line(
              40,
              (t) => [
                d * (0.463 + k * 0.243 + 0.119 * (1 - t) * cos(t * 8.2)),
                4.42 + l * (0.159 + 0.119 * (1 - t) * sin(t * 8.2)),
                4.94
              ],
              0.0095
            )
          }
        for (let j = 0; j < 2; j++) box(0, 4.42 + d * (0.316 + j * 0.036), 4.941, 2.185, 0.014, 0.014, brass, 2.4)
      }
      for (let k = 0; k < 8; k++) {
        let a = (tau * k) / 8
        line(
          38,
          (t) => {
            let w = 0.064 * sin(t * tau),
              h = 0.145 - 0.137 * cos(t * tau)
            return [w * cos(a) + h * sin(a), 4.42 + h * cos(a) - w * sin(a), 4.954]
          },
          0.0105
        )
      }
      add('orb', gilt, 0, 4.42, 4.96, 0.087, 0.087, 0.026, 1.42)
    }
    roof(x, Y(5.27), z, 8.8 * s, 5.76 * s, 3.04 * s, s, hero)
  }
  hall(0, 0, 0, 1, true)
  hall(0, 5.31, 0, 0.714)
  next('precinct')
  for (let i = 0; i < 5; i++) hall(-6, 3 + i * 3.99, -12, 0.95 - i * 0.095)
  for (let i = 0; i < 7; i++) add('bell', brass, -6, 24 + i * 0.65, -12, 0.78 - i * 0.09, 0.62, 0.78 - i * 0.09)
  for (let j of [-1, 1]) {
    hall(j * 12, -0.41, 10, 0.63)
    hall(j * 15, 0.7, -6, 0.8)
    for (let i = 0; i < 5; i++) {
      let x = j * 3.83,
        z = 8.4 + i * 4.2
      add('base', stone, x, 0, z, 0.48, 0.34, 0.48)
      add('column', stone, x, 0.73, z, 0.167, 1.09, 0.167)
      add('base', stone, x, 1.09, z, 0.41, 0.21, 0.41)
      box(x, 1.55, z, 0.5, 0.52, 0.5, paper)
      for (let a of [-1, 1]) for (let b of [-1, 1]) box(x + a * 0.245, 1.55, z + b * 0.245, 0.056, 0.58, 0.056, wood)
      add('fang', stone, x, 1.97, z, 0.72, 0.45, 0.72)
      add('fang', snow, x, 2.09, z, 0.705, 0.5, 0.705)
      add('pebble', snow, x, 2.26, z, 0.135, 0.2, 0.135)
    }
  }
  // 山门
  for (let j of [-1, 1]) {
    for (let z of [19.8, 22.2]) {
      for (let x of [3.05, 6.2]) {
        add('column', red, x * j, 3, z, 0.32, 6, 0.32)
        add('base', stone, x * j, 0, z, 0.49, 0.69, 0.49)
        for (let y of [0.76, 4.36, 4.59, 5]) add('column', gilt, x * j, y, z, 0.353, 0.085, 0.353)
        for (let i = 0; i < 4; i++)
          box(x * j, 4.95 + i * 0.24, z, 0.88 + i * 0.41, 0.198, 0.86 + i * 0.48, i % 2 ? wood : red)
      }
      box(0, 5.42, z, 14, 0.93, 0.52, red)
      box(0, 4.95, z, 14, 0.14, 0.61, gilt)
    }
    box(j * 4.56, 2.49, 21, 3, 5, 0.37, wood)
    for (let i = 0; i < 9; i++)
      for (let k = 0; k < 5; k++)
        add('pebble', gilt, j * (3.47 + k * 0.55), 0.66 + i * 0.48, 21.21, 0.075, 0.075, 0.075)
    lamp(j * 2.42, 3.69, 23, 1.54)
    box(j * 10, 1.04, 21, 8, 2.4, 0.64, red)
    box(j * 10, 2.36, 21, 8, 0.39, 1.1, snow)
  }
  roof(0, 6, 21, 8.25, 3.7, 2.53, 1)
  next('island')

  // 冰岩的径向断层
  function wave(x, z) {
    return (
      0.44 * sin(x * 1.08 + sin(z * 1.46)) +
      0.32 * sin(0.76 * z + x * 0.44) +
      0.18 * sin(z * 3.2 - x * 3.93) +
      0.11 * sin(z * 7.91 + x * 9.23) +
      0.04 * sin(z * 20.3 + x * 17)
    )
  }
  const { terrain } = ctx.scene3d.buildScene(
    {
      terrain: {
        size: [240, 240],
        segments: 192,
        heightScale: 3,
        seed: 764,
        colorBand: { low: 'color.surface', mid: 'color.muted', high: 'color.text' }
      },
      sky: { kind: 'gradient', zenith: 'color.surface', horizon: 'color.muted', sun: { elevation: 32, azimuth: 40 } },
      water: null,
      lights: [],
      entities: [],
      camera: {
        type: 'path',
        points: [
          [0, 4, 5],
          [0, 4, 5.1]
        ],
        lookAt: [0, 0, 0]
      },
      timeline: { durationFrames: ctx.frames }
    },
    { clock: ctx.clock }
  )
  function ground(x, z) {
    const edge = smooth((Math.hypot(x, z * 0.72) - 7) / 12) * smooth((abs(x) - 3) / 5)
    return 0.078 + (0.03 + edge) * terrain.heightAt(x, z) + smooth((-z - 5) / 10) * 3
  }
  // 散布只需要支承面的形状，避开中心退化三角形和渲染用的高频细分。
  function scatter(id, count, seed, fn) {
    const proxy = new T.Mesh(grid(128, 48, fn), stockMaterial)
    ctx.scene.add(proxy)
    try {
      const surface = geom
        .deformation([{ surfaceId: id, mesh: proxy }], { record: id, units: 'm', archive: false })
        .at({ sourceSeconds: 0 })
      return geom
        .scatterArea({ surface, count, seed, revision: id, seconds: 0 })
        .at(surface)
        .map((p) => p.root)
    } finally {
      ctx.scene.remove(proxy)
      proxy.geometry.dispose()
    }
  }
  function crag(a, h) {
    let u = cos(a),
      v = sin(a),
      f = smooth(h / 28),
      q = smooth(h / 56)
    let c =
      wave(u * 3 + h * 0.019, v * 3 + 1) +
      0.42 * wave(u * 12 + h * 0.052, v * 12 - h * 0.021) +
      0.18 * wave(u * 34, v * 34 + h * 0.16)
    let b = wave(u * 28 + h * 0.022, v * 28) + 0.31 * wave(u * 14 + h * 0.32, v * 14 + h * 0.61)
    let rad = 19 + h * 0.36 + (0.75 + f * 7.6) * c + (f * 2.31 + 0.42) * b
    rad += smooth(h / 13) * (6.3 * sin(4 * a + h * 0.071) + 2.2 * wave(6 * u + h * 0.082, 6 * v))
    rad += smooth((h - 20) / 25) * (11 + 4.2 * cos(7 * a))
    let x = rad * u * (1 + q * 0.68) - q * 11,
      z = rad * v * (1.5 - q * 0.86)
    const taper = smooth((h - 28) / 32)
    return [x * (1 - 0.22 * taper), ground(x, z) - h - 6 * taper, z * (1 - 0.73 * taper)]
  }
  grid(
    1050,
    362,
    (u, v) => {
      const a = tau * u,
        H = max(0, v - 0.22) * 84
      let [x, y, z] = crag(a, H)
      if (v < 0.22) {
        x *= v / 0.22
        z *= v / 0.22
        y = ground(x, z)
      }
      return [x, y, z]
    },
    rock
  )
  // 低矮的碎岩沿鲸体截面收束，打破山脚的平整轮廓。
  for (const [x, y, z] of scatter('saddle', 330, 799, (u, v) => {
    const x = u * 142 - 80,
      z = v * 41 - 20.5
    return [x, -91 + (42 - 0.0021 * x * x) * sqrt(1 - (z / 34) ** 2), z]
  })) {
    const sy = 1 + r() ** 3 * 8
    add(
      'pebble',
      rock,
      x,
      y - 1.15,
      z,
      sy * (1 + r()),
      sy,
      sy * 0.68,
      0.9,
      new T.Quaternion().setFromAxisAngle(V(0, 0, 1), rand() * 0.75)
    )
  }
  for (const [x, y, z] of scatter('cliffs', 946, 541, (u, v) => crag(tau * u, 1 + 45 * v))) {
    const s = 0.1 + r() ** 3 * 1.01
    add(
      'pebble',
      rock,
      x,
      y - 0.26,
      z,
      s * (0.55 + r()),
      s * (1.3 + r() * 3),
      s * (0.75 + r()),
      0.74 + r() * 0.45,
      new T.Quaternion().setFromAxisAngle(V(0, 0, 1), rand() * 0.48)
    )
  }
  for (let j = 0; j < 21; j++)
    for (let i = -2; i <= 2; i++) {
      let x = i * 0.83,
        z = 8.1 + j * 0.938
      box(x, 0.084 + rand() * 0.018, z, 0.798, 0.099, 0.909, stone, 0.75 + r() * 0.4)
    }
  next('grove')
  function tree(x, y, z, h, dense) {
    const layers = dense ? 29 : 13,
      branches = dense ? 9 : 6
    add('fang', wood, x, y + h * 0.47, z, 0.033 * h, h, 0.033 * h)
    for (let i = 0; i < layers; i++) {
      let v = (i + 0.23 * r()) / layers,
        f = 1 - v
      for (let j = 0; j < branches; j++) {
        let a = ((j + r() * 0.6 + i * 0.618) * tau) / branches,
          w = (0.133 + 0.134 * r()) * h * (0.093 + f ** 0.72),
          dx = cos(a) * w,
          dz = sin(a) * w
        let b = y + h * (0.124 + 0.88 * v) + w * rand() * 0.33
        const end = [x + dx, b + w * (0.26 + rand() * 0.36), z + dz]
        rod([x, b, z], end, w * 0.193, pine, 0.45 + r(), 'fang')
        if (r() < 0.75)
          rod(
            [x + dx * 0.16, b + w * 0.115, z + dz * 0.16],
            [end[0], end[1] + w * 0.052, end[2]],
            w * 0.146,
            14,
            (0.25 + 0.49 * r()) * (0.63 + 0.6 * v),
            'fang'
          )
        if (dense)
          for (let k = 0; k < 6; k++) {
            let q = 0.27 + k * 0.119,
              t = rand() * 0.36 * (1.4 - q),
              e = [x + dx * q + dz * t, b + w * (q * 0.21 + 0.13 + r() * 0.16), z + dz * q - dx * t]
            rod([x + dx * q * 0.8, b + w * q * 0.13, z + dz * q * 0.8], e, w * 0.092, pine, 0.72, 'fang')
            if (r() < 0.66) add('pebble', 14, ...e, w * 0.094, w * 0.072, w * 0.085, 0.46 + r() * 0.32)
          }
      }
    }
  }
  for (let j of [-1, 1])
    for (let [x, z, h] of [
      [7.1, 7.55, 8.8],
      [9, 15, 10],
      [6.65, 18.2, 7],
      [8.8, 24, 7.8],
      [5.7, 25.7, 4.9],
      [12, -13, 20]
    ]) {
      tree(j * x, ground(x * j, z), z, h * (1 + rand() * 0.39), true)
    }
  for (const [x, y, z] of scatter('pines', 156, 98, (u, v) => crag(tau * u, 0.6 + 40 * v))) {
    if (abs(x) > 6 || y < -7) tree(x, y - 1.25, z, 1.55 + 4.6 * r(), false)
  }
  for (const [x, y, z] of scatter('grove', 132, 314, (u, v) => {
    const x = cos(u * tau) * (14 + 4 * v),
      z = sin(u * tau) * (22 + 5 * v)
    return [x, ground(x, z), z]
  })) {
    if (abs(x) > 5 || z < 0) tree(x, y - 0.41, z, 3 + r() ** 2 * 9, false)
  }
  next('leviathan')
  // 吻部、胸腔、尾柄截面。角度 0 是背部，沿胸腹延伸喉褶。
  const profile = [
    [-181, -91, 0.1, 0.1],
    [-180, -91, 4, 9],
    [-175, -91, 10, 19],
    [-162, -93, 18, 29],
    [-140, -95, 26, 35.8],
    [-113, -94, 34, 38],
    [-90, -92, 39, 40],
    [-46, -90, 44, 41],
    [0, -90, 42, 37],
    [47, -91, 34, 28],
    [89, -92, 23, 17],
    [124, -90, 14, 9],
    [153, -89, 7, 5],
    [166, -88, 5, 7],
    [177, -88, 1, 4],
    [180, -88, 0.1, 0.1]
  ]
  function section(x) {
    let i = 1
    while (i < profile.length - 1 && x > profile[i][0]) i++
    let a = profile[i - 1],
      b = profile[i],
      w = b[0] - a[0],
      t = (x - a[0]) / w,
      l = profile[max(0, i - 2)],
      h = profile[min(i + 1, profile.length - 1)]
    return a.map(
      (v, j) =>
        v +
        (b[j] - v) * smooth(t) +
        w * t * (1 - t) * (((1 - t) * (b[j] - l[j])) / (b[0] - l[0]) - (t * (h[j] - v)) / (h[0] - a[0]))
    )
  }
  function skin(x, a, e = 0) {
    const [, cy, ry, rz] = section(x),
      k = cos(a)
    let y = cy + ry * k,
      z = rz * sin(a)
    let scale = smooth((-x - 66) / 37),
      lip = 1.58 + 0.145 * sin((x + 176) * 0.05)
    const fold = exp(-(((abs(a) - lip) * 22) ** 2)) * scale
    y += scale * max(0, k) * min(1, ry / 10) * (-5 + 2.6 * cos(a * 2))
    const g = smooth((abs(a) - 1.71) * 5) * smooth((53 - x) / 74) * smooth((x + 180) / 26)
    let offset = e + g * (0.198 * sin(a * 106) + 0.082 * sin(a * 212)) - 0.88 * fold
    return [x, y + offset * k, z + offset * sin(a)]
  }
  grid(440, 448, (u, v) => skin(-0.5 - 180.5 * cos(u * PI), tau * (v - 0.5)), 20)
  for (let side of [-1, 1]) {
    for (let i = 0; i < 160; i++) {
      const pos = (j) => {
        let x = -180.5 + (j / 160) * 102
        return skin(x, side * (1.58 + 0.145 * sin((x + 176) * 0.05)), 0.89)
      }
      rod(pos(i), pos(i + 1), 0.44, 21)
    }
    const eye = skin(-87, side * 1.756, 0.1)
    for (let [u, v, w, m, z] of [
      [5.7, 2.62, 1, 22, -0.23],
      [3.28, 1.48, 1.11, 21, 0.34],
      [1.68, 1.32, 1.01, 23, 0.68],
      [1.04, 1.08, 0.83, 21, 0.96],
      [0.32, 0.18, 0.28, 24, 1.69]
    ]) {
      add('orb', m, eye[0] - (m === 24 ? 0.8 : 0), eye[1] + (m === 24 ? 0.49 : 0), eye[2] + side * z, u, v, w)
    }
    for (let k = 0; k < 4; k++)
      for (let j = 0; j < 38; j++) {
        const crease = (u) => {
          let a = (u / 38 - 0.5) * 2
          return [
            eye[0] + a * (5.1 + k * 0.95),
            eye[1] + (k % 2 ? -1 : 1) * (0.15 + 1.44 * (1 - a * a) + 0.47 * k) + a * 0.47,
            eye[2] + side * (0.6 - 0.08 * k - a * a * 0.52)
          ]
        }
        rod(crease(j), crease(j + 1), 0.46 - 0.067 * k, 22, 0.86)
      }
    for (let i = 0; i < 300; i++) {
      let x = -178 + r() ** 1.27 * 62,
        a = (0.25 + floor(r() * 4) * 0.358 + rand() * 0.158) * side
      let s = 0.24 + r() ** 3 * 0.72
      add('pebble', i % 11 === 0 ? 25 : 20, ...skin(x, a, -0.26), s * 1.62, s * 0.88, s * 1.08, 0.8 + r() * 0.22)
    }
    // 长胸鳍，前缘不规则瘤突
    grid(
      157,
      56,
      (u, v) => {
        const a = tau * v,
          f = sin(PI * pow(u, 0.81)) ** 0.52,
          b = 19 * f * (1 - 0.4 * u) + 4 * (1 - u) ** 5
        const x = -66 + u * 61 + u * u * 27 - b * cos(a) - pow(0.5 + 0.5 * cos(84 * u), 3) * max(0, cos(a)) * 2 * f
        return [
          x,
          -102 - 86 * u + 17 * u * u + sin(a) * 6 * f + cos(a) * f * 3,
          side * (27 + 104 * u - 39 * u * u + sin(a) * f * 3 + cos(a) * f * 3)
        ]
      },
      26
    )
    // 鲸尾双叶，后缘中线有缺刻
    grid(
      110,
      54,
      (u, v) => {
        const a = tau * v,
          f = (1 - u) ** 0.58,
          w = (15.8 + 8 * sin(PI * u)) * f
        return [
          168 + u ** 1.67 * 40 + w * cos(a) + 4 * smooth(u * 10),
          -88 + 6 * f * sin(a) + 14 * u * u - 3 * cos(a) * f,
          side * (u * 75)
        ]
      },
      27
    )
  }
  next('end')
  return {
    scene,
    body,
    batches,
    pose(rotations) {
      for (const apply of skins) apply(rotations)
    }
  }
}
