/**
 * 镜头四成员：`camera.rig`（机位骨架）、`camera.path`（轨迹 + 弧长参数，K-1 的 G-3 合并了 camera.at）、
 * `camera.match`（衔接校验）、`camera.dof`（景深参数化）。
 *
 * G-3 合并的判据是「同一份数据 + 同一套数学」：`camera.path` 与 `camera.at` 都只需要
 * 「样条点 + 弧长 s → 位姿」这一件事，分开写就会出现两张弧长表。所以本文件只有一份 3D 弧长表，
 * `s` 是**归一化弧长**（0..1），等速段直接用它，不需要在调用侧再算一次速度。
 *
 * 相机作用于父级作用域（架构附录 A）：这里只产出位姿，不产出节点的变换树。
 */
import { fail } from '../errors.ts'
import { at, clamp, type Pt } from '../types.ts'
import { arr, bool, num, obj, str, spec } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'

export const CAMERA_KINDS = ['dolly', 'pan', 'tilt', 'track', 'crane', 'orbit', 'handheld'] as const
export type CameraKind = (typeof CAMERA_KINDS)[number]
export type Vec3 = [number, number, number]

export interface CameraState {
  kind?: string
  position: Vec3
  target: Vec3
  fov: number
  roll: number
  up: Vec3
}

function vec3(value: unknown, path: string, code: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3 || !value.every((v) => Number.isFinite(v))) {
    fail(code, path, 'expected [x, y, z]')
  }
  return [value[0] as number, value[1] as number, value[2] as number]
}

const KIND_DEFAULTS: Record<CameraKind, { azimuth: number; elevation: number; factor: number }> = {
  dolly: { azimuth: 0, elevation: 0, factor: 1 },
  pan: { azimuth: 25, elevation: 0, factor: 1 },
  tilt: { azimuth: 0, elevation: 25, factor: 1 },
  track: { azimuth: 40, elevation: 5, factor: 1 },
  crane: { azimuth: 15, elevation: 45, factor: 1.2 },
  orbit: { azimuth: 60, elevation: 15, factor: 1 },
  handheld: { azimuth: 8, elevation: 3, factor: 1 }
}

export function cameraRig(input: {
  kind: CameraKind
  target: Vec3
  distance: number
  fov?: number
  roll?: number
  azimuth?: number
  elevation?: number
}): CameraState {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_CAMERA_INPUT', '/', 'expected an object')
  if (!(CAMERA_KINDS as readonly string[]).includes(input.kind)) {
    fail(
      'E_AUTHORING_CAMERA_KIND',
      '/kind',
      'unknown rig kind "' + String(input.kind) + '"; known: ' + CAMERA_KINDS.join(', ')
    )
  }
  const target = vec3(input.target, '/target', 'E_AUTHORING_CAMERA_TARGET')
  if (!Number.isFinite(input.distance) || input.distance <= 0) {
    fail('E_AUTHORING_CAMERA_DISTANCE', '/distance', 'distance must be positive')
  }
  const fov = input.fov ?? 35
  if (!Number.isFinite(fov) || fov <= 0 || fov >= 180)
    fail('E_AUTHORING_CAMERA_FOV', '/fov', 'fov must be within (0,180)')
  const roll = input.roll ?? 0
  if (!Number.isFinite(roll)) fail('E_AUTHORING_CAMERA_ROLL', '/roll', 'roll must be finite degrees')
  const defaults = KIND_DEFAULTS[input.kind]
  const azimuth = input.azimuth ?? defaults.azimuth
  const elevation = input.elevation ?? defaults.elevation
  const az = (azimuth * Math.PI) / 180
  const el = (elevation * Math.PI) / 180
  const distance = input.distance * defaults.factor
  // handheld：走 det 的确定性抖动不在这里（需要 seed 入参，见 D6 的烘焙）；此处只给骨架位姿
  const position: Vec3 = [
    target[0] + distance * Math.cos(el) * Math.sin(az),
    target[1] + distance * Math.sin(el),
    target[2] + distance * Math.cos(el) * Math.cos(az)
  ]
  return { kind: input.kind, position, target, fov, roll, up: [0, 1, 0] }
}

