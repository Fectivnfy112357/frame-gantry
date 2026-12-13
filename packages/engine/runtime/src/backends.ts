// 两种模式共用 PNG 捕获。只有透明画面按 alpha 帧数预算切段。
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
