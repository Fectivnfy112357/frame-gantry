import { segmentFrame } from './frame.ts'
import { fail } from '../errors.ts'
import { clamp, deg, type Pt } from '../types.ts'
import { arr, num, obj, spec, type MemberSpec } from '../spec.ts'
import { linkageRig, rigParams, type Rig } from './rig.ts'

export function linkageFk(input: { rig: Rig; angles?: Record<string, number>; root?: [number, number] }) {
  const { segments } = linkageRig(input?.rig)
  const { angles = {}, root = [0, 0] } = input
  if (
    !Array.isArray(root) ||
    root.length !== 2 ||
    !root.every(Number.isFinite) ||
    !angles ||
    typeof angles !== 'object' ||
    Array.isArray(angles)
  )
    fail('E_AUTHORING_FK_INPUT', '/', 'expected finite origin and angle map')
  const ids = new Set(segments.map((s) => s.id))
  for (const [id, value] of Object.entries(angles)) {
    if (!ids.has(id)) fail('E_AUTHORING_FK_JOINT', '/angles/' + id, 'unknown segment')
    if (!Number.isFinite(value)) fail('E_AUTHORING_FK_ANGLE', '/angles/' + id, 'expected finite degrees')
  }
  const frames: Record<string, { root: Pt; end: Pt; angle: number; length: number }> = Object.create(null)
  const origin = { x: root[0], y: root[1] }
  for (const s of segments) {
    const parent = s.parent === undefined ? undefined : frames[s.parent]
    const frame = segmentFrame(parent?.end ?? origin, parent?.angle ?? 0, s.length, s.angle, {
      deltaAngle: Object.hasOwn(angles, s.id) ? angles[s.id]! : 0
    })
    if (!Number.isFinite(frame.end.x) || !Number.isFinite(frame.end.y))
      fail('E_AUTHORING_FK_INPUT', '/rig', 'non-finite endpoint')
    frames[s.id] = frame
  }
  return frames
}

export const FK_SPEC: MemberSpec = spec({
  name: 'linkage.fk',
  dir: 'linkage',
  summary: '平面连杆树累加局部转角，返回每段起止点、长度与绝对角度',
  level: 'L1',
  params: obj(
    {
      rig: rigParams,
      angles: obj({}, [], { additionalProperties: true }),
      root: arr(num(), { minItems: 2, maxItems: 2 })
    },
    ['rig']
  ),
  defaults: { angles: {}, root: [0, 0] },
  errors: [
    'E_AUTHORING_FK_INPUT',
    'E_AUTHORING_FK_JOINT',
    'E_AUTHORING_FK_ANGLE',
    'E_AUTHORING_RIG_INPUT',
    'E_AUTHORING_RIG_PARENT'
  ],
  since: '0.1.0'
})