export interface CameraPathInput {
  spline: { points: Vec3[]; tension?: number; closed?: boolean }
  lookAt: { kind: 'point' | 'entity' | 'layer'; at: Vec3 }
  from?: number
  to?: number
  s: number
  segments?: number
  roll?: number
}

function sampleSpline3(points: Vec3[], tension: number, closed: boolean, segments: number): Vec3[] {
  const n = points.length
  if (n < 2) fail('E_AUTHORING_CAMERA_SPLINE', '/spline/points', 'camera path needs at least 2 points')
  if (!Number.isFinite(tension) || tension < 0 || tension > 1)
    fail('E_AUTHORING_CAMERA_SPLINE', '/spline/tension', 'tension must be within [0,1]')
  if (!Number.isInteger(segments) || segments < 1)
    fail('E_AUTHORING_CAMERA_SPLINE', '/segments', 'segments must be a positive integer')
  const pick = (i: number): Vec3 => at(points, closed ? ((i % n) + n) % n : Math.max(0, Math.min(n - 1, i)))
  const s = 1 - tension
  const out: Vec3[] = []
  const spans = closed ? n : n - 1
  for (let i = 0; i < spans; i++) {
    const p0 = pick(i - 1)
    const p1 = pick(i)
    const p2 = pick(i + 1)
    const p3 = pick(i + 2)
    for (let k = 0; k < segments; k++) {
      const t = k / segments
      const t2 = t * t
      const t3 = t2 * t
      const h00 = 2 * t3 - 3 * t2 + 1
      const h10 = t3 - 2 * t2 + t
      const h01 = -2 * t3 + 3 * t2
      const h11 = t3 - t2
      const out3: Vec3 = [0, 0, 0]
      for (let axis = 0; axis < 3; axis++) {
        const m1 = (s * ((p2[axis] as number) - (p0[axis] as number))) / 2
        const m2 = (s * ((p3[axis] as number) - (p1[axis] as number))) / 2
        out3[axis] = h00 * (p1[axis] as number) + h10 * m1 + h01 * (p2[axis] as number) + h11 * m2
      }
      out.push(out3)
    }
  }
  if (!closed) out.push(pick(n - 1))
  return out
}

function arcTable(samples: Vec3[]): { lengths: number[]; total: number } {
  const lengths = [0]
  let total = 0
  for (let i = 1; i < samples.length; i++) {
    const a = at(samples, i - 1)
    const b = at(samples, i)
    total += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    lengths.push(total)
  }
  return { lengths, total }
}

export function cameraPath(input: CameraPathInput): {
  position: Vec3
  target: Vec3
  roll: number
  s: number
  arcLength: number
} {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_CAMERA_INPUT', '/', 'expected an object')
  if (!Array.isArray(input.spline?.points) || input.spline.points.length < 2) {
    fail('E_AUTHORING_CAMERA_SPLINE', '/spline/points', 'expected at least 2 control points')
  }
  const points = input.spline.points.map((p, i) => vec3(p, '/spline/points/' + i, 'E_AUTHORING_CAMERA_SPLINE'))
  const from = input.from ?? 0
  const to = input.to ?? 1
  if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to > 1 || from > to) {
    fail('E_AUTHORING_CAMERA_RANGE', '/from', 'from/to must be within [0,1] and from <= to')
  }
  const s = input.s
  if (!Number.isFinite(s) || s < 0 || s > 1) fail('E_AUTHORING_CAMERA_S', '/s', 's must be within [0,1]')
  const lookAt = input.lookAt
  if (!lookAt || !['point', 'entity', 'layer'].includes(lookAt.kind)) {
    fail('E_AUTHORING_CAMERA_LOOKAT', '/lookAt/kind', 'lookAt.kind must be point | entity | layer')
  }
  const target = vec3(lookAt.at, '/lookAt/at', 'E_AUTHORING_CAMERA_LOOKAT')

  const samples = sampleSpline3(points, input.spline.tension ?? 0.5, input.spline.closed === true, input.segments ?? 12)
  const { lengths, total } = arcTable(samples)
  if (total <= 0) fail('E_AUTHORING_CAMERA_SPLINE', '/spline/points', 'path has zero arc length')
  const u = from + (to - from) * s
  const wanted = u * total
  let index = 0
  while (index < lengths.length - 2 && (at(lengths, index + 1) as number) < wanted) index += 1
  const l0 = at(lengths, index) as number
  const l1 = at(lengths, index + 1) as number
  const k = l1 - l0 <= 1e-12 ? 0 : clamp((wanted - l0) / (l1 - l0), 0, 1)
  const a = at(samples, index)
  const b = at(samples, index + 1)
  const position: Vec3 = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
  const roll = input.roll ?? 0
  return { position, target, roll, s, arcLength: total }
}

