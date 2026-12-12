import { brush, at, band, path, oval, ink, type P, type Layer } from './cel.ts'
import { shoeProfile, lerp, palettes, tones, type Chain, type Study, type Rig } from './study-rig.ts'
const paper = '#fff0cd'
const navy = '#22263e'
const pearl = '#fff7e4'

// 以肘或膝为分界独立采样。内弯压缩，外弯展开，宽度不随骨长一起拉伸。
function sweep([a, b, c]: Chain, profile: number[], width: number) {
  // 关节中心保持在骨架上，轮廓用同一条圆滑过渡线切过关节。
  const bend = 0.22
  const arc = (t: number) => {
    if (t < 1 - bend) return lerp(a, b, t)
    if (t > 1 + bend) return lerp(b, c, t - 1)
    const u = (t - 1 + bend) / (2 * bend)
    return lerp(lerp(lerp(b, a, bend), b, u), lerp(b, lerp(b, c, bend), u), u)
  }
  const edge = (side: number) => {
    const ps: P[] = []
    for (let j = 0; j <= 40; j++) {
      const t = j / 20
      const pt = arc(t)
      const u = t * (profile.length - 1) * 0.5,
        i = Math.floor(u)
      const f = u - i,
        s = f * f * (3 - 2 * f)
      const w = (profile[i]! * (1 - s) + (profile[i + 1] ?? profile[i]!) * s) * width
      const dir = lerp(
        [b[0] - a[0], b[1] - a[1]],
        [c[0] - b[0], c[1] - b[1]],
        Math.min(1, Math.max(0, (t - 0.69) / 0.62))
      )
      const k = (w * side + Math.sin(t * Math.PI * 2) * width * 0.72) / Math.hypot(...dir)
      ps.push(at(pt, -dir[1] * k, dir[0] * k))
    }
    return ps
  }
  const aSide = edge(1),
    bSide = edge(-1)
  const rail = (t: number) => aSide.map((v, i) => lerp(v, bSide[i]!, t))
  return { rail, outline: [...aSide, ...bSide.slice().reverse()] }
}
export function limb(layers: Layer[], d: Study, chain: Chain, arm: boolean, near: boolean) {
  const q = brush(layers, [0, 0])
  const p = palettes[d.palette],
    skin = tones[d.tone]
  const dress = d.clothes === 'silk',
    coat = d.clothes === 'coat'
  const profile = arm
    ? dress
      ? [5.4, 5.7, 4.6, 4, 3.45, 4.2, 3.6, 2.7, 2.4]
      : coat
        ? [10.5, 11, 10, 9, 8.3, 9, 8.4, 7, 6]
        : [8, 9, 9, 7, 6.7, 7.7, 6.6, 5, 4.2]
    : dress
      ? [11, 10.7, 8.6, 6.6, 5.4, 6.6, 5.7, 3.7, 3.2]
      : [11.7, 11.6, 9.3, 7.6, 6.5, 7.4, 6.4, 5.3, 4.4]
  const { rail, outline } = sweep(chain, profile, d.build)
  const base = dress
    ? near
      ? [skin[0], skin[1]]
      : [skin[1], skin[2]]
    : arm
      ? near
        ? [p[1], p[2]]
        : [p[2], p[3]]
      : near
        ? ['#414263', navy]
        : ['#302941', '#151d32']
  const cap = arm ? path(rail(1)[0]!, [...lerp(chain[0], chain[1], -0.32 * d.build), ...rail(0)[0]!]).slice(1) : []
  q.shape(base, [...outline, ...cap], 0.82)
  const strip = (a: number, b: number, i = 0, j = 41) => [...rail(a).slice(i, j), ...rail(b).slice(i, j).reverse()]
  q.fill(dress ? skin[2] : arm ? p[3] : '#171a2e', strip(0.72, 1), 0.48)
  if (d.finish === 'print') {
    // 排线沿肢体的暗侧分布，关节内侧加密。
    const a = rail(0.69),
      b = rail(0.96)
    for (let i = 3; i < 38; i += Math.abs(i - 20) < 6 ? 1 : 2) {
      q.stroke(ink, [0.44, 0.08], path(a[i]!, b[i + 1]!), 0.53)
    }
    q.stroke(paper, [0, 0.32, 0.12, 0.6, 0], rail(0.03).slice(1, 35), 0.9)
  }
  q.stroke(dress ? skin[0] : arm ? p[0] : p[1], [0.1, 1, 0.5, 1.15, 0.15], rail(0.15).slice(3, 39), 0.87)
  q.stroke(dress ? skin[3] : ink, [0, 0.8, 0.04], path(rail(0.1)[17]!, [...rail(0.22)[20]!, ...rail(0.48)[21]!]), 0.62)
  if (!dress) {
    for (const j of [14, 17, 22, 31, 34]) {
      const s = j % 2 ? 0.93 : 0.07
      q.fill(arm ? p[3] : ink, path(rail(s)[j]!, [...rail(0.55)[j + 2]!], [...rail(s)[j + 1]!]), 0.55)
      q.stroke(arm ? p[0] : '#aba9af', [0.57, 0.02], path(rail(s)[j]!, rail(0.45)[j + 1]!), 0.74)
    }
    if (arm) {
      q.fill(p[3], strip(0, 1, 37))
      q.fill(p[0], strip(0.03, 0.98, 37, 39))
      if (!coat) q.fill(p[0], strip(0.04, 0.96, 6, 9))
    }
  }
  const end = chain[2]
  if (arm) {
    const holding = near && d.pose === 'stroll',
      closed = d.pose === 'dash' || holding
    const theta = (Math.atan2(chain[1][0] - end[0], end[1] - chain[1][1]) * 180) / Math.PI
    const h = brush(
      layers,
      end,
      holding ? 115 : d.pose === 'balance' ? theta - (near ? 34 : 8) : theta + (near ? -8 : 7),
      d.build ** 0.45
    )
    if (d.pose === 'balance') {
      h.shape(skin[0], path([-2, -1], [-4, 3, -2, 8], [1, 9, 3, 5], [2, -1]), 0.46)
      for (let i = 0; i < 4; i++) {
        const x = i * 1.08 - 1.8
        const line = path([x, 6], [x + 0.7, 10, x + 2, 12 + Math.sin(i * 1.6) * 1.7])
        h.stroke(skin[3], [1.7, 1.12], line)
        h.stroke(skin[0], [1.13, 0.69], line)
      }
      h.stroke(skin[3], [2, 0.1], path([-2, 2], [-5, 4, -6, 7]))
      return
    }
    h.shape(skin[1], path([-2.35, -1], [-4, 3, -3, 7], [0, closed ? 9 : 8, 3.2, 6], [3.7, 4, 2.5, -1]), 0.58)
    for (let j = 0; j < 4; j++) {
      const x = -2.3 + 1.42 * j
      const line = closed
        ? path([x, 4], [x - 1, 7, x + 1, 8, x + 1.35, 5])
        : path([x, 6], [x - 1, 9, x - 1 + j * 0.75, 10 + Math.sin(j * 1.3) * 2])
      h.stroke('#633041', [2, 1.3], line)
      h.stroke(skin[0], [1.36, 0.73], line)
    }
    h.stroke(ink, [2.5, 1.1], path([2, 2], [5, 4, 2, 6]))
    h.stroke(skin[0], [1.8, 0.7], path([2, 2], [5, 4, 2, 6]))
  } else {
    if (d.pose === 'balance') {
      const shoe = brush(layers, end, near ? 2 : 19 + 75 * d.energy, d.build ** 0.46)
      const silk = dress ? ['#ffe4c9', '#df847d'] : [p[1], p[3]]
      shoe.shape(
        silk,
        path([-3.6, -2], [-2, 5, -5, 13, -2.8, 18], [-2, 19, 2.5, 19], [6, 15, 6, 4, 3.8, -2], [0, 0, -3.6, -2]),
        0.59
      )
      shoe.fill(dress ? skin[0] : navy, path([-3, -2], [1, 1, 3, -2], [2, 6, -2, 10, -3, 5]))
      shoe.stroke(pearl, 0.74, path([3.4, 3], [4, 10, 2, 16]))
      for (let j = 0; j < 3; j++)
        q.stroke(dress ? '#b06069' : p[1], 0.72, path(rail(0)[31 + j * 3]!, rail(1)[34 + j * 3]!))
      return
    }
    const { angle, size, outline } = shoeProfile(d, near)
    const shoe = brush(layers, end, angle, size)
    shoe.shape(dress ? ['#fff2d7', '#d48482'] : coat ? ['#813b40', '#382039'] : [pearl, '#e9ac81'], outline, 0.74)
    shoe.stroke(dress ? skin[3] : ink, [0.54, 1.5, 1.1], path([-18, 8], [-14, 11, 3, 10, 5, 8]))
    shoe.fill(dress ? skin[0] : p[1], path([-15, 5], [-7, 5, 1, 1], [0, 6, -6, 7, -15, 5]))
    for (let i = 0; i < 3; i++) shoe.stroke(dress ? skin[2] : ink, 0.6, path([-9 + i * 2, 2 - i], [-7 + i * 2, 5 - i]))
    if (dress) for (let j = 0; j < 3; j++) q.stroke('#b06069', 0.69, path(rail(0)[32 + j * 3]!, rail(1)[34 + j * 3]!))
  }
}
export function coatTails(layers: Layer[], d: Study, r: Rig) {
  const q = brush(layers, r.hip),
    p = palettes[d.palette]
  const belt = brush(layers, r.hip, r.lean, d.build, 0.5 + 0.5 * d.stature)
  const hem = (leg: Chain) => lerp(leg[0], leg[1], 0.88)
  const far = hem(r.farLeg),
    near = hem(r.nearLeg)
  // 裁片按投影左右排序，不能假定近腿永远在右边。
  const [a, b] = far[0] < near[0] ? [far, near] : [near, far]
  const out = at(b, 21 + d.wind * 14, 4)
  const left = at(a, -12, 4)
  const l = belt.world([-18, -14]),
    m = belt.world([-6, -14]),
    v = belt.world([18, -14])
  // 前膝抬高时，下摆从开衩处分开，里衬垂向支撑腿，前片搭过膝盖。
  const lift = Math.min(1, Math.max(0, (30 - a[1] / d.stature) / 36))
  const lining = lerp(left, at(b, -21, -1), lift)
  const edge = lerp(left, at(a, 0, 18), lift)
  const tip = lerp(at(a, 13, 5), at(a, 18, 22), lift)
  q.shape([p[2], p[3]], path(l, lining, [...lerp(at(a, 15, 9), at(b, -15, 5), lift), ...at(b, -16, 10), ...out], v))
  q.shape(
    [p[1], p[2]],
    path(
      l,
      [...lerp(at(l, -1, 6), at(a, -12, -16), lift), ...edge],
      [...at(a, 0, 8 + 19 * lift), ...tip],
      [...lerp(at(m, 8, 9), at(m, -12, 34), lift), ...m]
    )
  )
  if (lift > 0) {
    q.stroke(p[0], [0, 1.1, 0.48], path(edge, [...at(a, 1, 6 + 19 * lift), ...at(tip, -1, -2)]), lift)
    q.stroke(p[3], [0.1, 2.2, 0], path(at(l, -1, 3), [...at(a, 12, 6), ...at(edge, 4, 0)]), lift * 0.8)
    q.stroke(p[0], [0, 1, 0.1], path(l, [...at(a, 9, -1), ...edge]), lift)
  }
  q.shape(
    [p[1], p[2]],
    path(m, [...at(m, 3, 14), ...at(b, -10, 8)], [...at(b, 9, 14), ...out], [...at(v, 0, 10), ...v])
  )
  q.fill(p[3], path(at(m, 13, 6), at(b, 7, 8), at(b, 1, 5)), 0.5)
  q.stroke(p[0], [1.5, 0.6], path(m, [...at(m, 3, 14), ...at(b, -10, 8)]))
  for (let i = 0; i < 4; i++) q.shape(p[0], oval(...lerp(at(m, 7, 6), b, i * 0.23), 1.25, 1.25), 0.38)
  q.stroke(p[0], [0.2, 1.3, 0.3], path(at(b, -6, 5), [...at(b, 9, 10), ...at(out, -2, -2)]))
  belt.shape(p[3], path([-19, -17], [0, -13, 19, -17], [19, -11], [0, -8, -19, -11]), 0.65)
  belt.shape(paper, path([-9, -16], [-4, -15], [-4, -10], [-9, -11]), 0.48)
  q.stroke(p[3], [0.1, 1.4, 0.2], path([7, -7], [...lerp(out, [2, -15], 0.47), ...at(out, -4, 0)]))
}
export function silk(layers: Layer[], d: Study, r: Rig) {
  const q = brush(layers, r.hip),
    p = palettes[d.palette]
  const wind = d.wind * 19
  const hem = (t: number): P => {
    const leg = t < 0 ? r.farLeg : r.nearLeg
    const lift = Math.max(0, leg[0][1] - leg[1][1] + 32) / 44
    const bend = lerp(leg[0], leg[1], Math.abs(t) * 0.7)
    return [
      t * 51 + wind + bend[0] * 0.34,
      42 - 12 * t * t - 42 * lift * Math.abs(t) + 5 * Math.sin(t * 9) + wind * t * 0.26
    ]
  }
  for (let i = 0; i < 12; i++) {
    const u = i / 6 - 1,
      v = u + 0.19,
      a = hem(u),
      b = hem(v)
    const top: P = [u * 14 * d.build, -17]
    const mid = at(lerp(a, b, 0.5), 0, 5)
    const body = path(
      top,
      [u * 26, 7, ...at(a, -4, 0)],
      [...mid, ...at(b, 5, 0)],
      [v * 23 + wind * 0.5, 1, v * 14 * d.build, -15]
    )
    q.fill([p[2], i % 2 ? p[1] : p[0]], body, 0.87)
    q.stroke(p[3], [0.16, 0.77, 0.1], path(top, [u * 26, 7, ...at(a, -4, 0)]), 0.65)
    q.stroke(pearl, [0.05, 1.2, 0.23], path(at(top, 2, 0), [u * 26 + 2, 7, ...at(a, 0, -1)]))
    q.stroke(p[0], 0.94, path(at(a, -4, 0), [...mid, ...at(b, 5, 0)]))
    q.fill(pearl, oval(...at(a, 1, -4), 1.13, 0.88))
  }
}
export function torso(layers: Layer[], d: Study, r: Rig) {
  const t = brush(layers, r.hip, r.lean, d.build, 0.5 + 0.5 * d.stature)
  const p = palettes[d.palette],
    skin = tones[d.tone]
  const silk = d.clothes === 'silk',
    coat = d.clothes === 'coat'
  const w = silk ? 13 : coat ? 19 : 17
  t.shape(
    [p[1], p[2]],
    path(
      [-7, -69],
      [-17, -65, -24, -47, -18, -40],
      [-14, -31, -w, -21, -w - 1, -4],
      [-11, 3, 9, 5, w + 1, -2],
      [w - 6, -31, 24, -51, 15, -62],
      [8, -68]
    )
  )
  t.fill(
    p[3],
    path([12, -58], [17, -41, 8, -33, 14, -6], [7, -4, 0, -4], [9, -7, 2, -24, 9, -34], [3, -46, 12, -58]),
    0.62
  )
  t.fill(p[0], path([-15, -57], [-10, -61, 2, -54], [-4, -56, -17, -45]), 0.75)
  for (let j = 0; j < 4; j++) {
    const y = -34 + j * 4
    t.stroke(p[3], [0, 0.76, 0.08], path([-13, y], [-7, y + 3, 6, y + 1 + j]), 0.76)
  }
  if (!silk) {
    t.stroke(ink, 1.6, path([-7, -65], [-16, -37, -9, -5]))
    t.stroke(p[0], 0.8, path([-6, -65], [-15, -37, -8, -5]))
    t.shape(p[2], path([2, -30], [15, -34], [14, -30], [3, -26]), 0.52)
  }
  t.shape(p[3], path([-w, -18], [0, -14, w, -18], [w, -12], [0, -8, -w, -12]), 0.68)
  t.shape(paper, path([-11, -18], [-5, -17], [-6, -12], [-11, -13]), 0.5)
  if (coat) {
    t.shape(p[2], path([-13, -61], [0, -49], [-4, -35], [-17, -55], [-12, -54]), 0.58)
    t.stroke(p[0], [0.1, 1, 0.3], path([-15, -54], [-9, -45, -4, -36]))
  }
  t.shape([skin[2], skin[1]], path([-7, -85], [-6, -69, -10, -64], [-9, -53, 8, -62], [5, -80]))
  if (silk) {
    t.fill(p[0], path([-13, -62], [-8, -50, 7, -60], [-2, -54, -11, -49, -13, -62]))
    t.shape(paper, oval(-7, -56, 1.7, 2.3), 0.42)
  } else {
    t.shape(coat ? p[3] : p[1], path([-12, -69], [2, -65, 14, -71], [16, -62], [3, -57, -11, -60]))
    t.stroke(paper, [0.17, 0.85, 0.3], path([-10, -67], [3, -63, 13, -68]))
  }
}
export function scarf(layers: Layer[], d: Study, r: Rig) {
  const p = palettes[d.palette],
    q = brush(layers, r.neck)
  const span = 55 + 24 * d.wind
  for (let j = 0; j < 2; j++) {
    const line = path([2, -1], [23, 6 + j * 5, span * 0.53, -12 + j * 8, span, -7 + j * 16])
    q.shape([p[0], p[1]], band(line, [3.7, 4, 2.5 + j], [3.2, 1.7, 4.3]), 0.65)
    q.stroke(p[3], [1, 0.3, 0.6], line)
  }
}
