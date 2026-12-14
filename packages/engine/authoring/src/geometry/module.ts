/**
 * 三维侧的三个求解成员：`geo.module`（模块化构件）、`geo.array`（阵列）、`geo.scatter`（确定性散布）。
 *
 * 为什么它们落在 `geometry/`：的 5 个子目录是**按隐藏的设计决定**切的，
 * 这三位与 `form.*` 共用同一件决定「参数 → 显式几何」。它们产出的是**规则的结果**（一组盒体与变换），
 * 不是模型文件；消费方是 `scene3d` 的 stageAssemble，不是在 authoring 里再造一份场景图。
 *
 * 一切随机都走 `@framegantry/det` 的种子流：同一 (seed,label) 任意时刻取到同一个值，
 * 因此散布结果与调用顺序无关（乱序 seek 与顺序出片一致）。
 */
import type { StageArray } from '@framegantry/schema'
import { rngStream } from '@framegantry/det'
import { fail } from '../errors.ts'
import { arr, num, obj, str, spec } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'

export type ModuleKind = 'wall' | 'column' | 'beam' | 'stair' | 'opening' | 'ramp' | 'rail'

export interface Box3 {
  kind: ModuleKind
  min: [number, number, number]
  max: [number, number, number]
  cutter?: true
}

const KIND_REQUIRED: Record<ModuleKind, string[]> = {
  wall: ['w', 'h', 't'],
  column: ['w', 'h'],
  beam: ['len', 'h', 't'],
  stair: ['steps', 'rise', 'run', 'width'],
  opening: ['w', 'h', 't'],
  ramp: ['len', 'width', 'rise'],
  rail: ['len', 'height', 'posts', 'width']
}

function readParams(kind: ModuleKind, params: unknown): Record<string, number> {
  if (typeof params !== 'object' || params === null) fail('E_AUTHORING_MODULE_PARAMS', '/params', 'expected an object')
  const rec = params as Record<string, unknown>
  const out: Record<string, number> = {}
  for (const key of KIND_REQUIRED[kind]) {
    const v = rec[key]
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      fail('E_AUTHORING_MODULE_PARAMS', '/params/' + key, 'kind "' + kind + '" needs a finite "' + key + '"')
    }
    out[key] = v
  }
  return out
}

function boxesFor(kind: ModuleKind, p: Record<string, number>): Box3[] {
  const half = (v: number) => v / 2
  if (kind === 'wall')
    return [
      {
        kind,
        min: [-half(p.w as number), 0, -half(p.t as number)],
        max: [half(p.w as number), p.h as number, half(p.t as number)]
      }
    ]
  if (kind === 'column') {
    return [
      {
        kind,
        min: [-half(p.w as number), 0, -half(p.w as number)],
        max: [half(p.w as number), p.h as number, half(p.w as number)]
      }
    ]
  }
  if (kind === 'beam')
    return [{ kind, min: [0, 0, -half(p.t as number)], max: [p.len as number, p.h as number, half(p.t as number)] }]
  if (kind === 'opening') {
    return [
      {
        kind,
        cutter: true,
        min: [-half(p.w as number), 0, -half(p.t as number)],
        max: [half(p.w as number), p.h as number, half(p.t as number)]
      }
    ]
  }
  if (kind === 'stair') {
    const steps = Math.round(p.steps as number)
    if (steps < 1) fail('E_AUTHORING_MODULE_PARAMS', '/params/steps', 'steps must be >= 1')
    const out: Box3[] = []
    for (let i = 0; i < steps; i++) {
      out.push({
        kind,
        min: [i * (p.run as number), i * (p.rise as number), -half(p.width as number)],
        max: [(i + 1) * (p.run as number), (i + 1) * (p.rise as number), half(p.width as number)]
      })
    }
    return out
  }
  if (kind === 'ramp') {
    const segments = 8
    const out: Box3[] = []
    for (let i = 0; i < segments; i++) {
      out.push({
        kind,
        min: [(i * (p.len as number)) / segments, (i * (p.rise as number)) / segments, -half(p.width as number)],
        max: [
          ((i + 1) * (p.len as number)) / segments,
          ((i + 1) * (p.rise as number)) / segments,
          half(p.width as number)
        ]
      })
    }
    return out
  }
  // rail：立柱 + 扶手
  const posts = Math.round(p.posts as number)
  if (posts < 1) fail('E_AUTHORING_MODULE_PARAMS', '/params/posts', 'posts must be >= 1')
  const out: Box3[] = []
  const gap = (p.len as number) / posts
  for (let i = 0; i < posts; i++) {
    out.push({
      kind,
      min: [i * gap, 0, -half(p.width as number)],
      max: [i * gap + (p.width as number), p.height as number, half(p.width as number)]
    })
  }
  out.push({
    kind,
    min: [0, p.height as number, -half(p.width as number)],
    max: [p.len as number, (p.height as number) * 1.08, half(p.width as number)]
  })
  return out
}

