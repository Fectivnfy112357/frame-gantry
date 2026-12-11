/**
 * 材质与灯光三成员：`material.grade` / `material.surface` / `light.rig`。
 *
 * 为什么档位是闭集：设计 §2.11.4 的「档位枚举封闭」判据要求 `material.grade` 与 `light.rig`
 * 的取值必须可枚举，不许开放字符串——开放字符串会让「画质变差」无法归因到某一条声明。
 *
 * `material.grade` 对应一个实测缺口（前报告 S6 的 S5）：纸白被主光压成中灰，因为材质只有 PBR 一条路。
 * `unlit` / `flat` 是「风格化渲染」的最小充分条件，不是「又一个参数」。
 */
import { rngStream } from '@framegantry/det'
import { fail } from '../errors.ts'
import { clamp } from '../types.ts'
import { arr, num, obj, str, spec } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'

export const MATERIAL_GRADES = ['unlit', 'flat', 'pbr-basic', 'pbr-full'] as const

export function materialGrade(input: {
  grade: (typeof MATERIAL_GRADES)[number]
  base: string
  roughness?: number
  metalness?: number
}): { grade: string; params: { base: string; roughness: number; metalness: number } } {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_MATERIAL_INPUT', '/', 'expected an object')
  if (!(MATERIAL_GRADES as readonly string[]).includes(input.grade)) {
    fail(
      'E_AUTHORING_MATERIAL_GRADE',
      '/grade',
      'unknown grade "' + String(input.grade) + '"; known: ' + MATERIAL_GRADES.join(', ')
    )
  }
  if (typeof input.base !== 'string' || input.base.length === 0) {
    fail('E_AUTHORING_MATERIAL_BASE', '/base', 'base must be a non-empty token name')
  }
  const roughness = input.roughness ?? (input.grade === 'unlit' || input.grade === 'flat' ? 1 : 0.6)
  const metalness = input.metalness ?? 0
  if (!Number.isFinite(roughness) || roughness < 0 || roughness > 1) {
    fail('E_AUTHORING_MATERIAL_RANGE', '/roughness', 'roughness must be within [0,1]')
  }
  if (!Number.isFinite(metalness) || metalness < 0 || metalness > 1) {
    fail('E_AUTHORING_MATERIAL_RANGE', '/metalness', 'metalness must be within [0,1]')
  }
  // unlit 不受光照影响：把 roughness/metalness 归一，避免「声明了但没人读」的字段（G25 的字段消费方判据）
  if (input.grade === 'unlit') return { grade: input.grade, params: { base: input.base, roughness: 1, metalness: 0 } }
  return { grade: input.grade, params: { base: input.base, roughness, metalness } }
}

export const SURFACE_NOISES = ['value', 'fbm', 'worley'] as const

export function materialSurface(input: {
  noise: (typeof SURFACE_NOISES)[number]
  scale: number
  amount: number
  seed: number
  samples?: number
}): { noise: string; scale: number; amount: number; samples: number[] } {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_SURFACE_INPUT', '/', 'expected an object')
  if (!(SURFACE_NOISES as readonly string[]).includes(input.noise)) {
    fail('E_AUTHORING_SURFACE_NOISE', '/noise', 'unknown noise "' + String(input.noise) + '"')
  }
  if (!Number.isFinite(input.scale) || input.scale <= 0)
    fail('E_AUTHORING_SURFACE_SCALE', '/scale', 'scale must be positive')
  if (!Number.isFinite(input.amount) || input.amount < 0 || input.amount > 1) {
    fail('E_AUTHORING_SURFACE_AMOUNT', '/amount', 'amount must be within [0,1]')
  }
  if (!Number.isFinite(input.seed)) fail('E_AUTHORING_SURFACE_SEED', '/seed', 'seed must be finite')
  const count = input.samples ?? 16
  if (!Number.isInteger(count) || count < 1 || count > 4096)
    fail('E_AUTHORING_SURFACE_SAMPLES', '/samples', 'samples must be an integer within [1,4096]')

  const stream = rngStream(input.seed, 'material.surface')
  const samples: number[] = []
  for (let i = 0; i < count; i++) {
    if (input.noise === 'value') {
      samples.push(Number(((stream.at(i) * 2 - 1) * input.amount).toFixed(6)))
      continue
    }
    if (input.noise === 'fbm') {
      let v = 0
      let amp = 1
      let norm = 0
      for (let o = 0; o < 4; o++) {
        v += (stream.at(i * 8 + o) * 2 - 1) * amp
        norm += amp
        amp /= 2
      }
      samples.push(Number(((v / norm) * input.amount).toFixed(6)))
      continue
    }
    // worley：格心到最近特征点的距离映射到 [-1,1]
    const cell = input.scale * 4
    const gx = Math.floor(i * 0.6180339887498949 * 8)
    const jitter = stream.at(i) * 0.8 + 0.1
    const d = Math.abs((i % 8) / 8 - jitter) * cell
    const v = clamp(1 - d / cell, 0, 1)
    samples.push(Number(((v * 2 - 1) * input.amount).toFixed(6)))
    void gx
  }
  return { noise: input.noise, scale: input.scale, amount: input.amount, samples }
}

