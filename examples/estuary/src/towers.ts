import { offices, glazedFloors } from './offices.mjs'
import { districts } from './districts.mjs'

// 按港区、金融区和沿河商务区划分天际线。中心高度和两个方向的半径均以米计。
const centers = [
  [-780, 2100, 530, 290, 385],
  [660, 1760, 430, 610, 468],
  [-370, 990, 350, 510, 354],
  [275, 595, 290, 380, 272],
  [-860, -240, 415, 620, 404],
  [940, -685, 530, 360, 475],
  [-520, -1460, 340, 460, 522],
  [565, -1290, 265, 322, 428],
  [60, -2400, 750, 380, 315],
  [-1610, -1060, 400, 860, 318],
  [1740, 400, 670, 590, 382],
  [-1300, 270, 320, 430, 210],
  [2220, -2020, 730, 590, 399],
  [-1160, -3200, 930, 490, 343],
  [890, -3300, 465, 770, 388],
  [-1980, 2180, 670, 480, 288],
  [1850, 2690, 820, 480, 320]
]

function skyline(x, z) {
  let height = 0
  for (const [cx, cz, width, depth, peak] of centers) {
    const distance = ((x - cx) / width) ** 2 + ((z - cz) / depth) ** 2
    height = Math.max(height, peak * Math.exp(-distance))
  }
  return height
}

