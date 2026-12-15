import { figureIk } from './kinematics.ts'
import { basis, mix, offset, rad, type Point } from './brush.ts'
import type { Design } from './design.ts'
function reach(root: Point, length: number, angle: number): Point {
  return offset(root, length * Math.sin(rad * angle), length * Math.cos(rad * angle))
}
// 角度相对图像竖直方向。漂浮时双腿延续躯干轴线，支撑姿态只抬一侧腿。
function legAngles(d: Design, side: number, lean: number): Point {
  if (d.subject === 'floating') return [-lean + side * 4, -lean + side * 4 + 2]
  const e = d.energy
  switch (d.pose) {
    case 'dash':
      return side < 0 ? [-28 - 43 * e, -13 - 38 * e] : [10 + 24 * e, 73 + 46 * e]
    case 'balance': {
      const a = side < 0 ? -48 - 55 * e : 2
      return [a, a + 4]
    }
    case 'stroll': {
      const a = side * (7 + 12 * e)
      return [a, a + 4]
    }
    case 'sing':
      return [side * 5 - 5, side * 5 - 3]
    case 'pray':
      return [side * 2, side * 3]
    case 'rest':
      return [4 * side, 4 * side + 2]
  }
}
export function skeleton(d: Design) {
  const e = d.energy,
    floating = d.subject === 'floating'
  const lean =
    d.subject === 'bust' || d.subject === 'eye'
      ? 0
      : floating
        ? 36
        : d.pose === 'dash'
          ? -10 - 13 * e
          : d.pose === 'balance'
            ? 7
            : d.pose === 'sing'
              ? -6
              : 2
  const scale = 0.88 + d.stature * 0.24
  const breadth = 0.81 + d.build * 0.38
  const trunk = basis([0, 0], lean, breadth, scale)
  const contact = trunk([0, -116 - 35 * e])
  const palm = basis(contact, lean)
  const head = trunk([0, -278])
  const limbs = [-1, 1].map((side) => {
    const hip = trunk([side * 23, -13])
    const shoulder = trunk([side * 78, -173])
    const [first, second] = legAngles(d, side, lean)
    const knee = reach(hip, scale * 163, first),
      foot = reach(knee, scale * 185, second)
    const upper = scale * (d.pose === 'sing' ? 64 : 103),
      lower = scale * 96
    const angle = floating
      ? side * (37 + 29 * e)
      : d.pose === 'dash'
        ? side * (33 + 20 * e)
        : d.pose === 'balance'
          ? side * (82 + 22 * e)
          : side * 9
    let elbow = reach(shoulder, upper, angle - lean)
    let wrist = reach(elbow, lower, angle - lean + (d.pose === 'dash' ? -81 : d.pose === 'balance' ? side * 23 : 0))
    if (d.pose === 'pray' || d.pose === 'sing' || (d.prop === 'umbrella' && side < 0)) {
      const target =
        d.prop === 'umbrella' && side < 0
          ? trunk([-113, -119 - 32 * e])
          : d.pose === 'pray'
            ? palm([side * 9, 0])
            : basis(head, lean + d.tilt)([side * (34 + 9 * e), 65])
      const joint = figureIk({ root: shoulder, target, lengths: [upper, lower], poleHint: offset(shoulder, 0, 110) })
      elbow = [joint.mid.x, joint.mid.y]
      wrist = joint.reachable
        ? target
        : mix(elbow, target, lower / Math.hypot(target[0] - elbow[0], target[1] - elbow[1]))
    }
    return { side, hip, knee, foot, shoulder, elbow, wrist, lean }
  })
  return { head, trunk, limbs, scale, breadth, lean }
}