export function linkageIk(input: {
  root: [number, number]
  target: [number, number]
  lengths: [number, number]
  poleHint?: [number, number]
}): { angles: [number, number]; mid: Pt; reachable: boolean; reach: number; residual: number } {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_IK_INPUT', '/', 'expected an object')
  const { root, target, lengths } = input
  if (
    input.poleHint != null &&
    (!Array.isArray(input.poleHint) || input.poleHint.length !== 2 || !input.poleHint.every(Number.isFinite))
  )
    fail('E_AUTHORING_IK_TARGET', '/poleHint', 'expected [x, y]')
  for (const [value, path] of [
    [root, '/root'],
    [target, '/target']
  ] as Array<[unknown, string]>) {
    if (!Array.isArray(value) || value.length !== 2 || !value.every((v) => Number.isFinite(v))) {
      fail('E_AUTHORING_IK_TARGET', path, 'expected [x, y]')
    }
  }
  if (!Array.isArray(lengths) || lengths.length !== 2 || !lengths.every((v) => Number.isFinite(v) && v > 0)) {
    fail('E_AUTHORING_IK_LENGTH', '/lengths', 'lengths must be two positive finite numbers')
  }
  const l1 = lengths[0] as number
  const l2 = lengths[1] as number
  const A: Pt = { x: root[0] as number, y: root[1] as number }
  const T: Pt = { x: target[0] as number, y: target[1] as number }
  const dx = T.x - A.x
  const dy = T.y - A.y
  const raw = Math.hypot(dx, dy)
  if (!Number.isFinite(raw)) fail('E_AUTHORING_IK_INPUT', '/target', 'distance from root is not representable')
  const min = Math.abs(l1 - l2)
  const max = l1 + l2
  // 归一化坐标换算后，相等的距离可能相差几个浮点末位。
  const roundoff = 8 * Number.EPSILON
  const rounding = Number.isFinite(max) ? roundoff * max : roundoff * l1 + roundoff * l2
  const d = Math.abs(raw - min) <= rounding ? min : Math.abs(raw - max) <= rounding ? max : clamp(raw, min, max)
  const reachable = raw <= max + rounding && raw >= min - rounding

  const baseAngle = Math.atan2(dy, dx)
  // 内边界是精确折返。把防除零偏移加在所有最短距离上会使折返关节离轴。
  // 等长且首尾重合时沿用垂直折叠的约定。
  let cosA: number
  if (d === min) cosA = Math.sign(l1 - l2)
  else if (d === max) cosA = 1
  else {
    // (l1² - l2² + d²) / (2 l1 d), factored and scaled before multiplication.
    // abs(l1 - l2) / d <= 1 in the interior; preserve the difference in caller units.
    const scale = Math.max(l1, l2, d)
    const a = l1 / scale
    const b = l2 / scale
    const cosine = (((l1 - l2) / d) * (a + b) + d / scale) / (2 * a)
    if (!Number.isFinite(cosine)) fail('E_AUTHORING_IK_INPUT', '/lengths', 'triangle angle is not representable')
    cosA = clamp(cosine, -1, 1)
  }
  const alpha = Math.acos(cosA)
  const side = (() => {
    if (!input.poleHint || raw === 0) return 1
    const [px, py] = input.poleHint
    let hx = px - A.x
    let hy = py - A.y
    if (!Number.isFinite(hx) || !Number.isFinite(hy)) {
      const scale = Math.max(Math.abs(px), Math.abs(py), Math.abs(A.x), Math.abs(A.y))
      hx = px / scale - A.x / scale
      hy = py / scale - A.y / scale
    }
    const scale = Math.max(Math.abs(hx), Math.abs(hy))
    if (scale === 0) return 1
    const cross = (dx / raw) * (hy / scale) - (dy / raw) * (hx / scale)
    return cross >= 0 ? 1 : -1
  })()
  const a1 = baseAngle + side * alpha
  const mx = l1 * Math.cos(a1)
  const my = l1 * Math.sin(a1)
  const M: Pt = { x: A.x + mx, y: A.y + my }
  if (!Number.isFinite(M.x) || !Number.isFinite(M.y))
    fail('E_AUTHORING_IK_INPUT', '/root', 'joint position is not representable')
  const sx = dx - mx
  const sy = dy - my
  // The second direction may still be meaningful for an out-of-reach target.
  const a2 =
    Number.isFinite(sx) && Number.isFinite(sy)
      ? Math.atan2(sy, sx)
      : Math.atan2(dy * 0.5 - my * 0.5, dx * 0.5 - mx * 0.5)
  // 第二段相对第一段的内角（度），正值 = 逆时针弯
  let relative = deg(a2 - a1)
  while (relative > 180) relative -= 360
  while (relative < -180) relative += 360
  return { angles: [deg(a1), relative], mid: M, reachable, reach: raw, residual: reachable ? 0 : Math.abs(raw - d) }
}

export const IK_SPEC: MemberSpec = spec({
  name: 'linkage.ik',
  dir: 'linkage',
  summary: '两段闭式 IK：根到目标 + 两段长度 → 关节角与中点；返回可达性和超出可达区间的距离 residual',
  level: 'L1',
  params: obj(
    {
      root: arr(num(), { minItems: 2, maxItems: 2 }),
      target: arr(num(), { minItems: 2, maxItems: 2 }),
      lengths: arr(num(), { minItems: 2, maxItems: 2 }),
      poleHint: { ...arr(num(), { minItems: 2, maxItems: 2 }), nullable: true }
    },
    ['root', 'target', 'lengths']
  ),
  defaults: { poleHint: null },
  errors: ['E_AUTHORING_IK_INPUT', 'E_AUTHORING_IK_TARGET', 'E_AUTHORING_IK_LENGTH'],
  since: '0.1.0'
})
