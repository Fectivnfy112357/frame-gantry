export type XY = [number, number]
export type Fillet = { vertex: number; radius: number; arcSteps: number; slot: string }
export function refuseSolid(reason: string): never {
  throw Error('E_SOLID: ' + reason)
}
export const distance = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1])
const cross = (a: XY, b: XY, c: XY) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
export const area = (p: XY[]) => p.reduce((value, a, i) => value + cross([0, 0], a, p[(i + 1) % p.length]!), 0) / 2
function touch(a: XY, b: XY, c: XY, d: XY) {
  if (
    ([0, 1] as const).some(
      (i) => Math.max(a[i], b[i]) < Math.min(c[i], d[i]) || Math.max(c[i], d[i]) < Math.min(a[i], b[i])
    )
  )
    return false
  return cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0
}
function contains(p: XY[], [x, y]: XY) {
  let inside = false
  for (const [i, a] of p.entries()) {
    const b = p[(i + 1) % p.length]!
    if (a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) inside = !inside
  }
  return inside
}
export function checkSection(rings: XY[][], closed = true) {
  const edges: { a: XY; b: XY; i: number; ring: number }[] = []
  for (const [ring, p] of rings.entries()) {
    if (
      p.length < (closed ? 3 : 2) ||
      p.some((v) => v.length !== 2 || !v.every((x) => Number.isFinite(Math.fround(x)))) ||
      (closed && (!Number.isFinite(area(p)) || !area(p)))
    )
      refuseSolid('invalid section')
    for (let i = 0; i < p.length - (closed ? 0 : 1); i++) {
      const a = p[i]!,
        b = p[(i + 1) % p.length]!
      if (distance(a, b) === 0) refuseSolid('repeated point')
      for (const edge of edges) {
        if (edge.ring === ring && (edge.i === i - 1 || (closed && edge.i === 0 && i === p.length - 1))) {
          const other = edge.i === i - 1 ? edge.a : edge.b
          const pivot = edge.i === i - 1 ? a : b,
            end = edge.i === i - 1 ? b : a
          if (
            cross(other, pivot, end) === 0 &&
            (other[0] - pivot[0]) * (end[0] - pivot[0]) + (other[1] - pivot[1]) * (end[1] - pivot[1]) > 0
          )
            refuseSolid('reversed edge')
          continue
        }
        if (touch(a, b, edge.a, edge.b)) refuseSolid('intersecting or touching edges')
      }
      edges.push({ a, b, i, ring })
    }
    if (
      ring &&
      (!contains(rings[0]!, p[0]!) || rings.slice(1, ring).some((h) => contains(h, p[0]!) || contains(p, h[0]!)))
    )
      refuseSolid('invalid hole')
  }
}

/** 切距必须由相邻两角共同分配。先验证所有角，再展开圆弧，避免顺序依赖。 */
export function roundSection(points: XY[], closed: boolean, fillets: Fillet[]) {
  checkSection([points], closed)
  const count = points.length
  const corners = new Map<number, { trim: number; arc: XY[]; slot: string }>()
  for (const { vertex: i, radius, arcSteps, slot } of fillets) {
    if (
      !Number.isSafeInteger(i) ||
      i < 0 ||
      i >= count ||
      (!closed && (i === 0 || i === count - 1)) ||
      corners.has(i) ||
      !Number.isFinite(radius) ||
      radius < 0 ||
      !Number.isSafeInteger(arcSteps) ||
      arcSteps < 1 ||
      !slot.trim()
    )
      refuseSolid('invalid fillet')
    const v = points[i]!,
      a = points[(i + count - 1) % count]!,
      b = points[(i + 1) % count]!
    const unit = (p: XY): XY => [(p[0] - v[0]) / distance(p, v), (p[1] - v[1]) / distance(p, v)]
    const left = unit(a),
      right = unit(b)
    const turn = cross(a, v, b)
    if (!turn || (closed && turn * area(points) <= 0) || (!closed && turn < 0)) refuseSolid('expected convex corner')
    const angle = Math.acos(Math.max(-1, Math.min(1, left[0] * right[0] + left[1] * right[1])))
    const trim = radius / Math.tan(angle / 2)
    const offset = radius / Math.sin(angle / 2) / Math.hypot(left[0] + right[0], left[1] + right[1])
    const center: XY = [v[0] + offset * (left[0] + right[0]), v[1] + offset * (left[1] + right[1])]
    const start = Math.atan2(v[1] + left[1] * trim - center[1], v[0] + left[0] * trim - center[0])
    const arc: XY[] =
      radius === 0
        ? [v]
        : Array.from({ length: arcSteps + 1 }, (_, k) => {
            const theta = start + (Math.sign(turn) * (Math.PI - angle) * k) / arcSteps
            return [center[0] + radius * Math.cos(theta), center[1] + radius * Math.sin(theta)]
          })
    corners.set(i, { trim, arc, slot })
  }
  const rows: XY[] = [],
    sources: { edge: number; slot?: string }[] = [],
    vertices: number[] = []
  for (const [i, v] of points.entries()) {
    const corner = corners.get(i)
    vertices.push(rows.length)
    if (corner) {
      rows.push(...corner.arc)
      for (let k = 1; k < corner.arc.length; k++) sources.push({ edge: i, slot: corner.slot })
    } else rows.push(v)
    if (i < count - 1 || closed) {
      const next = (i + 1) % count
      if ((corner?.trim ?? 0) + (corners.get(next)?.trim ?? 0) >= distance(v, points[next]!))
        refuseSolid('overlapping corner trim')
      sources.push({ edge: i })
    }
  }
  checkSection([rows], closed)
  return { rows, sources, vertices }
}
