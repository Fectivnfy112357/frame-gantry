import { rad, unit, type Point } from './brush.ts'
import type { Design } from './design.ts'

export type Vertex = [number, number, number]
type Section = [number, number, number, number, number]
type Face = [number, number, number]
// 局部 y 向下，眼线为零，正 z 朝向观察者。截面记录高度、半宽、颞侧深度、额面和后缘。
export function headMesh(volume: number) {
  const delta = volume - 0.5,
    crown = -82 - 16 * delta,
    jaw = 58 - 4 * delta
  const rings: Section[] = [
    [crown, 0, -6, -6, -6],
    [crown + 5, 19, -6, 17, -30],
    [crown + 19, 38, -5, 36, -53],
    [-40, 49, -5, 46, -61],
    [-20, 52, -4, 49, -59],
    [0, 50, -2, 48, -51],
    [16, 48, 2, 48, -40],
    [27, 43, 8, 48, -22],
    [36, 35 - delta, 14, 47, -4],
    [45, 25, 21, 45, 10],
    [jaw - 4, 11, 30, 41, 24],
    [jaw, 0, 36, 36, 36]
  ]
  function section(y: number) {
    const i = rings.findIndex((r) => r[0] >= y)
    if (i < 0) return rings.at(-1)!
    if (!i) return rings[0]!
    const a = rings[i - 1]!,
      b = rings[i]!,
      before = rings[i - 2] ?? a,
      after = rings[i + 1] ?? b
    const h = b[0] - a[0],
      t = (y - a[0]) / h
    return a.map((v, j) => {
      const enter = (b[j]! - before[j]!) / (b[0] - before[0])
      const leave = (after[j]! - v) / (after[0] - a[0])
      return v + (b[j]! - v) * (3 - 2 * t) * t * t + h * t * (1 - t) * ((1 - t) * enter - t * leave)
    }) as Section
  }
  function skin(r: Section, sine: number, back = false): Vertex {
    const [y, width, z, front, rear] = r
    const x = sine * width,
      c = Math.sqrt(Math.max(0, 1 - sine * sine))
    if (back || !width) return [x, y, z + (rear - z) * c]
    function mound(cx: number, cy: number, w: number, h: number) {
      const u = (Math.abs(x) - cx) / w,
        v = (y - cy) / h
      return Math.exp(-u * u - v * v)
    }
    const cheeks = 2.4 * mound(31, 15, 12, 10)
    const bridge = 4 * mound(0, 9, 6, 13) + 7 * mound(0, 18, 5, 5)
    const orbit = 2 * mound(24, -12, 19, 6) - 2.6 * mound(27, 0, 13, 8)
    const lips = 1.8 * mound(0, 35, 10, 3) + 1.3 * mound(0, 39, 9, 2)
    return [x, y, z + (front - z) * Math.pow(c, 0.72) + c * (cheeks + bridge + orbit + lips)]
  }
  function surface(x: number, y: number) {
    const ring = section(y)
    return skin(ring, 2 * unit(0.5 + (0.5 * x) / (ring[1] || 1)) - 1)
  }
  const vertices: Vertex[] = [surface(0, crown)],
    triangles: Face[] = []
  const bands = 96,
    steps = 112
  const index = (i: number, j: number) =>
    i === 0 ? 0 : i === bands ? vertices.length - 1 : 1 + (i - 1) * steps + (j % steps)
  for (let i = 1; i < bands; i++) {
    const ring = section(crown + ((jaw - crown) * i) / bands)
    for (let j = 0; j < steps; j++) {
      const theta = (2 * Math.PI * j) / steps
      vertices.push(skin(ring, Math.sin(theta), Math.cos(theta) < 0))
    }
  }
  vertices.push(surface(0, jaw))
  for (let i = 0; i < bands; i++)
    for (let j = 0; j < steps; j++) {
      const a = index(i, j),
        b = index(i, j + 1),
        c = index(i + 1, j),
        d = index(i + 1, j + 1)
      if (c !== d) triangles.push([a, c, d])
      if (a !== b) triangles.push([a, d, b])
    }
  return { surface, vertices, triangles, crown, jaw }
}

