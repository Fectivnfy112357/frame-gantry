import { refuseIfUnsupportedBackend } from './chrome-lock.ts'

/** 扩展点 5（架构 11.3）：后端必须实现帧语义、fingerprint 字段、请求日志三项。 */
export interface RenderBackend {
  readonly id: 'chrome-swiftshader' | 'chrome-gpu' | 'node-skia'
  readonly flags: { backend: string[]; hostDerived: string[] }
  captureMode(): 'beginframe' | 'screenshot' | 'n/a'
}

const registry = new Map<string, RenderBackend>()

/**
 * 〔待裁决 D2〕node-skia 只留接口骨架：注册即抛 RefuseError('BACKEND-NOT-IN-V1')。
 * 这样「接口留了、能力不承诺」，若 D2 裁「进 v1」只需补实现。
 */
export function registerBackend(backend: RenderBackend): void {
  if (backend.id === 'node-skia') refuseIfUnsupportedBackend(backend.id)
  if (!backend.captureMode()) throw new Error('backend ' + backend.id + ' must report a capture mode')
  registry.set(backend.id, backend)
}

export function getBackend(id: string): RenderBackend | undefined {
  return registry.get(id)
}

/**
 * 采集后端（B8 / A5-4 的第二步「后端开关」）。
 *
 * **不新增渲染后端 id**：这里切的是「整屏是否需要 alpha」这一维度，不是换 Chrome 路径
 * （换后端是 `doc/non-goals.md` 的硬线）。
 *
 * 现状取证：hyperframes 0.10.17 的 png-sequence 捕获只提供 RGBA 一种落盘方式，
 * 没有 alpha/opaque 的宿主开关；因此 `opaque` 在本版**只影响帧数预算的适用性**
 * （整屏不透明时 alpha 崩溃的前提不成立，就不按 alpha 预算切段）并被记进
 * `FrameStageResult.captureBackend`。它**不改变任何像素**——这一点是结构性的，
 * 由 E2E-… 的同帧逐像素比对守住（差非 0 就必须回退开关而不是接受差异）。
 */
export type CaptureBackend = 'alpha' | 'opaque'

export const CAPTURE_BACKENDS: readonly CaptureBackend[] = ['alpha', 'opaque']

export function parseCaptureBackend(value: string): CaptureBackend {
  if (value === 'alpha' || value === 'opaque') return value
  throw new Error('E_CAPTURE_BACKEND: ' + value + ' (allowed: ' + CAPTURE_BACKENDS.join(' | ') + ')')
}

/** alpha 帧数预算是否适用于该采集后端：opaque 不适用（没有整屏 alpha 可崩）。 */
export function alphaBudgetApplies(backend: CaptureBackend): boolean {
  return backend === 'alpha'
}
