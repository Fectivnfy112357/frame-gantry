/**
 * 动画三成员：`anim.key`（多关键帧轨道）、`anim.curve`（曲线求值）、`anim.stagger`（错峰）。
 *
 * 两条必须写死的规则：
 *   ① 插值名**闭集**，越界报 `E_AUTHORING_ANIM_INTERP`——退回 linear 会把「名字写错」表现成「动效不对」；
 *   ② **不过冲语义必须显式**：monotone（Fritsch–Carlson）与 catmull 都在，选哪一个由声明给。
 *      「生长到 62%」这类语义用 catmull 会越过 62% 再回弹，是错的结果，不是风格差异。
 */
import { fail } from '../errors.ts'
import { at, clamp } from '../types.ts'
import { arr, num, obj, str, spec } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'

export const INTERPS = ['linear', 'monotone', 'catmull', 'hold', 'spring'] as const
export const CURVE_KINDS = ['linear', 'monotone', 'catmull', 'hold'] as const
export type AnimInterp = (typeof INTERPS)[number]

export interface KeyFrame {
  at: number
  value: number
  interp?: AnimInterp
}

function checkInterp(value: string, path: string): void {
  if (!(INTERPS as readonly string[]).includes(value)) {
    fail('E_AUTHORING_ANIM_INTERP', path, 'unknown interp "' + value + '"; known: ' + INTERPS.join(', '))
  }
}

function springEase(t: number): number {
  // 过冲后收敛：与 det.ease 的 back-out 同族，但只在 spring 分支使用（不冒充 monotone）
  const c = 1.70158
  const u = t - 1
  return 1 + (c + 1) * u * u * u + c * u * u
}

function monotoneAt(p0: number, p1: number, p2: number, p3: number, t: number): number {
  if (t === 0 || p1 === p2) return p1
  if (t === 1) return p2
  // Fritsch–Carlson：区间斜率受相邻差分约束，保证不过冲
  const d0 = p1 - p0
  const d1 = p2 - p1
  const d2 = p3 - p2
  const m1 = (d0 + d1) / 2
  const m2 = (d1 + d2) / 2
  const bound = (m: number, a: number, b: number): number => {
    if (a * b <= 0) return 0
    const limit = 3 * Math.min(Math.abs(a), Math.abs(b))
    return Math.abs(m) > limit ? Math.sign(m) * limit : m
  }
  const mm1 = bound(m1, d0, d1)
  const mm2 = bound(m2, d1, d2)
  const t2 = t * t
  const t3 = t2 * t
  const value = (2 * t3 - 3 * t2 + 1) * p1 + (t3 - 2 * t2 + t) * mm1 + (-2 * t3 + 3 * t2) * p2 + (t3 - t2) * mm2
  // Rounded polynomial terms can sum past an endpoint despite the slope bounds.
  return Number.isFinite(value) ? clamp(value, Math.min(p1, p2), Math.max(p1, p2)) : value
}

type KeySample = {
  value: number
  interp: AnimInterp
  segment: number
}

export function resolveMotionInterpolation(interp: AnimInterp | 'step' | 'smooth' | undefined): AnimInterp | undefined {
  return interp === 'step' ? 'hold' : interp === 'smooth' ? 'monotone' : interp
}

export function animKey(input: { keys: KeyFrame[]; at: number; interp?: AnimInterp }): KeySample {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_ANIM_INPUT', '/', 'expected an object')
  return prepareAnimKey(input)(input.at)
}

