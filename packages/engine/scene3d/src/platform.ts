import type { Vec3 } from './model-doc.ts'
import type { createStaging } from './staging.ts'

export interface Platform {
  center: Vec3
  size: [number, number]
  base: number
  rails?: [number, number][]
  chute?: { end: Vec3; width: number }
  stairs?: [Vec3, Vec3, number, number][]
}
export function platform(
  frame: ReturnType<ReturnType<typeof createStaging>['structure']>,
  spec: Platform,
  boards: any[],
  metal: any
) {
  const { box, beam, rail, stairs } = frame
  const {
    center: [x, y, z],
    size: [w, d],
    base
  } = spec
  if (![x, y, z, w, d, base].every(Number.isFinite) || w <= 0 || d <= 0 || base + 0.08 >= y) throw Error('E_PLATFORM')
  const along = w >= d
  const length = Math.max(w, d),
    width = Math.min(w, d)
  function point(u: number, h: number, v: number): Vec3 {
    return along ? [x + u, h, z + v] : [x + v, h, z + u]
  }
  const bays = Math.ceil(length / 1.55)
  const stride = length / bays
  const slats = Math.ceil(width / 0.18)
  for (let i = 0; i < slats; i++) {
    const v = width * ((i + 0.5) / slats - 0.5)
    // 长栈道错缝铺板，每片独立使用 UV，避免木纹在全长上被拉伸。
    const pieces = Math.ceil(length / 3.6)
    const offset = (i % 3) * 0.3
    for (let j = 0; j <= pieces; j++) {
      const a = Math.max(0, j - offset) / pieces,
        b = Math.min(1, (j + 1 - offset) / pieces)
      if (b <= a) continue
      beam(
        point((a - 0.5) * length, y - 0.04, v),
        point((b - 0.5) * length, y - 0.04, v),
        [0.08, (width / slats) * 0.97],
        boards[(i * 7 + j * 3) % boards.length]
      )
    }
  }
  for (const sign of [-1, 1]) {
    const edge = sign * width * 0.44
    for (let i = 0; i <= bays; i++) {
      const u = i * stride - length / 2
      box(point(u, y - 0.14, sign * width * 0.485), [0.09, 0.07, 0.09], metal)
      box(point(u, (base + y) / 2 - 0.04, edge), [0.12, y - base - 0.08, 0.12], boards[0])
      if (i === bays) continue
      beam(point(u, base, edge), point(u + stride, y - 0.14, edge), [0.075, 0.09], boards[1])
      if (y - base > 1) beam(point(u + stride, base, edge), point(u, y - 0.14, edge), [0.075, 0.09], boards[1])
    }
    for (let j = 0; j < (y - base > 2 ? 1 : 4) && 0.25 + j * 0.27 < y - base; j++) {
      const h = y - 0.18 - j * 0.27
      beam(
        point(-length / 2, h, edge * 0.97),
        point(length / 2, h, edge * 0.97),
        [0.14, 0.08],
        boards[j % boards.length]
      )
    }
  }
  for (const [a, b] of spec.rails ?? []) {
    const p = point(a, y, -width * 0.46),
      q = point(b, y, -width * 0.46)
    rail([p, q], 1, 1.15, 0.04, metal)
    for (const h of [0.38, 0.69]) beam([p[0], y + h, p[2]], [q[0], y + h, q[2]], [0.025, 0.025], metal)
  }
  if (spec.chute) {
    const { end, width } = spec.chute
    const start: Vec3 = [x, y, z + d / 2]
    const angle = Math.atan2(end[2] - start[2], end[0] - start[0])
    const side = (p: Vec3, d: number, h: number): Vec3 => [
      p[0] - d * Math.sin(angle),
      p[1] + h,
      p[2] + d * Math.cos(angle)
    ]
    // 用坡道两侧截面铺板，横截面保持水平。
    const pieces = Math.ceil(width / 0.14)
    if (!(width > 0 && Number.isFinite(width)) || end[1] >= y || end[2] <= start[2]) throw Error('E_CHUTE')
    for (let i = 0; i < pieces; i++) {
      const offset = width * ((i + 0.5) / pieces - 0.5)
      beam(side(start, offset, 0), side(end, offset, 0), [0.13, 0.13], boards[i % boards.length])
    }
    for (const n of [-1, 1]) {
      const offset = (n * width) / 2
      for (const h of [0, 0.12, 0.24]) beam(side(start, offset, h), side(end, offset, h), [0.13, 0.13], boards[0])
      beam(side(start, offset, 0.32), side(end, offset, 0.32), [0.04, 0.04], metal)
    }
  }
  for (const [a, b, width, count] of spec.stairs ?? []) {
    stairs(a, b, width, count, boards[0])
    const angle = Math.atan2(b[2] - a[2], b[0] - a[0])
    for (const sign of [-1, 1]) {
      const side = ([x, h, z]: Vec3): Vec3 => [
        x - sign * width * 0.49 * Math.sin(angle),
        h - 0.09,
        z + sign * width * 0.49 * Math.cos(angle)
      ]
      beam(side(a), side(b), [0.18, 0.08], boards[1])
      if (Math.abs(a[1] - b[1]) > 2) rail([side(a), side(b)], 1, 1, 0.042, metal)
    }
  }
}