export const LIGHT_KINDS = ['three-point', 'ambient', 'rim', 'utility', 'daylight'] as const

export interface LightSpec {
  kind: string
  dir: [number, number, number]
  role: string
  intensity: number
}

export interface LightRigInput {
  kind: (typeof LIGHT_KINDS)[number]
  key?: { dir: [number, number, number]; role: string; intensity: number }
  fill?: { dir: [number, number, number]; role: string; intensity: number }
  rim?: { dir: [number, number, number]; role: string; intensity: number }
  ambient?: { role: string; intensity: number }
}

const PRESETS: Record<(typeof LIGHT_KINDS)[number], LightSpec[]> = {
  'three-point': [
    { kind: 'key', dir: [-0.5, -1, -0.5], role: 'key', intensity: 1 },
    { kind: 'fill', dir: [1, -0.3, 0.5], role: 'fill', intensity: 0.4 },
    { kind: 'rim', dir: [0, 1, -1], role: 'rim', intensity: 0.6 }
  ],
  ambient: [{ kind: 'ambient', dir: [0, -1, 0], role: 'ambient', intensity: 0.8 }],
  rim: [
    { kind: 'key', dir: [-0.3, -1, -0.2], role: 'key', intensity: 0.8 },
    { kind: 'rim', dir: [0, 1, -1], role: 'rim', intensity: 1 }
  ],
  utility: [
    { kind: 'key', dir: [-0.4, -1, -0.3], role: 'key', intensity: 0.9 },
    { kind: 'fill', dir: [1, -0.4, 0.3], role: 'fill', intensity: 0.7 },
    { kind: 'ambient', dir: [0, -1, 0], role: 'ambient', intensity: 0.6 }
  ],
  daylight: [
    { kind: 'key', dir: [-0.3, -1, 0.2], role: 'key', intensity: 1.2 },
    { kind: 'ambient', dir: [0, -1, 0], role: 'ambient', intensity: 0.4 }
  ]
}

function normDir(dir: unknown, path: string): [number, number, number] {
  if (!Array.isArray(dir) || dir.length !== 3 || !dir.every((v) => Number.isFinite(v))) {
    fail('E_AUTHORING_LIGHT_DIR', path, 'dir must be [x, y, z]')
  }
  const len = Math.hypot(dir[0] as number, dir[1] as number, dir[2] as number)
  if (len < 1e-12) fail('E_AUTHORING_LIGHT_DIR', path, 'dir must not be zero')
  return [(dir[0] as number) / len, (dir[1] as number) / len, (dir[2] as number) / len]
}

