import type { P } from './cel.ts'
import type { Form } from './head-form.ts'

export type V = [number, number, number]
export type Mesh = { vertices: V[]; triangles: [number, number, number][] }
const radians = Math.PI / 180
// y 向下，z 指向观察者。先绕两耳连线俯仰，再绕竖轴转脸，最后才做画面内倾斜。
export function camera(yaw: number, pitch: number) {
  const a = yaw * radians,
    b = pitch * radians,
    c = Math.cos(a),
    s = Math.sin(a),
    k = Math.cos(b),
    h = Math.sin(b)
  const rotate = ([x, y, z]: V): V => {
    const depth = (y - 9) * h + z * k
    return [x * c + depth * s, (y - 9) * k - z * h + 9, depth * c - x * s]
  }
  const project = (p: V): P => {
    const [x, y] = rotate(p)
    return [x, y]
  }
  return { rotate, project, c, s, k, h }
}
// 以头顶和颏尖收束的闭合经纬网，端点各共享一个顶点。
export function loft(point: (t: number, angle: number) => V, rows = 100, steps = 112): Mesh {
  const vertices: V[] = [point(0, 0)],
    triangles: Mesh['triangles'] = []
  for (let i = 1; i < rows; i++)
    for (let j = 0; j < steps; j++) {
      vertices.push(point(i / rows, (2 * Math.PI * j) / steps))
      const a = 1 + (i - 1) * steps + j,
        b = 1 + (i - 1) * steps + ((j + 1) % steps)
      if (i === 1) triangles.push([0, a, b])
      else triangles.push([a - steps, a, b], [a - steps, b, b - steps])
      if (i === rows - 1) triangles.push([a, 1 + (rows - 1) * steps, b])
    }
  vertices.push(point(1, 0))
  return { vertices, triangles }
}
type Ring = [number, number, number, number, number]
// 截面依次为高度、横向半径、前缘、后缘和两侧最宽处的深度。
export function cranium(f: Form) {
  const y = f.chin[1],
    top = f.top * 0.795
  const rings: Ring[] = [
    [-top, 0, -5, -5, -5],
    [-top * 0.94, 20, 18, -34, -5],
    [-top * 0.77, 38, 34, -54, -6],
    [-top * 0.5, 49, 46, -61, -6],
    [-20, 52, 49, -59, -4],
    [0, 50, 48, -52, -2],
    [15, 48, 48, -41, 2],
    [25, 44.6, 48, -24, 7],
    [f.cheek(1)[1], f.cheek(1)[0], 47, -8, 13],
    [45, 25, 45, 9, 22],
    [y - 4, 11, 41, 24, 31],
    [y, 0, 36, 36, 36]
  ]
  const ring = (v: number) => {
    const i = Math.max(0, Math.min(rings.length - 2, rings.findIndex((r) => r[0] >= v) - 1))
    const a = rings[i]!,
      b = rings[i + 1]!,
      p = rings[i - 1] ?? a,
      q = rings[i + 2] ?? b
    const t = (v - a[0]) / (b[0] - a[0])
    function cubic(j: 1 | 2 | 3 | 4) {
      const m = (b[j] - p[j]) / (b[0] - p[0]),
        n = (q[j] - a[j]) / (q[0] - a[0])
      return a[j] + (b[j] - a[j]) * t * t * (3 - 2 * t) + (b[0] - a[0]) * t * (1 - t) * ((1 - t) * m - t * n)
    }
    return { width: cubic(1), front: cubic(2), back: cubic(3), side: cubic(4) }
  }
  const surface = (x: number, v: number, rear = false): V => {
    const r = ring(Math.max(-top, Math.min(v, y)))
    const X = Math.max(-r.width, Math.min(r.width, x))
    const radius = Math.sqrt(Math.max(0, 1 - (X / (r.width || 1)) ** 2))
    if (rear) return [X, v, r.side + (r.back - r.side) * radius]
    const bump = (cx: number, cy: number, w: number, h: number) =>
      Math.exp(-(((Math.abs(x) - cx) / w) ** 2 + ((v - cy) / h) ** 2))
    const relief =
      4.4 * bump(0, 10, 6, 13) +
      7.4 * bump(0, 18, 5.6, 5.6) -
      2.6 * bump(27, 0, 13, 8) +
      2 * bump(31, 14, 12, 9) +
      1.8 * bump(24, -13, 19, 6) +
      1.9 * bump(0, 35, 11, 3.1) +
      1.2 * bump(0, 39, 10, 2)
    return [X, v, r.side + (r.front - r.side) * radius ** 0.72 + relief * radius]
  }
  const mesh = loft((t, a) => {
    const v = t === 1 ? y : -top + (top + y) * t
    return surface(ring(v).width * Math.sin(a), v, Math.cos(a) < 0)
  })
  return { mesh, surface, ring }
}
// 三角形边与等高扫描线相交，取最外侧交点。保留侧面鼻下和唇部的凹陷。
export function silhouette(mesh: Mesh, project: (p: V) => P) {
  const pts = mesh.vertices.map(project)
  const ys = pts.map((p) => p[1]),
    min = Math.min(...ys),
    max = Math.max(...ys)
  const n = Math.ceil((max - min) * 2),
    step = (max - min) / n
  const left = Array<number>(n).fill(Infinity),
    right = Array<number>(n).fill(-Infinity)
  function edge([x, y]: P, [u, v]: P) {
    if (v <= y) return
    for (let i = Math.max(0, Math.ceil((y - min) / step - 0.5)); i < n; i++) {
      const t = (min + (i + 0.5) * step - y) / (v - y)
      if (t > 1) break
      const p = x + (u - x) * t
      left[i] = Math.min(left[i]!, p)
      right[i] = Math.max(right[i]!, p)
    }
  }
  // 闭合网格每边恰有两个相反方向，扫描一次即可。
  for (const [a, b, c] of mesh.triangles) {
    edge(pts[a]!, pts[b]!)
    edge(pts[b]!, pts[c]!)
    edge(pts[c]!, pts[a]!)
  }
  function row(y: number): P {
    const i = Math.max(0, Math.min(n - 1, Math.floor((y - min) / step)))
    return [left[i]!, right[i]!]
  }
  const side = (arr: number[]) => arr.map((x, i): P => [x, min + (i + 0.5) * step])
  return { contour: [...side(left), ...side(right).reverse()], row, min, max }
}
export type Camera = ReturnType<typeof camera>

// 正交相机的局部深度查询。用重心坐标只检查覆盖锚点的投影三角形，不依赖输出像素。
export function depthQuery(mesh: Mesh, cam: Camera) {
  const vertices = mesh.vertices.map(cam.rotate)
  return ([x, y]: P) => {
    let front = -Infinity
    for (const [ia, ib, ic] of mesh.triangles) {
      const a = vertices[ia]!,
        b = vertices[ib]!,
        c = vertices[ic]!
      if (
        x < Math.min(a[0], b[0], c[0]) ||
        x > Math.max(a[0], b[0], c[0]) ||
        y < Math.min(a[1], b[1], c[1]) ||
        y > Math.max(a[1], b[1], c[1])
      )
        continue
      const ux = b[0] - a[0],
        uy = b[1] - a[1],
        vx = c[0] - a[0],
        vy = c[1] - a[1],
        d = ux * vy - vx * uy
      if (Math.abs(d) < 1e-10) continue
      const u = ((x - a[0]) * vy - (y - a[1]) * vx) / d,
        v = ((y - a[1]) * ux - (x - a[0]) * uy) / d
      if (u >= -1e-7 && v >= -1e-7 && u + v <= 1.0000001)
        front = Math.max(front, a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2]))
    }
    return front
  }
}
