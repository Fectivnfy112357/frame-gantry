/**
 * `figure.rig`：比例骨架（由比例参数生成关节位置）与 `figure.attach`（部件绑定到关节）。
 *
 * 约定：2D、y 轴向上、单位为 design-space 的一格；比例一律相对身高（1 = 全身高）。
 * 「比例参数」是作者面最重要的表达力：图形作者写的是「七头身」「肩宽 0.24」，
 * 不是一串坐标——这条约定让 D4 的 CharacterDoc 可以只存比例表。
 */
import { fail } from '../errors.ts'
import { rad, type Poly, type Pt } from '../types.ts'
import { arr, num, obj, poly, spec, str } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'

export interface RigProportions {
  height?: number
  headRatio?: number
  shoulderRatio?: number
  armRatio?: number
  legRatio?: number
}

export interface FigureRig {
  units: 'design'
  height: number
  headRatio: number
  joints: Record<string, Pt>
  bones: Array<[string, string]>
}

const DEFAULT_PROPORTIONS: Required<RigProportions> = {
  height: 7,
  headRatio: 1 / 7,
  shoulderRatio: 0.24,
  armRatio: 0.18,
  legRatio: 0.47
}

export function figureRig(input: { proportions?: RigProportions; units?: 'design' }): FigureRig {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_RIG_INPUT', '/', 'expected an object')
  if (input.units !== undefined && input.units !== 'design')
    fail('E_AUTHORING_RIG_UNITS', '/units', 'only "design" is supported')
  const p = { ...DEFAULT_PROPORTIONS, ...(input.proportions ?? {}) }
  for (const [key, value] of Object.entries(p)) {
    if (!Number.isFinite(value)) fail('E_AUTHORING_RIG_PROPORTION', '/proportions/' + key, key + ' must be finite')
  }
  if (p.height <= 0) fail('E_AUTHORING_RIG_PROPORTION', '/proportions/height', 'height must be positive')
  if (p.headRatio <= 0 || p.headRatio > 0.5) {
    fail('E_AUTHORING_RIG_PROPORTION', '/proportions/headRatio', 'headRatio must be within (0,0.5]')
  }
  if (p.legRatio <= 0 || p.legRatio >= 1)
    fail('E_AUTHORING_RIG_PROPORTION', '/proportions/legRatio', 'legRatio must be within (0,1)')

  const H = p.height
  const hipY = H * p.legRatio
  const kneeY = hipY * 0.55
  const chestY = hipY + H * 0.18
  const neckY = H * (1 - p.headRatio) - H * 0.02
  const headY = H * (1 - p.headRatio / 2)
  const shoulderX = (H * p.shoulderRatio) / 2
  const armX = (H * p.armRatio) / 2 + H * 0.04

  const joints: Record<string, Pt> = {
    root: { x: 0, y: hipY },
    hip: { x: 0, y: hipY },
    chest: { x: 0, y: chestY },
    neck: { x: 0, y: neckY },
    head: { x: 0, y: headY },
    shoulderL: { x: -shoulderX, y: neckY - H * 0.01 },
    shoulderR: { x: shoulderX, y: neckY - H * 0.01 },
    elbowL: { x: -armX, y: chestY },
    elbowR: { x: armX, y: chestY },
    handL: { x: -armX, y: hipY + H * 0.02 },
    handR: { x: armX, y: hipY + H * 0.02 },
    kneeL: { x: -H * 0.06, y: kneeY },
    kneeR: { x: H * 0.06, y: kneeY },
    footL: { x: -H * 0.06, y: 0 },
    footR: { x: H * 0.06, y: 0 }
  }

  const bones: Array<[string, string]> = [
    ['hip', 'chest'],
    ['chest', 'neck'],
    ['neck', 'head'],
    ['chest', 'shoulderL'],
    ['chest', 'shoulderR'],
    ['shoulderL', 'elbowL'],
    ['shoulderR', 'elbowR'],
    ['elbowL', 'handL'],
    ['elbowR', 'handR'],
    ['hip', 'kneeL'],
    ['hip', 'kneeR'],
    ['kneeL', 'footL'],
    ['kneeR', 'footR']
  ]

  return { units: 'design', height: H, headRatio: p.headRatio, joints, bones }
}