export function geoModule(input: {
  kind: ModuleKind
  params: Record<string, number>
  grid?: { cols: number; rows: number; spacing: [number, number] }
  openings?: Array<{ x: number; y: number; w: number; h: number }>
}): { kind: ModuleKind; boxes: Box3[] } {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_MODULE_INPUT', '/', 'expected an object')
  const kind = input.kind
  if (!(kind in KIND_REQUIRED)) fail('E_AUTHORING_MODULE_KIND', '/kind', 'unknown module kind "' + String(kind) + '"')
  const params = readParams(kind, input.params)
  const boxes = boxesFor(kind, params)

  if (kind === 'wall' && Array.isArray(input.openings)) {
    for (const [i, o] of input.openings.entries()) {
      if (![o.x, o.y, o.w, o.h].every((v) => typeof v === 'number' && Number.isFinite(v))) {
        fail('E_AUTHORING_MODULE_PARAMS', '/openings/' + i, 'opening needs finite x/y/w/h')
      }
      boxes.push({
        kind: 'opening',
        cutter: true,
        min: [o.x - o.w / 2, o.y, -(params.t as number) / 2],
        max: [o.x + o.w / 2, o.y + o.h, (params.t as number) / 2]
      })
    }
  }

  if (input.grid) {
    const { cols, rows, spacing } = input.grid
    if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) {
      fail('E_AUTHORING_MODULE_GRID', '/grid', 'cols/rows must be positive integers')
    }
    if (!Array.isArray(spacing) || spacing.length !== 2 || !spacing.every((v) => Number.isFinite(v))) {
      fail('E_AUTHORING_MODULE_GRID', '/grid/spacing', 'spacing must be [sx, sz]')
    }
    const base = [...boxes]
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        if (c === 0 && r === 0) continue
        for (const box of base) {
          boxes.push({
            kind: box.kind,
            ...(box.cutter ? { cutter: true as const } : {}),
            min: [box.min[0] + c * (spacing[0] as number), box.min[1], box.min[2] + r * (spacing[1] as number)],
            max: [box.max[0] + c * (spacing[0] as number), box.max[1], box.max[2] + r * (spacing[1] as number)]
          })
        }
      }
    }
  }
  return { kind, boxes }
}

export interface InstanceTransform {
  translate: [number, number, number]
  rotationY: number
}

