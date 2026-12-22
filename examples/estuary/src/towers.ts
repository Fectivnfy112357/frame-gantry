import { districts } from './districts.mjs'
export function towers({
  put,
  wall,
  box,
  round,
  sign,
  light,
  antenna,
  beam,
  steel,
  iron,
  silver,
  ice,
  white,
  gold,
  red,
  pink,
  glare
}) {
  const pi = Math.PI
  const green = [0.045, 2.62, 0.82],
    violet = [0.64, 0.084, 3.4],
    blue = [0.025, 0.38, 3.4],
    ember = [3.7, 0.24, 0.021]
  const palette = [green, violet, blue, ember, red, pink, gold, ice, ice, ice, white]
  for (const site of districts()) {
    const { x, z, kind } = site
    let { seed } = site
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const pick = (xs) => xs[Math.floor(r() * xs.length)]
    const close = Math.abs(x) < 735 && z > -1780 && z < 3050
    const far = Math.abs(x) > 1530 || z < -2260 || z > 3020
    const axis = Math.abs(x) < 70
    const high = Math.hypot(Math.abs(x) - 410, z + 1260) < 470
    const nearPort = z < 490 && z > 240 && axis
    const w = axis ? 58 : 64 + r() * 23,
      d = 55 + r() * 27
    const c = pick([iron, steel, steel, silver, [0.45, 0.23, 0.14], [0.055, 0.077, 0.1]])
    const rgb = pick(palette),
      accent = r() < 0.47 ? rgb : pick([white, ice, ember])
    const s = pick([-1, 1])
    const f = kind === 'block'
    let h = (f ? 45 + 95 * r() : 87 + 330 * r() ** 1.65) * (0.57 + 0.43 * Math.cos(0.006 * x + 0.003 * z) ** 2)
    if (high) h += f ? 31 : 142 + 238 * r()
    if (axis && z < 1700 && !f) h = 145 + r() * 222
    if (z > 1660 && z < 3040 && Math.abs(x) < 225) h = Math.min(h, Math.max(44, (z - 1700) * 0.204 + 37))
    if (nearPort) h = 48
    // 入口与港口的导航塔采用独立剪影，留出中线供摄影机掠过。
    if (kind === 'beacon') {
      const port = z < 0
      h = port ? (x > 0 ? 526 : 415) : z === 2312.5 ? 471 : z === 2062.5 ? 393 : z === 1937.5 ? 267 : 183
      const key = x < 0 ? ember : ice
      const u = Math.sign(x)
      const span = axis ? 70 : 96
      const v = x - u * span * 0.18
      wall(x, h * 0.15, z, span, h * 0.3, 94, steel)
      put('cladding', x, h * 0.534, z, span * 0.94, h * 0.994, 72, iron, 1, 0, 0, 0, r())
      wall(x + u * span * 0.29, h * 0.56, z, span * 0.32, h * 1.12, 81, steel, 0)
      for (let j = 0; j < 7; j++) {
        const xi = x + u * (0.155 + j * 0.048) * span
        const top = h * (1.17 - 0.009 * j)
        box(xi, top * 0.57, z + 41, span * 0.041, top * 0.86, 6, iron)
        light(xi, top * 0.85, z + 44.2, span * 0.021, top * 0.29, 0.56, j % 3 ? key : white)
        if (j % 2) antenna(xi, top, z, 31 + r() * 44)
      }
      const sw = span * 0.519,
        sh = h * 0.51
      sign(
        v,
        h * 0.67,
        z + 39,
        sw,
        sh,
        port ? (x > 0 ? 22 : 17) : z === 2312.5 ? 19 : z === 1937.5 ? 29 : z === 2062.5 ? 16 : 21,
        0,
        2.63
      )
      sign(
        x - u * span * 0.51,
        h * 0.61,
        z,
        48,
        h * 0.49,
        z === 1812.5 ? 26 : port ? 27 : z === 1937.5 ? 20 : 23,
        (-u * pi) / 2,
        3.1
      )
      glare(v, h * 0.67, z + 41, sw * 2.5, sh * 1.6, key, 0.21)
      for (let j = 0; j < 6; j++) {
        const y = h * (0.1 + 0.042 * j)
        box(x, y, z, span * 1.04, 6, 92, iron)
        light(x, y + 3.2, z + 46, span * 0.85, j % 3 ? 1 : 2.7, 0.62, j % 2 ? key : white)
        for (let k = 0; k < 8; k++) box(x + span * (k / 8 - 0.44), y, z + 46, span * 0.094, 5, 2, steel)
      }
      for (const signSide of [-1, 1]) {
        const xx = v + sw * 0.51 * signSide
        box(xx, h * 0.67, z + 38, 1.44, h * 0.55, 9, iron)
        for (let j = 0; j < 19; j++) box(xx, h * (0.4 + j * 0.03), z + 43, 3, 1.53, 3.12, steel)
      }
      continue
    }
    const a = z + d / 2
    const side = x + Math.sign(-x) * w * 0.5
    const base = axis ? 85 : 104
    const depth = nearPort ? 51 : 104
    wall(x, h * 0.1, z, base, h * 0.2, depth, steel, 1)
    if (f) {
      wall(x, h * 0.55, z, w * 0.91, h * 0.9, d, c)
      box(x, h, z, w * 0.72, h * 0.075, d * 0.74, steel)
      if (!far)
        for (let k = 0; k < 4; k++)
          box(x + (r() - 0.5) * w * 0.64, h * 1.04, z + (r() - 0.5) * d * 0.64, 8, r() * 9 + 2, 10, iron)
      continue
    }
    // 轮廓由承重核心、悬挑体、塔冠和设备层组合。灯带随实际构件改变方向。
    const o = h * (0.52 + 0.24 * r())
    const shaft = (u, v, l, b, t, m, finish = c, role = 1) =>
      wall(x + w * u, (h * (l + b)) / 2, z + d * v, w * t, h * (b - l), d * m, finish, role)
    const edge = (u, l, b, width, col, off = 0) =>
      light(x + w * u, (h * (l + b)) / 2, a + off, width, h * (b - l), 0.95, col)
    if (kind === 'orbit' || kind === 'drum') {
      const orbit = kind === 'orbit'
      wall(x, h * 0.5, z, w * 0.76, h, d * 0.76, c, 1, 'tube')
      round(x, h, z, w * 0.53, h * 0.17, d * 0.53, iron)
      const count = orbit ? 2 : 5
      for (let k = 0; k < count; k++) {
        const y = h * (orbit ? 0.74 + k * 0.18 : 0.35 + k * 0.14)
        const size = orbit ? 1.18 : 0.99
        round(x, y, z, w * size, h * (orbit ? 0.125 : 0.086), d * size, steel, 1)
        round(x, y + h * 0.038, z, w * size + 0.65, h * (0.003 + r() * 0.011), d * size + 0.65, k % 2 ? accent : rgb, 2)
      }
      if (close && orbit) {
        for (const mul of [0.67, 0.71]) put('wire', x, h * 0.86, z, w * mul, w * mul, w * mul, rgb, 2, 0, 0, 1.16)
      }
      shaft(-0.29, -0.06, 0, 1.12, 0.18, 0.51, iron, 0)
      edge(-0.29, 0.67, 1.12, 1.4, rgb, -d * 0.26)
    } else if (kind === 'gateway' || kind === 'fork') {
      const arch = kind === 'gateway'
      for (const j of [-1, 1]) {
        shaft(0.32 * j, 0, 0, j === s ? 1.12 : 1, 0.32, 0.87, c)
        edge(0.18 * j, 0.38, j === s ? 1.1 : 0.97, 2.3, rgb, -d * 0.056)
      }
      shaft(0, 0, 0.22, arch ? 0.46 : 0.66, 0.78, 0.76, iron, 0)
      shaft(0, 0, arch ? 0.79 : 0.54, arch ? 0.94 : 0.65, 1.07, 1.03, steel)
      light(x, h * (arch ? 0.784 : 0.535), z, w, 0.012 * h, d, rgb)
      if (!far) sign(x, h * (arch ? 0.859 : 0.596), a + 1.8, w * 0.49, h * 0.116, 12 + Math.floor(4 * r()))
    } else if (kind === 'spire' || kind === 'fin') {
      shaft(0, 0, 0, 0.65, 0.96, 0.89)
      shaft(0.13 * s, 0, 0.5, 0.94, 0.55, 0.85, iron)
      shaft(0.27 * s, 0, 0.73, 1.14, 0.21, 0.73, steel, 0)
      for (let k = 0; k < 3; k++) {
        const b = 0.73 + k * 0.127
        shaft((k * 0.245 - 0.31) * s, 0.29, 0.16, b, 0.13, 0.41, steel, 0)
        edge((k * 0.245 - 0.31) * s, b - 0.32, b, 1.17 + k * 0.56, rgb, 0.67)
      }
      if (kind === 'fin') beam([x - s * w * 0.43, h * 0.55, z], [x + s * w * 0.31, h * 1.12, z], w * 0.16, iron)
      antenna(x + 0.27 * s * w, h * 1.13, z, Math.min(h * 0.22, 53))
    } else if (kind === 'obelisk' || kind === 'vault') {
      put('cladding', x, h * 0.54, z, w * 0.93, h * 1.06, d * 0.92, c, 1, 0, 0, 0, r())
      shaft(-s * 0.31, 0, 0, 1.13, 0.17, 1, iron, 0)
      edge(-s * 0.31, 0.52, 1.12, 2.3, rgb, 1)
      if (kind === 'vault') {
        for (let k = 0; k < 3; k++) shaft(0.13 * s, 0, 0.3 + k * 0.17, 0.35 + k * 0.17, 0.81, 1.06, steel, 0)
      } else {
        shaft(0.11 * s, 0, 0.97, 1.08, 0.49, 0.87, steel)
        beam([x - s * w * 0.395, h * 0.2, a], [x + s * w * 0.36, h * 0.71, a], 3.5, rgb, 2)
      }
    } else {
      shaft(-0.14 * s, 0, 0, 1, 0.54, 0.83, iron)
      const n = kind === 'terrace' ? 5 : kind === 'console' ? 3 : 2
      for (let k = 0; k < n; k++) {
        const t = k / (n - 1),
          size = kind === 'terrace' ? 1.075 - 0.42 * t : 0.72 + 0.39 * r()
        const shift = kind === 'canopy' ? 0.23 * t : kind === 'console' ? 0.18 * Math.cos(k * pi) : 0.055 * r()
        shaft(shift * s, 0, 0.14 + (0.84 * k) / n, 0.14 + (0.84 * (k + 0.91)) / n, size, 1, c)
        light(
          x + shift * s * w,
          h * (0.14 + (0.84 * k) / n),
          a + 0.48,
          w * size * (k % 2 ? 0.55 : 1),
          h * 0.012,
          1.1,
          k % 2 ? accent : rgb
        )
      }
      if (kind === 'antenna') for (let k = -1; k <= 1; k++) antenna(x + k * 12, h * 0.95, z, 16 + h * (k ? 0.11 : 0.34))
    }
    // 以大块发光广告、彩色设备带及不连续的小型维护灯替代等距满墙亮窗。
    const drum = kind === 'drum' || kind === 'orbit'
    const screenY = drum ? h * 0.465 : o
    const width = w * (0.24 + 0.52 * r()),
      height = Math.min(h * (0.23 + 0.36 * r()), width * (1.12 + 1.65 * r()))
    const sx = x + (r() - 0.5) * (w - width) * 0.8
    const sz = a + (drum ? 8 : 3)
    const ad = pick([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31
    ])
    if (r() < 0.76) {
      sign(sx, screenY, sz, width, height, ad, 0, 1.44 + r() * 2.6)
      if (close) {
        for (const j of [-1, 1]) box(sx + width * 0.49 * j, screenY, sz - 4, 1.2, height * 1.06, 7.7, iron)
        light(sx, screenY - height * 0.54, sz, width, 0.31, 1.7, white)
        glare(sx, screenY, sz + 1, width * 2, height * 1.6, ad % 2 ? ice : rgb, 0.084)
      }
    } else {
      const u = s * (0.16 + r() * 0.18)
      shaft(u, 0.41, 0.22, 0.92, 0.23, 0.28, iron, 0)
      const thick = 0.57 + r() * 2.43
      for (let k = 0; k < 3; k++)
        edge(u + k * 0.048, 0.37 + r() * 0.41, 0.917, thick, k === 2 ? accent : rgb, d * 0.05 + 0.6)
      if (close) glare(x + w * u, h * 0.67, a + d * 0.05 + 1, 20, h * 0.74, rgb, 0.21)
    }
    if (far) continue
    if (r() < 0.64) {
      const wide = 0.16 + r() * 0.46
      sign(
        side - Math.sign(x) * 3,
        h * 0.49,
        z,
        d * wide,
        h * (0.12 + 0.31 * r()),
        Math.floor(32 * r()),
        (-Math.sign(x) * pi) / 2,
        2.32
      )
    }
    if (!close) continue
    for (let j = 0; j < 4; j++) {
      const dx = x + w * (r() - 0.5) * 0.55,
        dz = z + d * (r() - 0.5) * 0.56
      box(dx, h * 0.957, dz, 5 + 7 * r(), h * (0.08 + 0.11 * r()), 6 + r() * 9, steel)
      if (j % 2 === 0) light(dx, h * 1.056, dz, 3, 0.65, 2.33, j ? accent : rgb)
    }
    if (h > 122) {
      const width = 10 + 18 * r()
      for (let i = 0; i < 6; i++) box(x + w * 0.41, h * 0.44 + i * 4.6, z, width, 2.44, 1.06 * d, iron)
      light(x + w * 0.41, h * 0.44, z + d * 0.54, width, 0.96, 1.26, accent)
    }
    const level = pick([0.22, 0.34, 0.49, 0.72])
    for (let k = 0; k < 7; k++) {
      const size = 1 + r() * 4,
        dx = x + (r() - 0.5) * w * 0.73
      box(dx, h * level, a + 1, size, h * 0.073, 2.7, iron)
      light(dx, h * level + h * 0.021, a + 2.42, size, 0.3 + r() * 1.43, 0.3, k % 3 ? rgb : accent)
    }
    for (let j = 0; j < 4; j++) {
      const y = 0.24 + 0.081 * j,
        dx = x - 0.38 * w
      box(dx, h * y, a, 6, 4.3, 6.2, steel)
      for (let k = 0; k < 4; k++) box(dx, h * y - 1.5 + k, a + 3.3, 5.6, 0.62, 0.72, iron)
    }
    for (let j = 0; j < 5; j++) {
      const u = (r() - 0.5) * 0.62,
        b = 0.21 + 0.36 * r()
      shaft(u, 0.46, 0.12, b, 0.04, 0.165, iron, 0)
      if (j % 2) edge(u, b - 0.083, b, 1.4, accent, d * 0.045)
    }
    if (r() < 0.69) antenna(x, h * 0.91, z, 18 + Math.min(h * 0.32, 72) * r())
    for (let j = 0; j < 5; j++) {
      const z1 = z + (r() - 0.5) * d * 0.62
      box(side, h * 0.31, z1, 7, h * (0.16 + 0.37 * r()), 3 + r() * 5, iron)
      light(side - Math.sign(x) * 3.6, h * 0.43, z1, 0.25, h * (0.05 + 0.11 * r()), 1 + r() * 3, accent)
    }
  }
}