export function lightRig(input: LightRigInput): { kind: string; lights: LightSpec[] } {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_LIGHT_INPUT', '/', 'expected an object')
  if (!(LIGHT_KINDS as readonly string[]).includes(input.kind)) {
    fail(
      'E_AUTHORING_LIGHT_KIND',
      '/kind',
      'unknown rig kind "' + String(input.kind) + '"; known: ' + LIGHT_KINDS.join(', ')
    )
  }
  const lights: LightSpec[] = PRESETS[input.kind].map((l) => ({ ...l, dir: [...l.dir] as [number, number, number] }))
  const override = (slot: 'key' | 'fill' | 'rim', value: LightRigInput['key']): void => {
    if (!value) return
    const index = lights.findIndex((l) => l.kind === slot)
    const spec2: LightSpec = {
      kind: slot,
      dir: normDir(value.dir, '/' + slot + '/dir'),
      role: typeof value.role === 'string' && value.role.length > 0 ? value.role : slot,
      intensity: value.intensity
    }
    if (!Number.isFinite(spec2.intensity) || spec2.intensity < 0)
      fail('E_AUTHORING_LIGHT_INTENSITY', '/' + slot + '/intensity', 'intensity must be >= 0')
    if (index >= 0) lights[index] = spec2
    else lights.push(spec2)
  }
  override('key', input.key)
  override('fill', input.fill)
  override('rim', input.rim)
  if (input.ambient) {
    if (!Number.isFinite(input.ambient.intensity) || input.ambient.intensity < 0) {
      fail('E_AUTHORING_LIGHT_INTENSITY', '/ambient/intensity', 'intensity must be >= 0')
    }
    const index = lights.findIndex((l) => l.kind === 'ambient')
    const ambient: LightSpec = {
      kind: 'ambient',
      dir: [0, -1, 0],
      role: input.ambient.role,
      intensity: input.ambient.intensity
    }
    if (index >= 0) lights[index] = ambient
    else lights.push(ambient)
  }
  return { kind: input.kind, lights }
}

const lightSlot = {
  ...obj({ dir: arr(num(), { minItems: 3, maxItems: 3 }), role: str(), intensity: num({ minimum: 0 }) }, [
    'dir',
    'intensity'
  ]),
  // null = 不覆盖，用 kind 对应的预设（describe 读到的就是这个语义，不是「没有默认值」）
  nullable: true
}

export const MATERIAL_GRADE_SPEC: MemberSpec = spec({
  name: 'material.grade',
  dir: 'shading',
  summary: '材质档（闭集 unlit/flat/pbr-basic/pbr-full）；档位决定哪些字段被消费，unlit 归一 roughness/metalness',
  level: 'L0',
  params: obj(
    {
      grade: str(MATERIAL_GRADES),
      base: str(),
      roughness: num({ minimum: 0, maximum: 1 }),
      metalness: num({ minimum: 0, maximum: 1 })
    },
    ['grade', 'base']
  ),
  defaults: { roughness: 0.6, metalness: 0 },
  errors: [
    'E_AUTHORING_MATERIAL_INPUT',
    'E_AUTHORING_MATERIAL_GRADE',
    'E_AUTHORING_MATERIAL_BASE',
    'E_AUTHORING_MATERIAL_RANGE'
  ],
  since: '0.1.0'
})

export const MATERIAL_SURFACE_SPEC: MemberSpec = spec({
  name: 'material.surface',
  dir: 'shading',
  summary: '程序化表面细节（value/fbm/worley），确定性噪声不用贴图；同 seed 任意时刻同一样本',
  level: 'L0',
  params: obj(
    {
      noise: str(SURFACE_NOISES),
      scale: num({ minimum: 0 }),
      amount: num({ minimum: 0, maximum: 1 }),
      seed: num(),
      samples: num({ minimum: 1, maximum: 4096 })
    },
    ['noise', 'scale', 'amount', 'seed']
  ),
  defaults: { samples: 16 },
  errors: [
    'E_AUTHORING_SURFACE_INPUT',
    'E_AUTHORING_SURFACE_NOISE',
    'E_AUTHORING_SURFACE_SCALE',
    'E_AUTHORING_SURFACE_AMOUNT',
    'E_AUTHORING_SURFACE_SEED',
    'E_AUTHORING_SURFACE_SAMPLES'
  ],
  since: '0.1.0'
})

export const LIGHT_RIG_SPEC: MemberSpec = spec({
  name: 'light.rig',
  dir: 'shading',
  summary: '灯光骨架（闭集 three-point/ambient/rim/utility/daylight），可覆盖 key/fill/rim/ambient',
  level: 'L0',
  params: obj(
    {
      kind: str(LIGHT_KINDS),
      key: lightSlot,
      fill: lightSlot,
      rim: lightSlot,
      ambient: { ...obj({ role: str(), intensity: num({ minimum: 0 }) }, ['intensity']), nullable: true }
    },
    ['kind']
  ),
  defaults: { key: null, fill: null, rim: null, ambient: null },
  errors: ['E_AUTHORING_LIGHT_INPUT', 'E_AUTHORING_LIGHT_KIND', 'E_AUTHORING_LIGHT_DIR', 'E_AUTHORING_LIGHT_INTENSITY'],
  since: '0.1.0'
})