export function prepareAnimKey(input: { keys: readonly KeyFrame[]; interp?: AnimInterp }) {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_ANIM_INPUT', '/', 'expected an object')
  const keys = input.keys
  if (!Array.isArray(keys) || keys.length === 0)
    fail('E_AUTHORING_ANIM_KEYS', '/keys', 'keys must be a non-empty array')
  const sorted = keys.map((k, i) => {
    if (!Number.isFinite(k.at) || !Number.isFinite(k.value))
      fail('E_AUTHORING_ANIM_KEYS', '/keys/' + i, 'key needs finite at/value')
    if (k.interp !== undefined) checkInterp(k.interp, '/keys/' + i + '/interp')
    return { ...k }
  })
  sorted.forEach((k, i) => {
    if (i > 0 && k.at <= (at(sorted, i - 1).at as number)) {
      fail('E_AUTHORING_ANIM_KEYS', '/keys/' + i + '/at', 'keys must be strictly increasing by at')
    }
  })
  const defaultInterp = input.interp ?? 'linear'
  checkInterp(defaultInterp, '/interp')
  return (frame: number): KeySample => {
    if (!Number.isFinite(frame)) fail('E_AUTHORING_ANIM_AT', '/at', 'at must be finite')

    if (frame <= (at(sorted, 0).at as number)) return { value: at(sorted, 0).value, interp: defaultInterp, segment: 0 }
    const lastIndex = sorted.length - 1
    if (frame >= (at(sorted, lastIndex).at as number))
      return { value: at(sorted, lastIndex).value, interp: defaultInterp, segment: lastIndex }
    let index = 0
    while (index < lastIndex - 1 && (at(sorted, index + 1).at as number) <= frame) index += 1
    const k0 = at(sorted, index)
    const k1 = at(sorted, index + 1)
    const interp = k0.interp ?? defaultInterp
    const span = (k1.at as number) - (k0.at as number)
    const t = clamp((frame - (k0.at as number)) / span, 0, 1)
    const p0 = index > 0 ? (at(sorted, index - 1).value as number) : (k0.value as number)
    const p3 = index + 2 <= lastIndex ? (at(sorted, index + 2).value as number) : (k1.value as number)
    let value: number
    if (interp === 'hold') value = k0.value
    else if (interp === 'monotone') value = monotoneAt(p0, k0.value, k1.value, p3, t)
    else if (interp === 'catmull') {
      const t2 = t * t
      const t3 = t2 * t
      const m1 = (k1.value - p0) / 2
      const m2 = (p3 - k0.value) / 2
      value = (2 * t3 - 3 * t2 + 1) * k0.value + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * k1.value + (t3 - t2) * m2
    } else if (interp === 'spring') value = k0.value + (k1.value - k0.value) * springEase(t)
    else value = k0.value + (k1.value - k0.value) * t
    return { value, interp, segment: index }
  }
}

export function animCurve(input: {
  points: number[]
  kind: (typeof CURVE_KINDS)[number]
  tension?: number
  t: number
}): {
  value: number
  kind: string
} {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_CURVE_INPUT', '/', 'expected an object')
  const points = input.points
  if (!Array.isArray(points) || points.length < 2 || !points.every((v) => Number.isFinite(v))) {
    fail('E_AUTHORING_CURVE_POINTS', '/points', 'points must be at least 2 finite numbers')
  }
  if (!(CURVE_KINDS as readonly string[]).includes(input.kind)) {
    fail(
      'E_AUTHORING_ANIM_KIND',
      '/kind',
      'unknown curve kind "' + String(input.kind) + '"; known: ' + CURVE_KINDS.join(', ')
    )
  }
  const t = input.t
  if (!Number.isFinite(t) || t < 0 || t > 1) fail('E_AUTHORING_CURVE_T', '/t', 't must be within [0,1]')
  const n = points.length
  const x = t * (n - 1)
  const index = Math.min(n - 2, Math.floor(x))
  const local = x - index
  const p0 = at(points, Math.max(0, index - 1))
  const p1 = at(points, index)
  const p2 = at(points, index + 1)
  const p3 = at(points, Math.min(n - 1, index + 2))
  if (input.kind === 'hold') return { value: p1, kind: input.kind }
  if (input.kind === 'linear') return { value: p1 + (p2 - p1) * local, kind: input.kind }
  if (input.kind === 'monotone') return { value: monotoneAt(p0, p1, p2, p3, local), kind: input.kind }
  const tension = input.tension ?? 0.5
  if (!Number.isFinite(tension) || tension < 0 || tension > 1)
    fail('E_AUTHORING_CURVE_TENSION', '/tension', 'tension must be within [0,1]')
  const s = 1 - tension
  const m1 = (s * (p2 - p0)) / 2
  const m2 = (s * (p3 - p1)) / 2
  const t2 = local * local
  const t3 = t2 * local
  const value = (2 * t3 - 3 * t2 + 1) * p1 + (t3 - 2 * t2 + local) * m1 + (-2 * t3 + 3 * t2) * p2 + (t3 - t2) * m2
  return { value, kind: input.kind }
}