export function geoArray(input: StageArray): { count: number; transforms: InstanceTransform[] } {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_ARRAY_INPUT', '/', 'expected an object')
  const count = input.count
  if (!Number.isInteger(count) || count < 1)
    fail('E_AUTHORING_ARRAY_COUNT', '/count', 'count must be a positive integer')
  const step = input.step
  if (
    (input.kind !== 'ring' || step !== undefined) &&
    (!Array.isArray(step) || step.length !== 3 || !step.every((v) => Number.isFinite(v)))
  ) {
    fail('E_AUTHORING_ARRAY_STEP', '/step', 'step must be [x, y, z]')
  }
  const origin = input.origin === undefined ? [0, 0, 0] : input.origin
  if (!Array.isArray(origin) || origin.length !== 3 || !origin.every(Number.isFinite))
    fail('E_AUTHORING_ARRAY_ORIGIN', '/origin', 'origin must be [x, y, z]')
  const kind = input.kind === undefined ? 'linear' : input.kind
  if (kind !== 'linear' && kind !== 'ring') fail('E_AUTHORING_ARRAY_KIND', '/kind', 'kind must be linear | ring')

  const radius = input.radius
  if (
    (kind === 'ring' || radius !== undefined) &&
    (typeof radius !== 'number' || !Number.isFinite(radius) || radius <= 0)
  )
    fail('E_AUTHORING_ARRAY_RADIUS', '/radius', 'radius must be positive and is required for ring arrays')
  const transforms: InstanceTransform[] = []
  for (let i = 0; i < count; i++) {
    if (input.kind !== 'ring') {
      transforms.push({
        translate: [
          (origin[0] as number) + input.step[0] * i,
          (origin[1] as number) + input.step[1] * i,
          (origin[2] as number) + input.step[2] * i
        ],
        rotationY: 0
      })
    } else {
      const a = (2 * Math.PI * i) / count
      transforms.push({
        translate: [
          (origin[0] as number) + Math.cos(a) * input.radius,
          origin[1] as number,
          (origin[2] as number) + Math.sin(a) * input.radius
        ],
        rotationY: a
      })
    }
  }
  return { count, transforms }
}

export function geoScatter(input: {
  count: number
  region: { min: [number, number, number]; max: [number, number, number] }
  seed: number
  avoid?: Array<{ center: [number, number, number]; radius: number }>
}): { points: Array<[number, number, number]> } {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_SCATTER_INPUT', '/', 'expected an object')
  const count = input.count
  if (!Number.isInteger(count) || count < 1)
    fail('E_AUTHORING_SCATTER_COUNT', '/count', 'count must be a positive integer')
  if (!Number.isFinite(input.seed)) fail('E_AUTHORING_SCATTER_SEED', '/seed', 'seed must be finite')
  const region = input.region
  if (!region || !Array.isArray(region.min) || !Array.isArray(region.max)) {
    fail('E_AUTHORING_SCATTER_REGION', '/region', 'region needs min/max [x,y,z]')
  }
  for (let k = 0; k < 3; k++) {
    if (
      !(Number.isFinite(region.min[k]) && Number.isFinite(region.max[k])) ||
      (region.min[k] as number) > (region.max[k] as number)
    ) {
      fail('E_AUTHORING_SCATTER_REGION', '/region', 'axis ' + k + ' needs finite min <= max')
    }
  }
  const avoid = input.avoid ?? []
  avoid.forEach((a, i) => {
    if (!Array.isArray(a.center) || a.center.length !== 3 || !Number.isFinite(a.radius) || a.radius < 0) {
      fail('E_AUTHORING_SCATTER_AVOID', '/avoid/' + i, 'avoid needs center [x,y,z] and radius >= 0')
    }
  })

  const stream = rngStream(input.seed, 'geo.scatter')
  const points: Array<[number, number, number]> = []
  let attempt = 0
  while (points.length < count) {
    if (attempt > count * 64) {
      fail(
        'E_AUTHORING_SCATTER_BUDGET',
        '/avoid',
        'could not place ' + count + ' points avoiding ' + avoid.length + ' regions in ' + attempt + ' attempts'
      )
    }
    const u = stream.at(attempt * 3)
    const v = stream.at(attempt * 3 + 1)
    const w = stream.at(attempt * 3 + 2)
    attempt += 1
    const p: [number, number, number] = [
      (region.min[0] as number) + u * ((region.max[0] as number) - (region.min[0] as number)),
      (region.min[1] as number) + v * ((region.max[1] as number) - (region.min[1] as number)),
      (region.min[2] as number) + w * ((region.max[2] as number) - (region.min[2] as number))
    ]
    const blocked = avoid.some((a) => {
      const dx = p[0] - a.center[0]
      const dy = p[1] - a.center[1]
      const dz = p[2] - a.center[2]
      return Math.hypot(dx, dy, dz) < a.radius
    })
    if (!blocked) points.push(p)
  }
  return { points }
}

