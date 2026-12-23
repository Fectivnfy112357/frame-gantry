// 玻璃和室内后墙分开。只让内层参与发光，外层保留真实环境反射和降噪。
export function glazedFloors(put, x, z, w, d, base, top, tint, offset) {
  const h = top - base,
    y = (base + top) / 2
  put('rounded', x, y, z, w, h, d, tint, 6)
  put('rounded', x, y, z, w - 6.4, h, d - 6.4, tint, 7, 0, 0, 0, offset)
  // 在圆角剖面的各段接缝压入通高细梃，保持转角反射连续。
  for (const sx of [-1, 1])
    for (const sz of [-1, 1])
      for (let j = 1; j < 4; j++) {
        const a = (j * Math.PI) / 8
        put(
          'box',
          x + sx * w * (0.32 + 0.18 * Math.sin(a)),
          y,
          z + sz * d * (0.32 + 0.18 * Math.cos(a)),
          0.134,
          h,
          0.24,
          tint
        )
      }
  const n = Math.round(h / 4.2)
  for (let i = 1; i < n; i++) {
    put('rounded', x, base + (i * h) / n, z, w + 0.18, 0.32, d + 0.18, tint)
  }
}

// 沿进城航线安排高层办公楼。首段跨线桥在东西两端穿入站厅。
const plots = [
  [-62.5, 2562.5, 335, 96, 89],
  [187.5, 2687.5, 418, 65, 74],
  [312.5, 2437.5, 458, 106, 98],
  [-312.5, 2312.5, 260, 106, 98],
  [-62.5, 1437.5, 208, 72, 88],
  [187.5, -1187.5, 327, 84, 78]
]
export function offices({ put, box, light, steel, iron, silver, bronze, ice, antenna }) {
  const warm = [1.73, 0.88, 0.31],
    lamp = [1.98, 1.32, 0.67]
  const reserved = new Set()
  for (const [index, [x, z, h, w, d]] of plots.entries()) {
    reserved.add(x + '/' + z)
    const side = -Math.sign(x)
    const tint = index % 2 === 0 ? steel : bronze
    const led = index % 2 === 0 ? warm : ice
    const floorCount = Math.round(h / 4.2)
    const pitch = h / floorCount
    glazedFloors(put, x, z, w, d, 0, h, tint, index / plots.length)
    const slab = (y, width, thickness, mat, kind = 0) =>
      put('rounded', x, y, z, w + width, thickness, d + width, mat, kind)
    for (let i = 0; i <= floorCount; i++) {
      const y = i * pitch
      if (i % 9 === 0 || i === floorCount) {
        slab(y, 1.6, 0.97, iron)
        slab(y + 0.51, 1.92, 0.25, silver, 4)
        if (i % 18 === 0) slab(y - 0.53, 1.71, 0.21, led, 2)
      }
      if (i === floorCount) break
      // 不同楼层的会议室和办公桌错落布置，宽灯槽向后退入玻璃内侧。
      for (const front of [true, false]) {
        const span = front ? w : d
        const room = (u, v, inset, a, b, c, mat, k = 0) => {
          if (front) box(x + u, y + v, z + d / 2 - inset, a, b, c, mat, k)
          else box(x + side * (w / 2 - inset), y + v, z + u, c, b, a, mat, k)
        }
        const phase = Math.sin(i * 23.713 + index * 11 + (front ? 7 : 0))
        if (phase < -0.28) continue
        const u = span * (phase - 0.35) * 0.24
        room(u, pitch - 0.43, 1.68, span * 0.27, 0.125, 0.52, lamp, 2)
        room(u + span * 0.15, pitch / 2, 1.71, 0.21, pitch, 2.89, tint)
        for (let j = -2; j <= 2; j++) {
          const pos = u + j * span * 0.053
          room(pos, 0.91, 1.56, 2.64, 0.14, 0.81, silver)
          room(pos + 0.5, 1.31, 1.67, 0.93, 0.65, 0.13, iron)
        }
      }
    }
    // 承重立柱、玻璃压条和设备层各自连续，弯角保留成片的天空倒影。
    for (const front of [true, false]) {
      const span = front ? w : d
      const n = Math.round((span * 0.32) / 3.6)
      for (let j = -n; j <= n; j++) {
        const u = (span * 0.32 * j) / n
        const major = (j + n) % (index % 2 ? 4 : 6) === 0
        const a = major ? 0.53 : 0.14,
          b = major ? 0.91 : 0.29
        const mat = major ? silver : iron
        if (front) box(x + u, h / 2, z + d / 2, a, h, b, mat)
        else box(x + (side * w) / 2, h / 2, z + u, b, h, a, mat)
      }
    }
    slab(h + 0.71, -0.74, 0.68, steel)
    // 退台顶层用独立的玻璃机房和百叶设备井，屋面只在檐口发光。
    put('rounded', x, h + 4.5, z, w - 18, 7.6, d - 18, steel, 6)
    put('rounded', x, h + 4.5, z, w - 22, 7.6, d - 22, steel, 7, 0, 0, 0, 0.78)
    slab(h + 8.28, -16, 0.24, warm, 2)
    slab(h + 8.71, -15, 0.69, silver)
    for (let j = -3; j <= 3; j++) {
      box(x + j * 5, h + 9.82, z, 4, 1.8, d * 0.37, steel)
      box(x + j * 5, h + 10.76, z, 3.51, 0.14, d * 0.32, iron)
      for (let k = -5; k <= 5; k++) box(x + j * 5, h + 10.91, z + k * d * 0.027, 3.77, 0.31, 0.41, silver)
    }
    for (const dir of [-1, 1]) {
      for (let j = -7; j <= 7; j++) {
        box(x + j * (w - 18) * 0.045, h + 4.51, z + (dir * (d - 18)) / 2, 0.32, 7.48, 0.72, silver)
        box(x + (dir * (w - 18)) / 2, h + 4.51, z + j * (d - 18) * 0.045, 0.72, 7.48, 0.32, silver)
      }
    }
    const spine = x - side * w * 0.229
    box(spine, h * 0.51, z + d / 2, 3.62, h * 1.02, 2.2, iron)
    light(spine, h * 0.82, z + d / 2 + 1.17, 0.63, h * 0.39, 0.24, led)
    antenna(spine, h + 9, z, 14)
  }
  return reserved
}