export function figureAttach(input: {
  part: Poly
  joint: [number, number]
  offset?: [number, number]
  rotation?: number
}): { polygon: Poly; transform: [number, number, number, number, number, number] } {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_ATTACH_INPUT', '/', 'expected an object')
  if (!Array.isArray(input.part) || input.part.length < 2)
    fail('E_AUTHORING_ATTACH_INPUT', '/part', 'expected at least 2 points')
  const joint = input.joint
  if (!Array.isArray(joint) || joint.length !== 2 || !joint.every((v) => Number.isFinite(v))) {
    fail('E_AUTHORING_ATTACH_JOINT', '/joint', 'joint must be [x, y]')
  }
  const offset = input.offset ?? [0, 0]
  if (!Array.isArray(offset) || offset.length !== 2)
    fail('E_AUTHORING_ATTACH_OFFSET', '/offset', 'offset must be [dx, dy]')
  const rotation = input.rotation ?? 0
  if (!Number.isFinite(rotation)) fail('E_AUTHORING_ATTACH_ROTATION', '/rotation', 'rotation must be finite degrees')
  const theta = rad(rotation)
  const cos = Math.cos(theta)
  const sin = Math.sin(theta)
  const jx = joint[0] as number
  const jy = joint[1] as number
  const tx = offset[0] as number
  const ty = offset[1] as number
  const polygon = input.part.map((p) => {
    const dx = p.x - jx
    const dy = p.y - jy
    return { x: cos * dx - sin * dy + jx + tx, y: sin * dx + cos * dy + jy + ty }
  })
  const e = jx + tx - (cos * jx - sin * jy)
  const f = jy + ty - (sin * jx + cos * jy)
  return { polygon, transform: [cos, sin, -sin, cos, e, f] }
}

export const RIG_SPEC: MemberSpec = spec({
  name: 'figure.rig',
  dir: 'figure',
  summary: '比例骨架：由身高与比例表（头身比/肩宽/臂展/腿长）生成关节与骨段，不要求作者写坐标',
  level: 'L0',
  params: obj(
    {
      proportions: obj(
        {
          height: num({ minimum: 0 }),
          headRatio: num({ minimum: 0, maximum: 0.5 }),
          shoulderRatio: num({ minimum: 0, maximum: 1 }),
          armRatio: num({ minimum: 0, maximum: 1 }),
          legRatio: num({ minimum: 0, maximum: 1 })
        },
        []
      ),
      units: str(['design'])
    },
    []
  ),
  defaults: { proportions: { ...DEFAULT_PROPORTIONS }, units: 'design' },
  errors: ['E_AUTHORING_RIG_INPUT', 'E_AUTHORING_RIG_UNITS', 'E_AUTHORING_RIG_PROPORTION'],
  since: '0.1.0'
})

export const ATTACH_SPEC: MemberSpec = spec({
  name: 'figure.attach',
  dir: 'figure',
  summary: '部件绑定到关节：绕关节旋转 + 偏移，返回变换矩阵（2D 仿射 [a,b,c,d,e,f]）',
  level: 'L0',
  params: obj(
    {
      part: poly(2),
      joint: arr(num(), { minItems: 2, maxItems: 2 }),
      offset: arr(num(), { minItems: 2, maxItems: 2 }),
      rotation: num()
    },
    ['part', 'joint']
  ),
  defaults: { offset: [0, 0], rotation: 0 },
  errors: [
    'E_AUTHORING_ATTACH_INPUT',
    'E_AUTHORING_ATTACH_JOINT',
    'E_AUTHORING_ATTACH_OFFSET',
    'E_AUTHORING_ATTACH_ROTATION'
  ],
  since: '0.1.0'
})
