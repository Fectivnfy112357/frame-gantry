import { brush, path, type Layer, type P } from './cel.ts'
import type { Look } from './eyes.ts'

// 以双眼连线为横轴、两鬓宽为单位。按正面样本的眼裂高度分组，
// 同组保留眉高、眼距和下庭的联动。取整后向中间组收缩，避免放大检测噪声。
const proportions = {
  soft: { height: 0.185, gap: 0.576, span: 0.26, brow: 0.262, nose: 0.19, lip: 0.354, chin: 0.554, slope: 31 },
  balanced: { height: 0.163, gap: 0.572, span: 0.257, brow: 0.236, nose: 0.192, lip: 0.358, chin: 0.565, slope: 15 },
  slender: { height: 0.127, gap: 0.565, span: 0.253, brow: 0.207, nose: 0.196, lip: 0.362, chin: 0.58, slope: -25 }
}
export type Profile = keyof typeof proportions
export function isProfile(value: unknown): value is Profile {
  return typeof value === 'string' && Object.hasOwn(proportions, value)
}
export interface Fit {
  width: number
  eyeY: number
  profile: Profile
}
export const compact: Fit = { width: 27.4, eyeY: 4.35, profile: 'soft' }
export const classic: Fit = { width: 30, eyeY: 0.2, profile: 'balanced' }

export function layout(look: Look, { width, eyeY, profile }: Fit) {
  const p = proportions[look.profile ?? profile]
  // u 是归一化眼中点横移。yaw 是有限范围的造型控制量，不是真实相机外参。
  const u = 0.235 * Math.sin(((look.yaw ?? 0) * Math.PI) / 180)
  const a = Math.abs(u),
    k = u * u
  const joy = look.expression === 'smile' || look.expression === 'wink'
  const at = (x: number, y: number): P => [width * x, eyeY + width * y]
  const sy = (width * p.height) / 5.35
  const sockets = ([-1, 1] as const).map((side) => ({
    side,
    origin: at(u + (side * (p.gap - 2.58 * k)) / 2, 0),
    sx: (side * width * (p.span - 1.8 * k - side * 0.49 * u)) / 9.5,
    sy,
    brow: 95 - (p.brow * width * 100) / sy,
    slope: p.slope,
    closed: look.expression === 'closed' || (look.expression === 'wink' && side === 1)
  }))
  return {
    width,
    eyeY,
    sockets,
    fringe: width * u,
    nose: at(u * (2.8 - 3 * a), p.nose + 1.55 * k - (joy ? 0.01 : 0)),
    // 嘴角连线下方还要容纳唇弧。
    mouth: at(u * 1.24, p.lip - 0.007 + 2.7 * k - (joy ? 0.024 : 0)),
    chin: at(u * 1.22, p.chin + 4 * k),
    jaw: 0.37 + 0.34 * a,
    jawX: 0.14 * u
  }
}
export function shell(layers: Layer[], face: ReturnType<typeof layout>) {
  const { width, eyeY, chin, jaw, jawX } = face
  const q = brush(layers, [0, eyeY], 0, width / 100)
  const x = (chin[0] * 100) / width,
    y = ((chin[1] - eyeY) * 100) / width
  const l = (jawX - jaw) * 100,
    r = (jawX + jaw) * 100
  q.shape(
    ['#dfbabe', '#fff1e6', '#fff6ee', '#ffe3d9'],
    path(
      [-50, 0],
      [-50, 17, l - 8, 26, l, 33.5],
      [l + 9, 42, x - 7.5, y, x, y],
      [x + 7.5, y, r - 9, 42, r, 33.5],
      [r + 8, 26, 50, 17, 50, 0],
      [50, -86, -50, -86, -50, 0]
    ),
    0.98,
    '#764653'
  )
}

// 只作用于前额发束。长鬓发向外让出眼角，短刘海沿眼睑上缘抬起。
// 同一场连续变形线稿、底色和高光，避免二次描边在转向时分离。
export function clearFringe(layers: Layer[], start: number, face: ReturnType<typeof layout>) {
  for (let i = start; i < layers.length; i++) {
    const layer = layers[i]!
    layer.contour = layer.contour.map(([x, y]): P => {
      let dx = 0,
        dy = 0
      for (const eye of face.sockets) {
        const [ex, ey] = eye.origin
        const outer = (x - ex) * eye.side
        const w = Math.abs(eye.sx) * 4.75
        const h = eye.sy * 2.7
        const weight = Math.exp(-((outer / (w + 1)) ** 2 + ((y - ey + 0.62 * h) / (h + 2.1)) ** 2))
        const edge = Math.max(0, Math.min(1, outer / w))
        dx += eye.side * weight * edge * 2.55
        dy -= weight * (1 - 0.75 * edge) * (h * 0.9 + 0.65)
      }
      return [x + dx, y + dy]
    })
  }
}