export function view(yaw: number, pitch: number) {
  const c = Math.cos(yaw * rad),
    s = Math.sin(yaw * rad),
    h = Math.sin(pitch * rad),
    k = Math.cos(pitch * rad)
  function turn([x, y, z]: Vertex): Vertex {
    const v = y - 9,
      depth = h * v + k * z
    return [c * x + s * depth, 9 + k * v - h * z, c * depth - s * x]
  }
  function project(p: Vertex): Point {
    const [x, y] = turn(p)
    return [x, y]
  }
  return { turn, project, s, c, h }
}

export function projectHead(d: Design) {
  const mesh = headMesh(d.volume),
    camera = view(d.yaw, d.pitch)
  const { turn, project, s, c, h } = camera
  const vertices = mesh.vertices.map(turn)
  // 扫描每条共享边一次。每层取左右极值保留鼻尖以下的内收，凸包会削掉这一段。
  const min = Math.min(...vertices.map((p) => p[1])),
    max = Math.max(...vertices.map((p) => p[1]))
  const n = Math.ceil((max - min) * 3),
    step = (max - min) / n
  const left = Array<number>(n).fill(Infinity),
    right = Array<number>(n).fill(-Infinity)
  function edge(a: Vertex, b: Vertex) {
    if (a[1] >= b[1]) return
    const end = (b[1] - min) / step - 0.5
    for (let i = Math.ceil((a[1] - min) / step - 0.5); i < end; i++) {
      const x = a[0] + ((b[0] - a[0]) * (min + (i + 0.5) * step - a[1])) / (b[1] - a[1])
      left[i] = Math.min(x, left[i]!)
      right[i] = Math.max(x, right[i]!)
    }
  }
  for (const [i, j, k] of mesh.triangles) {
    const a = vertices[i]!,
      b = vertices[j]!,
      c = vertices[k]!
    edge(a, b)
    edge(b, c)
    edge(c, a)
  }
  const side = (arr: number[]) => arr.map((x, i): Point => [x, min + (i + 0.5) * step])
  const outline = side(left).concat(side(right).reverse())
  function visible(point: Vertex) {
    const [x, y, z] = turn(point)
    for (const [i, j, k] of mesh.triangles) {
      const a = vertices[i]!,
        b = vertices[j]!,
        c = vertices[k]!
      if (Math.max(a[2], b[2], c[2]) <= z + 0.55 || y < Math.min(a[1], b[1], c[1]) || y > Math.max(a[1], b[1], c[1]))
        continue
      const u = b[0] - a[0],
        v = b[1] - a[1],
        m = c[0] - a[0],
        r = c[1] - a[1]
      const area = u * r - v * m
      if (Math.abs(area) < 1e-9) continue
      const t = ((x - a[0]) * r - (y - a[1]) * m) / area,
        l = (u * (y - a[1]) - v * (x - a[0])) / area
      if (t >= 0 && l >= 0 && l + t <= 1 && a[2] + t * (b[2] - a[2]) + l * (c[2] - a[2]) > z + 0.55) return false
    }
    return true
  }
  const skin = (x: number, y: number) => project(mesh.surface(x, y))
  const eyes = [-1, 1].map((sign) => {
    const x = sign * (28.4 + d.volume * 0.9 - 0.45),
      p = mesh.surface(x, 0)
    const far = s * sign > 0
    const tangent = sign * (skin(x + sign, 0)[0] - project(p)[0])
    const t = unit((tangent - 0.04) / 0.16)
    const alpha = visible(p) ? (far ? t * t * (3 - 2 * t) : 1) : 0
    const center = project([x, 0, p[2] - 6.5 + (far ? 3.4 * s * s : 0)])
    const factor = far ? Math.max(0, c - 0.11 * Math.abs(s)) : 0.55 + 0.45 * c + 0.23 * Math.abs(s)
    return { sign, center, alpha, width: 26 * factor * Math.sqrt(alpha), slope: h * (0.32 * sign * c - s) }
  })
  return {
    outline,
    visible,
    skin,
    project,
    s,
    c,
    h,
    eyes,
    nose: skin(0, 18),
    chin: skin(0, mesh.jaw),
    mouth: skin(0, 36),
    neck: project([0, 30, 0])
  }
}
export type Head = ReturnType<typeof projectHead>