export function cameraMatch(input: { a: CameraState; b: CameraState; mode: 'same-axis' | 'reverse' | 'cross' }): {
  ok: boolean
  verdict: 'same-axis' | 'reverse' | 'cross'
  deviationDeg: number
} {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_CAMERA_MATCH', '/', 'expected an object')
  if (input.mode !== 'same-axis' && input.mode !== 'reverse' && input.mode !== 'cross') {
    fail('E_AUTHORING_CAMERA_MATCH', '/mode', 'mode must be same-axis | reverse | cross')
  }
  const dirOf = (state: CameraState): Vec3 => {
    const p = vec3(state?.position, '/position', 'E_AUTHORING_CAMERA_MATCH')
    const t = vec3(state?.target, '/target', 'E_AUTHORING_CAMERA_MATCH')
    const v: Vec3 = [t[0] - p[0], t[1] - p[1], t[2] - p[2]]
    const len = Math.hypot(v[0], v[1], v[2])
    if (len < 1e-12) fail('E_AUTHORING_CAMERA_MATCH', '/position', 'camera position equals target')
    return [v[0] / len, v[1] / len, v[2] / len]
  }
  const d1 = dirOf(input.a)
  const d2 = dirOf(input.b)
  const cos = clamp(d1[0] * d2[0] + d1[1] * d2[1] + d1[2] * d2[2], -1, 1)
  const deviationDeg = (Math.acos(cos) * 180) / Math.PI
  const verdict: 'same-axis' | 'reverse' | 'cross' =
    deviationDeg <= 10 ? 'same-axis' : deviationDeg >= 170 ? 'reverse' : 'cross'
  return { ok: verdict === input.mode, verdict, deviationDeg }
}

export function cameraDof(input: { focus: number; aperture: number; range: number }): {
  near: number
  far: number
  cocScale: number
} {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_DOF_INPUT', '/', 'expected an object')
  if (!Number.isFinite(input.focus) || input.focus <= 0)
    fail('E_AUTHORING_DOF_FOCUS', '/focus', 'focus must be positive')
  if (!Number.isFinite(input.aperture) || input.aperture <= 0)
    fail('E_AUTHORING_DOF_APERTURE', '/aperture', 'aperture must be positive')
  if (!Number.isFinite(input.range) || input.range <= 0)
    fail('E_AUTHORING_DOF_RANGE', '/range', 'range must be positive')
  const near = Math.max(0.01, input.focus - input.range / 2)
  const far = input.focus + input.range / 2
  return { near, far, cocScale: input.aperture / input.focus }
}

const lookAtSchema = obj({ kind: str(['point', 'entity', 'layer']), at: arr(num(), { minItems: 3, maxItems: 3 }) }, [
  'kind',
  'at'
])
const stateSchema = obj(
  {
    position: arr(num(), { minItems: 3, maxItems: 3 }),
    target: arr(num(), { minItems: 3, maxItems: 3 }),
    fov: num(),
    roll: num()
  },
  ['position', 'target']
)

