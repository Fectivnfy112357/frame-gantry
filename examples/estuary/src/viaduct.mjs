// u 沿轨向右，v 沿站台朝向。两端用站厅嵌入邻楼，车站和悬臂墩均以轨面为标高基准。
// 第一组站厅分别接入 (-312.5, 2312.5)、(312.5, 2437.5) 两座塔楼的办公层。
const lines = [
  [2417, 212, -0.22, -305, 305],
  [2120, 156, 0.29, -703, 176],
  [1825, 97, -0.24, -57, 425],
  [1692, 42, 0.32, -843, 452],
  [789, 91, -0.13, -558, 313],
  [535, 71, 0.18, -301, 447],
  [-862, 76, -0.09, -692, 560]
]

export function viaduct({ box, beam, light, put, steel, iron, silver, gold, ice }) {
  const alloy = [0.61, 0.655, 0.705]
  const pane = [0.043, 0.081, 0.115]
  const warm = [1.12, 0.61, 0.245]
  const cool = [0.21, 0.56, 0.63]
  const cabin = [0.91, 0.71, 0.48]
  for (const [z, y, angle, west, east] of lines) {
    const c = Math.cos(angle),
      s = Math.sin(angle)
    const point = (u, h, v) => [u * c + v * s, y + h, z - u * s + v * c]
    const solid = (u, h, v, w, b, d, mat, kind = 0) => box(...point(u, h, v), w, b, d, mat, kind, angle)
    const strip = (u, h, v, w, b, d, mat) => light(...point(u, h, v), w, b, d, mat, angle)
    const center = (west + east) / 2
    const span = east - west
    const tall = y > 100
    const cue = tall ? warm : cool
    // 双箱梁下缘比翼板内收。轨条和侧面的铝制盖板分别接收天光。
    solid(center, -0.37, 0, span, 0.74, 10.6, alloy, 4)
    for (const side of [-1, 1]) {
      solid(center, -1.51, side * 2.85, span, 1.56, 2.41, steel)
      solid(center, -2.33, side * 2.85, span, 0.16, 2.61, silver, 4)
      for (const v of [1.61, 3.29]) solid(center, 0.123, side * v, span, 0.25, 0.175, silver, 4)
      solid(center, 0.23, side * 4.95, span, 0.46, 0.46, iron)
      solid(center, 0.59, side * 4.95, span, 0.26, 0.57, silver, 4)
      solid(center, -0.35, side * 5.32, span, 0.38, 0.13, silver, 4)
      solid(center, -0.64, side * 5.38, span, 0.15, 0.08, alloy, 4)
      strip(center, 0.257, side * 5.192, span, 0.16, 0.042, cue)
      strip(center, -0.235, side * 5.45, span, 0.29, 0.093, tall ? ice : cue)
    }
    function pier(u) {
      const head = tall ? 21 : Math.min(14, y * 0.24)
      const width = tall ? 5.8 : 4
      solid(u, -(y + head) / 2, 0, width, y - head, 5.6, steel)
      solid(u, -(y + head) / 2, 2.816, width * 0.69, y - head, 0.16, alloy, 4)
      solid(u, -head - 0.27, 0, width + 0.46, 1.04, 6.2, iron)
      for (const direction of [-1, 1]) {
        beam(point(u, -head - 0.5, 0), point(u + direction * 16, -3.04, 0), 2.53, silver)
        solid(u + direction * 16, -2.87, 0, 3.92, 1.14, 9.17, steel)
      }
    }
    // 桥墩向中间等分，主航道左右各保留至少半跨净空。
    for (const end of [west, east]) {
      const sign = Math.sign(end)
      const count = Math.ceil((Math.abs(end) - 48) / 92)
      for (let i = 0; i < count; i++) {
        const u = sign * (48 + (i * (Math.abs(end) - 48)) / count)
        pier(u)
      }
      // 站前雨篷沿轨道伸出塔楼，外侧连续玻璃带和灯槽标明列车入口。
      const length = z === 2417 ? 79 : 57
      const u = end - sign * (length / 2 - 6)
      solid(u, -0.53, 0, length, 1.21, 18.8, steel)
      solid(u, 6.34, 0, length + 1.4, 0.66, 19.8, alloy, 4)
      solid(u, 5.86, 0, length, 0.36, 18.5, iron)
      solid(u, 6.83, -1, length * 0.75, 0.31, 9.1, steel)
      solid(end, -(y + 1.14) / 2, 0, 9, y - 1.14, 11, steel)
      const entry = u - sign * (length / 2 - 2.8)
      solid(entry, -1.76, 0, 8.2, 1.26, 17.5, steel)
      solid(entry, -(y + 2.37) / 2, 0, 4.58, y - 2.37, 7.6, steel)
      for (const side of [-1, 1]) {
        solid(u, 0.527, side * 6.64, length, 0.91, 4.7, silver)
        solid(u, 3.51, side * 9.12, length, 5.2, 0.14, pane, 4)
        strip(u, 5.17, side * 9.235, length, 0.27, 0.105, cabin)
        strip(u, 5.88, side * 9.34, length, 0.11, 0.12, cue)
        for (let j = -3; j <= 3; j++) solid(u + (j * (length - 0.5)) / 6, 3.4, side * 9.14, 0.37, 5.44, 0.53, alloy, 4)
        solid(u, 1.04, side * 9.17, length, 0.42, 0.49, silver, 4)
      }
    }
    const joints = Math.ceil(span / 23)
    for (let i = 1; i < joints; i++) {
      const u = west + (i * span) / joints
      solid(u, -1.14, 0, 0.42, 0.78, 9.74, silver)
      for (const side of [-1, 1]) {
        solid(u, 0.257, side * 5.22, 0.93, 0.62, 0.27, steel)
        strip(u, 0.295, side * 5.4, 0.59, 0.26, 0.136, i % 4 ? warm : cool)
      }
    }
    // 车身复用横穿干道列车的倒角剖面。分开的玻璃、铝板和灯光可在反射中保留轮廓。
    function train(start, count, lane) {
      for (let j = 0; j < count; j++) {
        const u = start + 14.48 * j
        const v = lane * 2.45
        put('coach', ...point(u, 2.36, v), 1, 1, 1, alloy, 4, angle + Math.PI / 2)
        solid(u, 0.747, v, 12.64, 0.96, 2.67, iron)
        solid(u, 3.68, v - 0.2, 11.2, 0.24, 1.48, silver, 4)
        if (j > 0) solid(u - 7.24, 2.21, v, 0.54, 2.09, 2.81, iron)
        for (const side of [-1, 1]) {
          solid(u, 2.46, v + side * 1.74, 13.65, 1.19, 0.085, pane, 4)
          for (let k = -3; k <= 3; k++) {
            const tint = (j * 3 + k + 2) % 5 === 0 ? cool : cabin
            strip(u + k * 1.88, 2.57, v + side * 1.807, 1.55, 0.654, 0.06, tint)
          }
          strip(u, 1.6, v + side * 1.738, 13.65, 0.112, 0.046, cue)
          for (const du of [-4.67, 4.67]) solid(u + du, 2.155, v + side * 1.796, 0.109, 1.88, 0.049, silver)
        }
      }
      for (const [tip, sign] of [
        [start, -1],
        [start + (count - 1) * 14.48, 1]
      ]) {
        solid(tip + sign * 7.03, 2.546, lane * 2.45, 0.18, 1.1, 2.81, pane, 4)
        for (const side of [-1, 1])
          strip(tip + sign * 7.09, 1.7, lane * 2.45 + side * 1.08, 0.2, 0.196, 0.343, sign > 0 ? ice : gold)
      }
    }
    if (z === 2417) train(-44, 9, 1)
    if (z === 1692) train(-222, 6, -1)
    if (z === -862) train(179, 7, 1)
  }
}