export function animStagger(input: { index: number; count: number; step: number; curve?: 'linear' | 'ease-out' }): {
  delayFrames: number
  totalFrames: number
  t: number
} {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_STAGGER_INPUT', '/', 'expected an object')
  const { index, count, step } = input
  if (!Number.isInteger(count) || count < 1)
    fail('E_AUTHORING_STAGGER_COUNT', '/count', 'count must be a positive integer')
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    fail('E_AUTHORING_STAGGER_INDEX', '/index', 'index must be an integer within [0,' + (count - 1) + ']')
  }
  if (!Number.isFinite(step) || step < 0) fail('E_AUTHORING_STAGGER_STEP', '/step', 'step must be >= 0')
  const curve = input.curve ?? 'linear'
  if (curve !== 'linear' && curve !== 'ease-out')
    fail('E_AUTHORING_STAGGER_CURVE', '/curve', 'curve must be linear | ease-out')
  const totalFrames = Math.max(1, (count - 1) * step)
  const raw = (index * step) / totalFrames
  const t = clamp(curve === 'ease-out' ? 1 - (1 - raw) * (1 - raw) : raw, 0, 1)
  return { delayFrames: index * step, totalFrames, t }
}

export const ANIM_KEY_SPEC: MemberSpec = spec({
  name: 'anim.key',
  dir: 'motion',
  summary: '多关键帧轨道 + 插值名（闭集）；键必须严格递增，段内按该键声明的插值求值',
  level: 'L1',
  params: obj(
    {
      keys: arr(obj({ at: num(), value: num(), interp: str(INTERPS) }, ['at', 'value']), { minItems: 1 }),
      at: num(),
      interp: str(INTERPS)
    },
    ['keys', 'at']
  ),
  defaults: { interp: 'linear' },
  errors: ['E_AUTHORING_ANIM_INPUT', 'E_AUTHORING_ANIM_KEYS', 'E_AUTHORING_ANIM_INTERP', 'E_AUTHORING_ANIM_AT'],
  since: '0.1.0'
})

export const ANIM_CURVE_SPEC: MemberSpec = spec({
  name: 'anim.curve',
  dir: 'motion',
  summary: '曲线求值：monotone（不过冲）/ catmull（可过冲）/ hold / linear；不过冲语义必须显式',
  level: 'L1',
  params: obj(
    {
      points: arr(num(), { minItems: 2 }),
      kind: str(CURVE_KINDS),
      tension: num({ minimum: 0, maximum: 1 }),
      t: num({ minimum: 0, maximum: 1 })
    },
    ['points', 'kind', 't']
  ),
  defaults: { tension: 0.5 },
  errors: [
    'E_AUTHORING_CURVE_INPUT',
    'E_AUTHORING_CURVE_POINTS',
    'E_AUTHORING_ANIM_KIND',
    'E_AUTHORING_CURVE_T',
    'E_AUTHORING_CURVE_TENSION'
  ],
  since: '0.1.0'
})

export const ANIM_STAGGER_SPEC: MemberSpec = spec({
  name: 'anim.stagger',
  dir: 'motion',
  summary: '错峰：第 i 个元素的延迟与总量 → 归一化进度 t（同一 count/step 下与顺序无关）',
  level: 'L1',
  params: obj(
    {
      index: num({ minimum: 0 }),
      count: num({ minimum: 1 }),
      step: num({ minimum: 0 }),
      curve: str(['linear', 'ease-out'])
    },
    ['index', 'count', 'step']
  ),
  defaults: { curve: 'linear' },
  errors: [
    'E_AUTHORING_STAGGER_INPUT',
    'E_AUTHORING_STAGGER_COUNT',
    'E_AUTHORING_STAGGER_INDEX',
    'E_AUTHORING_STAGGER_STEP',
    'E_AUTHORING_STAGGER_CURVE'
  ],
  since: '0.1.0'
})
