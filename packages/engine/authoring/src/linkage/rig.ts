import { fail } from '../errors.ts'
import { rad, type Poly } from '../types.ts'
import { arr, num, obj, poly, spec, str, type MemberSpec } from '../spec.ts'

export interface Segment {
  id: string
  parent?: string
  length: number
  angle: number
}
export interface Rig {
  segments: readonly Segment[]
}

// 先验证有向森林，再按父级在前的顺序求解。所有无父级的段共享同一个安装原点。
export function linkageRig(input: Rig): Rig {
  const raw = input?.segments
  if (!Array.isArray(raw) || !raw.length || raw.length > 128)
    fail('E_AUTHORING_RIG_INPUT', '/segments', 'expected 1–128 segments')
  const nodes = new Map<string, Segment>()
  const indices = new Map<string, number>()
  for (const [i, s] of raw.entries()) {
    const path = '/segments/' + i
    if (
      !s ||
      typeof s !== 'object' ||
      Array.isArray(s) ||
      Object.keys(s).some((key) => !['id', 'parent', 'length', 'angle'].includes(key))
    )
      fail('E_AUTHORING_RIG_INPUT', path, 'expected id, optional parent, length and angle')
    if (typeof s.id !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(s.id) || nodes.has(s.id))
      fail('E_AUTHORING_RIG_INPUT', path + '/id', 'expected a unique segment name')
    if (!Number.isFinite(s.length) || s.length <= 0)
      fail('E_AUTHORING_RIG_INPUT', path + '/length', 'expected positive length')
    if (!Number.isFinite(s.angle)) fail('E_AUTHORING_RIG_INPUT', path + '/angle', 'expected finite degrees')
    indices.set(s.id, i)
    nodes.set(s.id, { ...s })
  }
  const active = new Set<string>(),
    done = new Set<string>(),
    segments: Segment[] = []
  function visit(s: Segment) {
    if (done.has(s.id)) return
    const path = '/segments/' + indices.get(s.id) + '/parent'
    if (active.has(s.id)) fail('E_AUTHORING_RIG_PARENT', path, 'cyclic linkage')
    active.add(s.id)
    if (s.parent !== undefined) {
      const parent = nodes.get(s.parent)
      if (!parent) fail('E_AUTHORING_RIG_PARENT', path, 'unknown parent segment')
      visit(parent)
    }
    active.delete(s.id)
    done.add(s.id)
    segments.push(s)
  }
  for (const s of nodes.values()) visit(s)
  return { segments }
}
export const rigParams = obj(
  {
    segments: arr(
      obj({ id: str(), parent: str(), length: num({ minimum: 0 }), angle: num() }, ['id', 'length', 'angle']),
      { minItems: 1, maxItems: 128 }
    )
  },
  ['segments']
)
export const RIG_SPEC: MemberSpec = spec({
  name: 'linkage.rig',
  dir: 'linkage',
  summary: '按父段、长度和相对角构建平面连杆树，检查重名、断链和环',
  level: 'L0',
  params: rigParams,
  defaults: {},
  errors: ['E_AUTHORING_RIG_INPUT', 'E_AUTHORING_RIG_PARENT'],
  since: '0.1.0'
})

export function linkageAttach(input: {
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
  if (!Array.isArray(offset) || offset.length !== 2 || !offset.every(Number.isFinite))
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

export const ATTACH_SPEC: MemberSpec = spec({
  name: 'linkage.attach',
  dir: 'linkage',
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