export function towers({ put, box, round, sign, light, antenna, steel, iron, silver, ice, white, gold, red, pink }) {
  const pi = Math.PI
  const ember = [3.7, 0.24, 0.021]
  const palette = [[0.045, 2.62, 0.82], [0.64, 0.084, 3.4], [0.025, 0.38, 3.4], ember, red, pink, gold, ice, ice, white]
  const bronze = [0.43, 0.284, 0.152]
  const smoked = [0.133, 0.209, 0.246]
  const pale = [0.37, 0.48, 0.54]

  const reserved = offices({ put, box, light, steel, iron, silver, bronze, ice, antenna })
  for (const site of districts()) {
    if (reserved.has(site.x + '/' + site.z)) continue
    const { x, z, kind } = site
    let { seed } = site
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const pick = (xs) => xs[Math.floor(r() * xs.length)]
    const axis = Math.abs(x) < 70
    const close = Math.abs(x) < 735 && z > -1780 && z < 3050
    const detailed = Math.abs(x) < 300 && z > -1150 && z < 2810
    const far = Math.abs(x) > 1530 || z < -2260 || z > 3020
    const direction = Math.sign(x)
    const c = pick([pale, steel, steel, smoked, silver])
    const rgb = pick(palette)
    const accent = pick([bronze, silver, steel])
    const wall = (cx, cy, cz, w, h, d, finish = c, shape = 'box') =>
      put(shape, cx, cy, cz, w, h, d, finish, 1, 0, 0, 0, r())
    const podiumWidth = axis ? 84 : 109

    // 主航标的玻璃转角与整圈层间带共用剖面。内侧预留一整扇灯箱，竖梃藏在灯箱背后。
    if (kind === 'beacon') {
      const port = z < 0
      const h = port ? (x > 0 ? 526 : 415) : z === 2312.5 ? 471 : z === 2062.5 ? 393 : z === 1937.5 ? 267 : 183
      const key = x < 0 ? ember : ice
      const w = axis ? 73 : 101
      const d = axis ? 74 : 89
      const base = h * 0.16
      const crown = h * 0.93
      const belt = (y, width, depth, height, tint, lit = false) =>
        put('rounded', x, y, z, width, height, depth, tint, lit ? 2 : 0)
      wall(x, base / 2, z, podiumWidth, base, 104, pale, 'rounded')
      glazedFloors(put, x, z, w, d, base, crown, c, r())
      wall(x, crown + h * 0.035, z, w * 0.91, h * 0.07, d * 0.91, smoked, 'rounded')
      belt(base, podiumWidth + 1.8, 105.8, 2.2, accent)
      belt(h, w * 0.92, d * 0.92, 1.1, key, true)
      belt(h + 0.81, w * 0.928, d * 0.928, 0.54, steel)
      belt(crown, w + 1.7, d + 1.7, 1.8, silver)
      const floors = Math.round((crown - base) / 4.2)
      const storey = (crown - base) / floors
      for (let i = 6; i < floors; i += 6) {
        const y = base + i * storey
        belt(y, w + 1.23, d + 1.23, 0.84, accent)
        if (i % 24 === 0) belt(y + 0.56, w + 1.31, d + 1.31, 0.24, key, true)
      }
      for (const side of [-1, 1]) {
        for (let j = -5; j <= 5; j++) {
          const trim = j % 3 === 0 ? silver : iron
          const depth = j % 3 === 0 ? 1.3 : 0.78
          box(x + j * w * 0.061, (crown + base) / 2, z + side * d * 0.5, 0.54, crown - base, depth, trim)
          box(x + side * w * 0.5, (crown + base) / 2, z + j * d * 0.061, depth, crown - base, 0.54, trim)
        }
      }
      // 上部塔冠与竖向设备井衔接，留一侧完整弧面接收天光。
      const core = x + direction * w * 0.244
      box(core, h * 0.58, z, w * 0.112, h * 0.92, d + 0.74, iron)
      for (let j = -1; j <= 1; j++) {
        const u = core + direction * j * w * 0.038
        box(u, h * 0.584, z + d * 0.5 + 1.1, w * 0.027, h * 0.915, 1.54, accent)
        light(u, h * 0.831, z + d * 0.5 + 1.95, w * 0.011, h * 0.397, 0.23, key)
      }
      antenna(core, h * 1.04, z, 35)
      const sw = w * 0.29,
        sh = Math.min(h * 0.21, sw * 2.12),
        sx = x - direction * w * 0.05
      const front = port ? (x > 0 ? 22 : 17) : z === 2312.5 ? 19 : z === 1937.5 ? 29 : z === 2062.5 ? 16 : 21
      const sideAd = z === 1812.5 ? 26 : port ? 27 : z === 1937.5 ? 20 : 23
      const frontZ = z + d / 2 + 1.3
      const signY = h * (z === 2312.5 ? 0.795 : 0.641)
      box(sx, signY, frontZ - 0.68, sw + 2.6, sh + 2.8, 1.35, iron)
      sign(sx, signY, frontZ + 0.25, sw, sh, front, 0, 2.42)
      const sideX = x - direction * (w / 2 + 1.21)
      box(sideX + direction * 0.56, h * 0.56, z, 1.38, sh + 2.2, sw + 2.2, iron)
      sign(sideX - direction * 0.25, h * 0.56, z, sw, sh, sideAd, (-direction * pi) / 2, 2.72)
      continue
    }

    // 以街区为单位组织低层连廊与中庭。塔间低层区留出天光和成片屋面。
    const rise = skyline(x, z)
    const plaza = Math.max(0, 1 - rise / 125)
    const low = kind === 'block' || r() < plaza * 0.91
    const nearPort = z < 490 && z > 240 && axis
    const base = nearPort ? 12 : 8 + 8 * (1 + Math.sin(x * 0.008 + z * 0.004)) + 5 * r()
    const depth = nearPort ? 52 : 106
    const podiumHeight = base + (low ? Math.min(46, rise * 0.28 * r()) : 0)
    const avenue = axis && z < 1690 && z > 490
    const setback = low && !avenue ? 12 + r() * 33 : 0
    const width = podiumWidth - setback
    const length = depth - 0.52 * setback
    wall(x, podiumHeight * 0.5, z, width, podiumHeight, length, smoked)
    if (low) {
      if (close && width > 54 && length > 58) {
        const ux = x + direction * width * 0.18
        const unit = width * 0.38
        box(ux, podiumHeight + 2.2, z, unit, 3.5, length * 0.53, iron)
        box(ux, podiumHeight + 4.05, z, unit + 0.7, 0.42, length * 0.54, steel)
        for (const i of [-1, 0, 1])
          box(ux, podiumHeight + 4.68, z + i * length * 0.16, unit * 0.66, 1.16, length * 0.109, silver)
        box(x, podiumHeight + 0.91, z + length / 2, width + 0.32, 1.06, 0.91, steel)
        if (axis)
          light(x - (direction * width) / 2, podiumHeight - 0.64, z, 0.38, 0.44, length * 0.95, x > 0 ? ice : gold)
      }
      box(x, podiumHeight, z, width + 1.52, 0.93, length + 1.52, steel)
      if (close && !far && podiumHeight > 24) {
        wall(x, podiumHeight + 3.15, z, width * 0.84, 6.3, length * 0.84)
        box(x, podiumHeight + 6.39, z, width * 0.86, 0.5, length * 0.86, accent)
      }
      continue
    }

    const w = axis ? 59 : 60 + r() * 28
    const d = 56 + r() * 27
    let h = base + 39 + rise * (0.42 + r() * 0.85)
    if (avenue) h = Math.max(h, 143 + 95 * r())
    if (z > 1660 && z < 3040 && Math.abs(x) < 225) h = Math.min(h, Math.max(46, (z - 1700) * 0.194 + 37))
    if (nearPort) h = 48
    const tall = h > 148
    const drum = kind === 'drum' || kind === 'orbit'
    const fork = kind === 'gateway' || kind === 'fork'
    const spire = kind === 'spire' || kind === 'fin' || kind === 'antenna'
    const exterior = z + d / 2
    const roof = kind === 'terrace' || kind === 'canopy' ? 0.78 : 0.91
    if (drum) {
      wall(x, (h + base) / 2, z, w, h - base, d, c, 'tube')
      round(x, h, z, w * 1.018, 1.22, d * 1.018, accent)
      if (tall) {
        wall(x, h * 1.045, z, w * 0.76, h * 0.09, d * 0.76, steel, 'tube')
        round(x, h * 1.09, z, w * 0.772, 0.67, d * 0.772, rgb, 2)
        round(x, h * 1.09 + 0.6, z, w * 0.78, 0.55, d * 0.78, steel)
        if (close) {
          for (let i = 1; i <= 3; i++) round(x, base + (h - base) * i * 0.25, z, w + 1.4, 1.18, d + 1.4, accent)
        }
      }
    } else if (fork && tall) {
      for (const s of [-1, 1]) {
        const top = h * (s === direction ? 1.07 : 0.91)
        wall(x + s * w * 0.304, (base + top) / 2, z, w * 0.392, top - base, d)
        box(x + s * w * 0.304, top, z, w * 0.406, 1.27, d + 1, accent)
        light(x + s * w * 0.11, h * 0.74, exterior + 0.4, 0.98, h * 0.338, 0.88, rgb)
      }
      wall(x, h * 0.56, z, w * 0.235, h * 0.414, d * 0.79, smoked)
      box(x, h * 0.769, z, w * 0.236, 1.12, d * 0.79, accent)
    } else {
      const height = roof * h
      wall(
        x,
        (base + height) / 2,
        z,
        w,
        height - base,
        d,
        c,
        kind === 'vault' || kind === 'obelisk' ? 'cladding' : 'box'
      )
      wall(x + direction * w * 0.07, (height + h) / 2, z, w * 0.77, h - height, d * 0.84, pale)
      box(x, h, z, w * 0.78, 0.95, d * 0.85, accent)
      if (tall) {
        const offset = x + direction * w * 0.356
        const top = spire ? h * 1.117 : h * 0.931
        box(offset, (base + top) / 2, z, w * 0.097, top - base, d + 1.05, iron)
        light(offset, top * 0.73, exterior + 0.68, 1.26, top * 0.51, 0.46, rgb)
        if (spire) antenna(offset, top, z, h * 0.089)
      }
      if (close && h > 82) {
        const n = Math.max(2, Math.round((height - base) / 28))
        for (let i = 1; i <= n; i++) {
          const y = base + ((height - base) * i) / n
          box(x, y, z, w + 1.3, 0.81, d + 1.3, accent)
        }
        for (let j = -3; j <= 3; j++) {
          box(x + j * w * 0.125, (height + base) / 2, exterior, 0.49, height - base, 1.06, j % 2 ? iron : steel)
          box(
            x - (direction * w) / 2,
            (height + base) / 2,
            z + j * d * 0.125,
            1.06,
            height - base,
            0.49,
            j % 2 ? iron : steel
          )
        }
      }
    }
    // 巨幕集中在航道和商务区主立面，天际线只留下连贯轮廓与塔冠光。
    if (!far && h > 97 && !fork && r() < (detailed ? 0.89 : close ? 0.58 : 0.25)) {
      const sw = w * (0.31 + 0.24 * r())
      const sh = Math.min(h * 0.47, sw * (1.3 + r()))
      const y = h * (0.477 + r() * 0.13)
      const sx = x - direction * w * 0.08
      const front = pick([
        0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31
      ])
      box(sx, y, exterior + 0.42, sw + 1.4, sh + 1.4, 1.52, iron)
      sign(sx, y, exterior + 1.48, sw, sh, front, 0, 1.45 + r() * 1.74)
    }
    if (close && tall && r() < 0.59) {
      const hAd = h * 0.315,
        wAd = d * 0.414
      const y = h * 0.51
      const side = x - direction * (w * 0.5 + 1.23)
      box(side + direction * 0.49, y, z, 1.45, hAd + 1.6, wAd + 1.6, iron)
      sign(side - direction * 0.46, y, z, wAd, hAd, Math.floor(32 * r()), (-direction * pi) / 2, 2.08)
    }
  }
}
