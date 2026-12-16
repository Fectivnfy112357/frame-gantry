/**
 * `figure.fk`（正向运动学：关节角 → 世界位姿）与 `figure.ik`（两段闭式解：末端落到目标点）。
 *
 * 两段 IK 用教科书闭式解，不迭代：同一输入一定得到同一输出，且「够不到」是可判定的
 * （`reachable=false` 而不是悄悄把末端贴到目标上）。角度入参用度、返回用度。
 */
import { fail } from '../errors.ts'
import { clamp, deg, dist, rad, type Pt } from '../types.ts'
import { arr, num, obj, spec } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'
import type { FigureRig } from './rig.ts'

export function figureFk(input: { rig: FigureRig; angles: Record<string, number>; root?: [number, number] }): {
  joints: Record<string, Pt>
  angles: Record<string, number>
} {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_FK_INPUT', '/', 'expected an object')
  const rig = input.rig
  if (!rig || typeof rig !== 'object' || !rig.joints || !Array.isArray(rig.bones)) {
    fail('E_AUTHORING_FK_RIG', '/rig', 'fk needs a rig produced by figure.rig (joints + bones)')
  }
  const angles = input.angles ?? {}
  for (const [joint, value] of Object.entries(angles)) {
    if (!(joint in rig.joints)) fail('E_AUTHORING_FK_JOINT', '/angles/' + joint, 'unknown joint "' + joint + '"')
    if (!Number.isFinite(value)) fail('E_AUTHORING_FK_ANGLE', '/angles/' + joint, 'angle must be finite degrees')
  }
  const rootJoint = 'hip' in rig.joints ? 'hip' : rig.bones[0]?.[0]
  if (!rootJoint) fail('E_AUTHORING_FK_RIG', '/rig/bones', 'rig has no bones')

  const children = new Map<string, string[]>()
  for (const [from, to] of rig.bones) {
    const list = children.get(from)
    if (list) list.push(to)
    else children.set(from, [to])
  }

  const worlds: Record<string, Pt> = {}
  const origin = input.root ?? [rig.joints[rootJoint]?.x ?? 0, rig.joints[rootJoint]?.y ?? 0]
  worlds[rootJoint] = { x: origin[0] as number, y: origin[1] as number }
  const queue: Array<{ joint: string; accum: number }> = [{ joint: rootJoint, accum: angles[rootJoint] ?? 0 }]
  while (queue.length > 0) {
    const { joint, accum } = queue.shift() as { joint: string; accum: number }
    const parentWorld = worlds[joint] as Pt
    const parentRest = rig.joints[joint] as Pt
    for (const child of children.get(joint) ?? []) {
      const childRest = rig.joints[child] as Pt
      const dx = childRest.x - parentRest.x
      const dy = childRest.y - parentRest.y
      const theta = rad(accum)
      const cos = Math.cos(theta)
      const sin = Math.sin(theta)
      worlds[child] = { x: parentWorld.x + cos * dx - sin * dy, y: parentWorld.y + sin * dx + cos * dy }
      queue.push({ joint: child, accum: accum + (angles[child] ?? 0) })
    }
  }
  // 根关节的 rest 位置被 origin 取代：子关节已经由「origin + 旋转后的 rest 偏移」得到，
  // 不再做第二次平移（否则位移会被加两遍）。
  return { joints: worlds, angles: { ...angles } }
}

export function figureIk(input: {
  root: [number, number]
  target: [number, number]
  lengths: [number, number]
  poleHint?: [number, number]
}): { angles: [number, number]; mid: Pt; reachable: boolean; reach: number } {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_IK_INPUT', '/', 'expected an object')
  const { root, target, lengths } = input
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
  const raw = dist(A, T)
  const min = Math.abs(l1 - l2)
  const max = l1 + l2
  // 归一化坐标换算后，相等的距离可能相差几个浮点末位。
  const rounding = 8 * Number.EPSILON * max
  const d = Math.abs(raw - min) <= rounding ? min : Math.abs(raw - max) <= rounding ? max : clamp(raw, min, max)
  const reachable = raw <= max + 1e-9 && raw >= min - rounding

  const baseAngle = Math.atan2(T.y - A.y, T.x - A.x)
  // 内边界是精确折返。把防除零偏移加在所有最短距离上会使折返关节离轴。
  // 等长且首尾重合时沿用垂直折叠的约定。
  const cosA = d === min ? Math.sign(l1 - l2) : d === max ? 1 : clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1)
  const alpha = Math.acos(cosA)
  const side = (() => {
    if (!input.poleHint) return 1
    const [px, py] = input.poleHint
    const cross = (T.x - A.x) * (py - A.y) - (T.y - A.y) * (px - A.x)
    return cross >= 0 ? 1 : -1
  })()
  const a1 = baseAngle + side * alpha
  const M: Pt = { x: A.x + l1 * Math.cos(a1), y: A.y + l1 * Math.sin(a1) }
  const a2 = Math.atan2(T.y - M.y, T.x - M.x)
  // 第二段相对第一段的内角（度），正值 = 逆时针弯
  let relative = deg(a2 - a1)
  while (relative > 180) relative -= 360
  while (relative < -180) relative += 360
  return { angles: [deg(a1), relative], mid: M, reachable, reach: raw }
}

export const FK_SPEC: MemberSpec = spec({
  name: 'figure.fk',
  dir: 'figure',
  summary: '关节角（度）→ 世界位姿；按骨段从根关节累加旋转，未知关节具名报错',
  level: 'L1',
  params: obj(
    {
      rig: obj(
        { height: num(), headRatio: num(), joints: obj({}), bones: arr(arr(num(), { minItems: 2, maxItems: 2 })) },
        ['joints', 'bones']
      ),
      angles: obj({}, [], { description: '关节名 → 角度（度）' }),
      root: arr(num(), { minItems: 2, maxItems: 2 })
    },
    ['rig'],
    {
      branchGroups: [
        {
          id: 'root-from-rig',
          relation: 'derived-default',
          members: ['root'],
          from: 'rig.joints[hip] or rig.bones[0][0]'
        }
      ]
    }
  ),
  defaults: { angles: {} },
  errors: ['E_AUTHORING_FK_INPUT', 'E_AUTHORING_FK_RIG', 'E_AUTHORING_FK_JOINT', 'E_AUTHORING_FK_ANGLE'],
  since: '0.1.0'
})

export const IK_SPEC: MemberSpec = spec({
  name: 'figure.ik',
  dir: 'figure',
  summary: '两段闭式 IK：根到目标 + 两段长度 → 关节角与中点；够不到时 reachable=false 而不是贴上去',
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
