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
