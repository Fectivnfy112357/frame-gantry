import { tooling } from './parts.ts'
import times from './timing.ts'
import { vert, metal } from './studio.ts'
import { gate, sm, scene, camera, lift, beat } from './score.mjs'
import { branding, lettering } from './type.ts'
import { ambience, waves } from './field.ts'
async function speaker(T, parent, shared, white, tools, shell) {
  const root = new T.Group()
  parent.add(root)
  const group = () => {
    const g = new T.Group()
    root.add(g)
    return g
  }
  const lid = group(),
    chassis = group(),
    driver = group(),
    woofer = group(),
    coil = group(),
    body = group()
  const outer = new T.Group()
  shell.add(outer)
  const jobs = []
  let decal
  const recipes = {
    1: white ? 'silver' : 'graphite',
    3: 'chamfer',
    4: 'frame',
    5: 'rubber',
    6: white ? 'satin' : 'groove',
    9: 'knurl',
    10: 'copper',
    12: 'core',
    13: 'amber',
    14: 'suspension',
    16: 'ink'
  }
  function place(g, code, mesh) {
    if (code === 1) {
      outer.add(mesh)
      if (g === body) {
        const print = mesh.clone(false)
        print.material = mat(1)
        Object.assign(print.material, {
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1
        })
        decal = print
        body.add(print)
      }
    } else g.add(mesh)
    if (recipes[code])
      jobs.push(
        tools.finish(mesh, recipes[code]).then((m) => {
          if (code === 10) m.emissive.setRGB(0.045, 0.008, 0.001)
          if (code === 13) m.emissive.setRGB(0.43, 0.06, 0.002)
        })
      )
    else mesh.material = mat(code)
    return mesh
  }
  const pearl = { value: white }
  const mats = new Map()
  function mat(code) {
    if (!mats.has(code))
      mats.set(
        code,
        new T.ShaderMaterial({
          vertexShader: vert,
          fragmentShader: metal,
          side: T.DoubleSide,
          uniforms: { ...shared, part: { value: code }, pearl }
        })
      )
    return mats.get(code)
  }
  const lathe = (g, code, profile) => place(g, code, tools.spin(profile))
  const band = (g, code, r, y, h, rad = 0.006, depth = 0.05) => place(g, code, tools.round(r, y, h, rad, depth))
  function tor(g, code, r, y, v, w = v) {
    return place(
      g,
      code,
      tools.spin(
        Array.from({ length: 24 }, (_, k) => [
          r + v * Math.cos((k * Math.PI) / 12),
          y + w * Math.sin((k * Math.PI) / 12)
        ]),
        true
      )
    )
  }
  // 弧面网罩与内嵌式旋钮
  lathe(lid, 2, [
    [0.423, 0.527],
    [0.427, 0.553],
    [0.45, 0.554],
    [0.52, 0.553],
    [0.72, 0.549],
    [1, 0.54],
    [1.24, 0.527],
    [1.4, 0.511],
    [1.49, 0.497],
    [1.55, 0.481],
    [1.577, 0.469],
    [1.585, 0.461]
  ])
  const bezel = lathe(lid, 1, [
    [1.585, 0.461],
    [1.606, 0.45],
    [1.619, 0.435],
    [1.624, 0.42],
    [1.624, 0.411],
    [1.62, 0.407],
    [1.59, 0.405]
  ])
  band(lid, 3, 1.618, 0.402, 0.009)
  band(lid, 4, 1.583, 0.394, 0.019, 0.004, 1.581)
  band(lid, 5, 0.467, 0.533, 0.043, 0.004, 0.465)
  tor(lid, 3, 0.447, 0.554, 0.006)
  band(lid, 5, 0.42, 0.579, 0.073, 0.006)
  const knurl = tools.plate(0.011, 0.066, 0.009, 0.0025)
  knurl.position.set(0, 0.579, 0.417)
  place(lid, 9, tools.array(knurl, 'knurl-' + white, 128))
  tor(lid, 3, 0.411, 0.613, 0.006)
  lathe(lid, 8, [
    [0.0001, 0.618],
    [0.399, 0.618],
    [0.405, 0.617],
    [0.408, 0.616]
  ])
  // 周向灯带与音箱壳体
  band(body, 5, 1.57, 0.37, 0.05, 0.009)
  band(body, 7, 1.586, 0.376, 0.024, 0.009)
  const housing = lathe(body, 1, [
    [1.58, 0.348],
    [1.618, 0.347],
    [1.638, 0.341],
    [1.648, 0.33],
    [1.651, 0.315],
    [1.651, -0.098],
    [1.647, -0.124],
    [1.631, -0.147],
    [1.6, -0.158],
    [1.535, -0.164]
  ])
  band(body, 3, 1.621, 0.346, 0.009, 0.003, 0.034)
  band(body, 5, 1.382, -0.31, 0.34, 0.025)
  lathe(body, 5, [
    [1.511, -0.155],
    [1.521, -0.205],
    [1.511, -0.283],
    [1.488, -0.36],
    [1.446, -0.425],
    [1.394, -0.475]
  ])
  const fin = tools.flute()
  place(body, 6, tools.array(fin, 'cooling-' + white, 180))
  band(body, 3, 1.562, -0.174, 0.009, 0.003)
  lathe(body, 4, [
    [1.49, -0.412],
    [1.465, -0.468],
    [1.436, -0.51],
    [1.39, -0.55],
    [1.34, -0.564],
    [1, -0.575],
    [0.001, -0.575]
  ])
  band(body, 5, 1.25, -0.572, 0.068, 0.026, 0.17)
  band(body, 4, 1.568, 0.319, 0.049, 0.008, 0.72)
  band(body, 5, 1.33, 0.344, 0.047, 0.005, 1.329)
  band(body, 4, 1.24, 0.36, 0.03, 0.008, 0.22)
  tor(body, 3, 1.228, 0.373, 0.005)
  band(body, 4, 0.692, 0.367, 0.035, 0.008, 0.69)
  tor(body, 5, 0.645, 0.384, 0.012)
  tor(body, 3, 0.47, 0.384, 0.006)
  band(body, 5, 0.462, 0.375, 0.025, 0.005, 0.461)
  // 磁路、支架、铜线圈与振膜，拆解时分别沿轴移动
  band(chassis, 4, 1.4, 0.37, 0.07, 0.012, 0.29)
  tor(chassis, 3, 1.378, 0.405, 0.006)
  band(chassis, 4, 0.77, 0.18, 0.24, 0.02, 0.765)
  tor(chassis, 3, 0.765, 0.279, 0.008)
  tor(chassis, 13, 0.765, 0.255, 0.006)
  tor(chassis, 5, 0.773, 0.189, 0.009)
  band(chassis, 3, 0.676, 0.302, 0.018, 0.004, 0.046)
  band(chassis, 3, 0.766, 0.14, 0.018)
  band(chassis, 12, 0.618, 0.316, 0.068, 0.008, 0.18)
  const bolt = tools.button(0.034, 0.022, 32)
  bolt.position.set(0, 0.414, 1.295)
  const head = tools.button(0.021, 0.006, 6)
  head.position.set(0, 0.426, 1.295)
  const fork = tools.plate(0.096, 0.052, 0.576, 0.006)
  fork.rotation.x = -0.28
  fork.position.set(0, 0.2 - 0.288 * Math.sin(0.28), 0.984 - 0.288 * Math.cos(0.28))
  for (const [id, src, code] of [
    ['bolt', bolt, 3],
    ['socket', head, 5],
    ['rib', fork, 4]
  ]) {
    place(chassis, code, tools.array(src, id + '-' + white))
  }
  band(coil, 10, 0.61, 0.26, 0.31, 0.011, 0.058)
  const wire = tools.spin(
    Array.from({ length: 12 }, (_, k) => [
      0.609 + 0.0065 * Math.cos((k * Math.PI) / 6),
      0.112 + 0.0074 * Math.sin((k * Math.PI) / 6)
    ]),
    true,
    [],
    [],
    192
  )
  place(coil, 10, tools.array(wire, 'copper-' + white, 21, 0.0146))
  const slit = tools.plate(0.036, 0.011, 0.13, 0.002)
  slit.position.set(0, 0.349, 0.464)
  place(chassis, 4, tools.array(slit, 'slots-' + white, 32))
  band(coil, 4, 0.635, 0.416, 0.029, 0.008, 0.106)
  tor(coil, 3, 0.617, 0.391, 0.007)
  tor(coil, 4, 0.616, 0.128, 0.006)
  tor(coil, 3, 0.597, 0.101, 0.011)
  band(driver, 5, 1.391, 0.385, 0.043, 0.01, 0.21)
  tor(driver, 3, 1.37, 0.401, 0.009)
  tor(driver, 14, 1.228, 0.409, 0.12, 0.081)
  tor(driver, 5, 1.1, 0.418, 0.022)
  lathe(woofer, 11, [
    [1.119, 0.416],
    [1.024, 0.404],
    [0.826, 0.37],
    [0.584, 0.306],
    [0.48, 0.292],
    [0.001, 0.292]
  ])
  tor(woofer, 13, 0.536, 0.314, 0.012)
  lathe(woofer, 4, [
    [0.531, 0.317],
    [0.471, 0.367],
    [0.363, 0.414],
    [0.234, 0.45],
    [0.149, 0.463],
    [0.001, 0.471]
  ])
  // 平齐触控键
  for (let j = -1; j < 2; j++) {
    const ang = 0.82 + j * 0.144
    const pad = new T.Group()
    body.add(pad)
    pad.rotation.y = ang
    const face = place(pad, 5, tools.button(0.091, 0.013))
    face.position.set(0, 0.078, 1.649)
    face.rotation.x = Math.PI / 2
    const key = place(pad, 4, tools.button(0.085, 0.013))
    key.position.set(0, 0.078, 1.655)
    key.rotation.x = Math.PI / 2
    const line = (x, y, w, h) => {
      const m = place(pad, 16, tools.plate(w, h, 0.003))
      m.position.set(x, 0.078 + y, 1.6615)
    }
    if (j === 0) {
      line(-0.015, 0, 0.01, 0.059)
      line(0.015, 0, 0.01, 0.059)
    } else {
      line(0, 0, 0.066, 0.009)
      if (j === 1) line(0, 0, 0.009, 0.066)
    }
  }
  await Promise.all(jobs)
  function tick(t, H) {
    const { i, u, x, e } = scene(t)
    root.visible = i !== 6 && (white === 0 ? i < 7 || i === 8 : i >= 7)
    outer.visible = root.visible
    if (!root.visible) return
    // 顶视微距构图不含侧壁铭牌。剔除画外透明叠层，避免阻断原生不透明曝光。
    decal.visible = i !== 1
    lid.position.y = H
    chassis.position.y = H * 0.21
    driver.position.y = H * 0.56
    woofer.position.y = H * 0.56 + beat(t) * 0.092 * sm(H)
    coil.position.y = H * 0.405
    body.position.y = -H * 0.438
    chassis.visible = driver.visible = woofer.visible = coil.visible = H > 0.025
    root.position.set(0, 0, 0)
    root.rotation.set(0, 0, 0)
    root.scale.setScalar(1)
    if (i === 1) root.rotation.y = 0.4 - 0.65 * x
    if (i === 2) {
      root.rotation.z = 0.4 - 0.56 * e
      root.rotation.x = 0.3 - 0.22 * x
      root.rotation.y = -0.3 + 0.4 * e
      root.position.y = 0.08 * Math.sin(5 * u)
    }
    if (i === 3 || i === 4) {
      root.rotation.y = -0.37 + t * 0.28
      root.rotation.z = i === 3 ? -0.13 * (1 - e) : 0
    }
    if (i === 5) {
      root.rotation.y = 0.32 - 0.66 * x
      root.rotation.z = -0.19 * gate(u, 0.19, 0.9)
    }
    if (i === 7) root.rotation.y = -0.83 + 0.91 * x
    if (i === 8) {
      root.position.set(
        white === 1 ? 1.56 : -1.56,
        white === 1 ? 0.14 * (1 - e) : 0.46 * (1 - e),
        white === 1 ? 0.59 : -0.53
      )
      root.rotation.set(0, white === 1 ? -0.16 + 0.26 * x : 0.63 - 0.78 * x, 0)
    }
    if (i === 9) root.rotation.y = -0.24 + 0.27 * e
    outer.position.copy(root.position)
    outer.quaternion.copy(root.quaternion)
    bezel.position.y = H
    housing.position.y = body.position.y
  }
  return tick
}
export default {
  async mount(el, ctx) {
    const T = ctx.three
    const keys = [...times, times[times.length - 1]]
      .map((t, frame) => ({ frame, position: [0, lift(t), 0] }))
      .filter(
        (s, i, all) =>
          !i ||
          i === all.length - 1 ||
          s.position[1] !== all[i - 1].position[1] ||
          s.position[1] !== all[i + 1].position[1]
      )
    ctx.world.motion('lift', { partId: 'cap', keys })
    ctx.world.bind('assembly')
    const lens = new T.Group()
    ctx.scene.add(lens)
    ctx.scene3d.bindings.point('detail', lens)
    const aim = new T.Group()
    ctx.scene.add(aim)
    ctx.scene3d.bindings.point('target', aim)
    const shared = {
      time: { value: 0 },
      open: { value: 0 },
      energy: { value: 0 },
      level: { value: 0 },
      shine: { value: 0 },
      label: { value: branding(T) }
    }
    await ctx.environment(ctx.asset('softbox.hdr'))
    const tools = tooling(ctx),
      shell = new T.Group()
    ctx.scene.add(shell)
    ctx.scene3d.bindings.point('shell', shell)
    const dark = await speaker(T, ctx.scene, shared, 0, tools, shell)
    const light = await speaker(T, ctx.scene, shared, 1, tools, shell)
    const sky = ambience(T, ctx.scene, shared),
      wire = waves(T, ctx.scene, shared),
      title = lettering(T, ctx.scene)
    el.tick = (t, H) => {
      const { i, x } = scene(t),
        c = camera(t)
      aim.position.set(c[5], c[6], c[7])
      lens.position.copy(aim.position)
      if (i === 0 || i === 7) lens.position.z = 1.64
      if (i === 1) lens.position.set(0, 0.61, 0)
      if (i === 4) lens.position.set(0.25, 0.995, 0.42)
      shared.time.value = t
      shared.open.value = H
      shared.energy.value = 0.98 * gate(t, 0.83, 1.1) + 0.18 * beat(t)
      shared.level.value = 0.12 + 0.57 * gate(t, 3.25, 5.64) + 0.02 * beat(t)
      shared.shine.value = [
        -1.7 + 3 * x,
        -0.74 + 1.6 * x,
        -1.16 + 2.29 * x,
        0.7 - 0.91 * x,
        1.6 - 2.2 * x,
        -0.32 + 1.52 * x,
        0,
        -1.1 + 2.45 * x,
        1.0 - 1.72 * x,
        -0.52 + 0.82 * x
      ][i]
      ctx.scene.environmentRotation.y = shared.shine.value + (i === 7 ? 1.06 : i === 0 ? -0.74 : 0)
      ctx.scene.environmentIntensity =
        i === 0 ? 0.04 + 0.8 * gate(t, 0.1, 1.55) : i === 3 || i === 4 ? 0.54 : i === 2 ? 0.57 : 0.85
      dark(t, H)
      light(t, H)
      sky(t)
      wire(t)
      title(t)
    }
  },
  drawAt({ el, world, clock }) {
    const [state] = world.read('assembly')
    const f = clock.localFrame,
      k = Math.floor(f)
    const t = times[k] + (f - k) * ((times[k + 1] ?? times[k] + 1 / clock.fps) - times[k])
    el.tick(t, state.position[1])
  }
}