export const CAMERA_RIG_SPEC: MemberSpec = spec({
  name: 'camera.rig',
  dir: 'motion',
  summary: '机位骨架（闭集 dolly/pan/tilt/track/crane/orbit/handheld → 位姿）；相机作用于父级作用域',
  level: 'L0',
  params: obj(
    {
      kind: str(CAMERA_KINDS),
      target: arr(num(), { minItems: 3, maxItems: 3 }),
      distance: num({ minimum: 0 }),
      fov: num({ minimum: 0, maximum: 180 }),
      roll: num(),
      azimuth: num(),
      elevation: num()
    },
    ['kind', 'target', 'distance'],
    {
      branchGroups: CAMERA_KINDS.map((kind) => ({
        id: 'camera-angle-default-' + kind,
        relation: 'conditional-default' as const,
        when: { member: 'kind', equals: kind },
        defaults: { azimuth: KIND_DEFAULTS[kind].azimuth, elevation: KIND_DEFAULTS[kind].elevation }
      }))
    }
  ),
  defaults: { fov: 35, roll: 0 },
  errors: [
    'E_AUTHORING_CAMERA_INPUT',
    'E_AUTHORING_CAMERA_KIND',
    'E_AUTHORING_CAMERA_TARGET',
    'E_AUTHORING_CAMERA_DISTANCE',
    'E_AUTHORING_CAMERA_FOV',
    'E_AUTHORING_CAMERA_ROLL'
  ],
  since: '0.1.0'
})

export const CAMERA_PATH_SPEC: MemberSpec = spec({
  name: 'camera.path',
  dir: 'motion',
  summary: '样条 + look-at → 弧长位姿（唯一一张 3D 弧长表；K-1 的 G-3 与 camera.at 合并）',
  level: 'L1',
  params: obj(
    {
      spline: obj(
        {
          points: arr(arr(num(), { minItems: 3, maxItems: 3 }), { minItems: 2 }),
          tension: num({ minimum: 0, maximum: 1 }),
          closed: bool()
        },
        ['points']
      ),
      lookAt: lookAtSchema,
      from: num({ minimum: 0, maximum: 1 }),
      to: num({ minimum: 0, maximum: 1 }),
      s: num({ minimum: 0, maximum: 1 }),
      segments: num({ minimum: 1 }),
      roll: num()
    },
    ['spline', 'lookAt', 's']
  ),
  defaults: { 'spline.tension': 0.5, from: 0, to: 1, segments: 12, roll: 0 },
  errors: [
    'E_AUTHORING_CAMERA_INPUT',
    'E_AUTHORING_CAMERA_SPLINE',
    'E_AUTHORING_CAMERA_RANGE',
    'E_AUTHORING_CAMERA_S',
    'E_AUTHORING_CAMERA_LOOKAT'
  ],
  since: '0.1.0'
})

export const CAMERA_MATCH_SPEC: MemberSpec = spec({
  name: 'camera.match',
  dir: 'motion',
  summary: '镜头衔接校验（同轴/反打/越轴）：返回判定与偏差角，不抛错',
  level: 'L1',
  params: obj({ a: stateSchema, b: stateSchema, mode: str(['same-axis', 'reverse', 'cross']) }, ['a', 'b', 'mode']),
  defaults: {},
  errors: ['E_AUTHORING_CAMERA_MATCH'],
  since: '0.1.0'
})

export const CAMERA_DOF_SPEC: MemberSpec = spec({
  name: 'camera.dof',
  dir: 'motion',
  summary: '景深参数化：对焦面/光圈/景深范围 → near/far/弥散系数（随帧可变，不走固定令牌）',
  level: 'L1',
  params: obj({ focus: num({ minimum: 0 }), aperture: num({ minimum: 0 }), range: num({ minimum: 0 }) }, [
    'focus',
    'aperture',
    'range'
  ]),
  defaults: {},
  errors: ['E_AUTHORING_DOF_INPUT', 'E_AUTHORING_DOF_FOCUS', 'E_AUTHORING_DOF_APERTURE', 'E_AUTHORING_DOF_RANGE'],
  since: '0.1.0'
})

export type CameraPoint = Pt
