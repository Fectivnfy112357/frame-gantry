type Pair = readonly [number, number]
export interface Relief {
  root: Pair
  direction: Pair
  length: number
  width: number
  sections: readonly (readonly [number, number, number])[]
  curl: number
  ridge: number
  transmission: number
  ribs: number
  reliefStrength?: number
  marks?: readonly { start: number; end: number; from: number; to: number; width: number; gain: number }[]
  /** Light azimuth and elevation in degrees, in canvas coordinates. */
  light: Pair
}
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(x, b))

/** Orthographic local illumination. Shape silhouettes still belong to the geometry solver. */
export function prepareRelief(s: Relief, derivatives = false) {
  const strength = s.reliefStrength === undefined ? 1 : s.reliefStrength
  const marks = s.marks === undefined ? [] : s.marks
  if (
    !Number.isFinite(strength) ||
    strength < 0 ||
    strength > 1 ||
    !Array.isArray(marks) ||
    marks.length > 8 ||
    marks.some(
      (m) =>
        !m ||
        ![m.start, m.end, m.from, m.to, m.width, m.gain].every(Number.isFinite) ||
        m.start < 0 ||
        m.start >= m.end ||
        m.end > 1 ||
        Math.abs(m.from) > 1 ||
        Math.abs(m.to) > 1 ||
        m.width <= 0 ||
        m.width > 1 ||
        Math.abs(m.gain) > 1
    )
  )
    return null
  if (
    !Array.isArray(s.root) ||
    !Array.isArray(s.direction) ||
    !Array.isArray(s.light) ||
    s.root.length !== 2 ||
    s.direction.length !== 2 ||
    s.light.length !== 2 ||
    ![...s.root, ...s.direction, ...s.light, s.length, s.width, s.curl, s.ridge, s.transmission, s.ribs].every(
      Number.isFinite
    ) ||
    s.length <= 0 ||
    s.width <= 0 ||
    !Array.isArray(s.sections) ||
    s.sections.length < 2 ||
    s.sections.length > 64 ||
    s.sections.some(
      (part, index) =>
        part.length !== 3 ||
        !part.every(Number.isFinite) ||
        part[2] <= 0 ||
        (index > 0 && part[0] <= s.sections[index - 1]![0])
    ) ||
    Math.abs(s.curl) > 1 ||
    !(s.ridge >= 0 && s.ridge <= 1) ||
    !(s.transmission >= 0 && s.transmission <= 1) ||
    !Number.isInteger(s.ribs) ||
    s.ribs < 0 ||
    s.ribs > 48 ||
    !(s.light[1] > 0 && s.light[1] <= 90)
  )
    return null
  const axis = Math.hypot(...s.direction)
  if (!axis || !Number.isFinite(axis)) return null
  const x = s.direction[0] / axis
  const y = s.direction[1] / axis
  const azimuth = (s.light[0] * Math.PI) / 180
  const altitude = (s.light[1] * Math.PI) / 180
  const lx = Math.cos(azimuth) * Math.cos(altitude)
  const ly = Math.sin(azimuth) * Math.cos(altitude)
  const lz = Math.sin(altitude)
  const lAlong = lx * x + ly * y
  const lAcross = -lx * y + ly * x
  // 弯曲圆帽的轴向投影会缩短，涂层的终点仍取实际最后一个截面。
  const first = s.sections[0]![0]
  const span = s.sections.at(-1)![0] - first
  return (px: number, py: number) => {
    const dx = px - s.root[0]
    const dy = py - s.root[1]
    const along = dx * x + dy * y
    const u = clamp(along / s.length, 0, 1)
    let low = 0,
      high = s.sections.length - 1
    while (high - low > 1) {
      const mid = (low + high) >>> 1
      if (s.sections[mid]![0] <= along) low = mid
      else high = mid
    }
    const a = s.sections[low]!,
      b = s.sections[high]!
    const f = clamp((along - a[0]) / (b[0] - a[0]), 0, 1)
    const center = a[1] + (b[1] - a[1]) * f
    const half = Math.max(a[2] + (b[2] - a[2]) * f, 0.025)
    const v = clamp((-dx * y + dy * x - center) / half, -1, 1)
    const crown = Math.sin(Math.PI * u)
    const phase = Math.PI * 2 * (s.ribs * (u - 0.25 * Math.abs(v)))
    const bands = s.ribs ? 0.6 * Math.cos(phase) + 0.4 * Math.cos(2 * phase + 17 * v) : 0
    const slopeAlong = s.curl * (2.6 * u - 0.7) - (s.ridge * half * Math.PI * Math.cos(Math.PI * u) * v * v) / s.length
    const slopeAcross = -2.2 * s.ridge * crown * v + 0.13 * s.ridge * bands * v
    const inv = 1 / Math.hypot(slopeAlong, slopeAcross, 1)
    const light = (-slopeAlong * lAlong - slopeAcross * lAcross + lz) * inv
    const glaze = Math.max(0, (light + inv) * 0.5) ** 13
    const edge = v ** 6
    // 在局部坐标中叠加有限宽的纹带。颜色可变化，覆盖和深度保持不变。
    let gain = 0
    for (const mark of marks) {
      const t = (u - mark.start) / (mark.end - mark.start)
      if (t <= 0 || t >= 1) continue
      const d = (v - (mark.from + (mark.to - mark.from) * t)) / mark.width
      if (Math.abs(d) >= 1) continue
      const fade = Math.min(1, 6 * t, 6 * (1 - t))
      gain += mark.gain * (1 - d * d) ** 2 * fade * fade * (3 - 2 * fade)
    }
    const lit = clamp(0.28 + 0.92 * Math.max(0, light) + 0.29 * glaze - 0.12 * edge + 0.065 * bands, 0, 1.45)
    // 横向坐标同时受中心漂移与半宽变化影响。
    const drift = derivatives ? (b[1] - a[1] + v * (b[2] - a[2])) / (b[0] - a[0]) : 0
    return {
      ux: derivatives ? x / span : 0,
      uy: derivatives ? y / span : 0,
      vx: derivatives ? (-y - drift * x) / half : 0,
      vy: derivatives ? (x - drift * y) / half : 0,
      u: clamp((along - first) / span, 0, 1),
      v,
      shade: clamp(1 - strength + strength * lit + gain, 0, 2),
      transmit: clamp(s.transmission * (0.12 + 0.48 * edge + 0.33 * (1 - Math.max(light, 0))), 0, 0.8)
    }
  }
}