export const MODULE_SPEC: MemberSpec = spec({
  name: 'geo.module',
  dir: 'geometry',
  summary: '模块化构件：墙/柱/梁/台阶/开口/坡道/栏杆按参数与规则生成盒体；开口是 cutter，不是删除',
  level: 'L0',
  params: obj(
    {
      kind: str(['wall', 'column', 'beam', 'stair', 'opening', 'ramp', 'rail']),
      params: obj({}),
      grid: obj(
        { cols: num({ minimum: 1 }), rows: num({ minimum: 1 }), spacing: arr(num(), { minItems: 2, maxItems: 2 }) },
        ['cols', 'rows', 'spacing']
      ),
      openings: arr(obj({ x: num(), y: num(), w: num(), h: num() }, ['x', 'y', 'w', 'h']))
    },
    ['kind', 'params']
  ),
  // 可选参数的默认值：1×1 网格 = 不复制；空 openings = 不开洞（两者与「不写」行为一致）
  defaults: { grid: { cols: 1, rows: 1, spacing: [0, 0] }, openings: [] },
  errors: [
    'E_AUTHORING_MODULE_INPUT',
    'E_AUTHORING_MODULE_KIND',
    'E_AUTHORING_MODULE_PARAMS',
    'E_AUTHORING_MODULE_GRID'
  ],
  since: '0.1.0'
})

export const ARRAY_SPEC: MemberSpec = spec({
  name: 'geo.array',
  dir: 'geometry',
  summary: '阵列复制（线性/环形）→ 显式变换列表；instance 只吃这份列表，不自己算位置',
  level: 'L0',
  params: obj(
    {
      count: num({ minimum: 1 }),
      step: arr(num(), { minItems: 3, maxItems: 3 }),
      kind: str(['linear', 'ring']),
      radius: num({ minimum: 0 }),
      origin: arr(num(), { minItems: 3, maxItems: 3 })
    },
    ['count'],
    {
      branchGroups: [
        { id: 'default-step', relation: 'requires', when: { member: 'kind', present: false }, members: ['step'] },
        { id: 'linear-step', relation: 'requires', when: { member: 'kind', equals: 'linear' }, members: ['step'] },
        { id: 'ring-radius', relation: 'requires', when: { member: 'kind', equals: 'ring' }, members: ['radius'] }
      ]
    }
  ),
  defaults: { kind: 'linear', origin: [0, 0, 0] },
  errors: [
    'E_AUTHORING_ARRAY_INPUT',
    'E_AUTHORING_ARRAY_COUNT',
    'E_AUTHORING_ARRAY_STEP',
    'E_AUTHORING_ARRAY_ORIGIN',
    'E_AUTHORING_ARRAY_KIND',
    'E_AUTHORING_ARRAY_RADIUS'
  ],
  since: '0.1.0'
})

export const SCATTER_SPEC: MemberSpec = spec({
  name: 'geo.scatter',
  dir: 'geometry',
  summary: '确定性散布（可避开包围球）：同一 seed 任意时刻同一组点',
  level: 'L0',
  params: obj(
    {
      count: num({ minimum: 1 }),
      region: obj({ min: arr(num(), { minItems: 3, maxItems: 3 }), max: arr(num(), { minItems: 3, maxItems: 3 }) }, [
        'min',
        'max'
      ]),
      seed: num(),
      avoid: arr(
        obj({ center: arr(num(), { minItems: 3, maxItems: 3 }), radius: num({ minimum: 0 }) }, ['center', 'radius'])
      )
    },
    ['count', 'region', 'seed']
  ),
  // 空 avoid = 不避开任何区域（与「不写」等价）
  defaults: { avoid: [] },
  errors: [
    'E_AUTHORING_SCATTER_INPUT',
    'E_AUTHORING_SCATTER_COUNT',
    'E_AUTHORING_SCATTER_SEED',
    'E_AUTHORING_SCATTER_REGION',
    'E_AUTHORING_SCATTER_AVOID',
    'E_AUTHORING_SCATTER_BUDGET'
  ],
  since: '0.1.0'
})
