/**
 * 相机与合成（原语域）。
 *
 * 镜头运动不是叶子：它作用于父级作用域（development §3.5 与架构附录 A 的裁决），
 * 所以这里只给「某一进度 → 一组变换量」的纯函数，由 shot 组件或 agent 自己的组件施加到自己的容器上。
 * 同样地，转场与遮罩揭示只给求值，节奏由具体组件负责。
 * 图层叠放的层序由编译器产出（design-3d-and-game §8.3），不在原语里。
 */
import { jitter } from '@framegantry/det'

export class CompositeError extends Error {
  readonly code: string
  constructor(code: string, detail: string) {
    super(code + ': ' + detail)
    this.name = 'CompositeError'
    this.code = code
  }
}

export type CameraMove =
  'static' | 'push' | 'pull' | 'pan-left' | 'pan-right' | 'tilt-up' | 'tilt-down' | 'roll' | 'shake'

export const CAMERA_MOVES: readonly CameraMove[] = [
  'static',
  'push',
  'pull',
  'pan-left',
  'pan-right',
  'tilt-up',
  'tilt-down',
  'roll',
  'shake'
]

export interface CameraSpec {
  move: CameraMove
  /** 0..1 的进度（由组件按帧号算出；原语不猜「第几秒」） */
  progress: number
  /** push/pull 的缩放增量、pan/tilt 的像素位移、roll 的角度增量；缺省见各分支 */
  amount?: number
  /** 抖动子流的种子；不传则用 0（仍是确定性的，不是随机数） */
  seed?: number
  /** shake 的强度系数（0..1 常见） */
  intensity?: number
  /** shake 的第几帧（按帧号取确定性子流值） */
  frame?: number
}

export interface CameraFrame {
  x: number
  y: number
  scale: number
  rotation: number
  shakeX: number
  shakeY: number
}

/**
 * 某一进度下的相机变换量。纯函数：同一输入恒等，不吃墙钟、不累加。
 * 未知移动名抛错——静默退成 static 会让「写错名字」表现成「镜头没动」。
 */
export function cameraAt(spec: CameraSpec): CameraFrame {
  const { move, progress } = spec
  if (!Number.isFinite(progress)) {
    throw new CompositeError('E_COMPOSITE_PROGRESS', 'progress must be finite, got ' + String(progress))
  }
  if (!CAMERA_MOVES.includes(move)) {
    throw new CompositeError(
      'E_COMPOSITE_MOVE',
      'unknown camera move "' + String(move) + '"; known: ' + CAMERA_MOVES.join(', ')
    )
  }
  const amount = spec.amount
  const num = (fallback: number): number => {
    if (amount === undefined) return fallback
    if (!Number.isFinite(amount)) {
      throw new CompositeError('E_COMPOSITE_AMOUNT', 'amount must be finite, got ' + String(amount))
    }
    return amount
  }
  const p = progress
  const frame: CameraFrame = { x: 0, y: 0, scale: 1, rotation: 0, shakeX: 0, shakeY: 0 }
  switch (move) {
    case 'static':
      return frame
    case 'push':
      frame.scale = 1 + num(0.25) * p
      return frame
    case 'pull':
      frame.scale = 1 + num(0.25) * (1 - p)
      return frame
    case 'pan-left':
      frame.x = -num(80) * p
      return frame
    case 'pan-right':
      frame.x = num(80) * p
      return frame
    case 'tilt-up':
      frame.y = -num(60) * p
      return frame
    case 'tilt-down':
      frame.y = num(60) * p
      return frame
    case 'roll':
      frame.rotation = num(2) * p
      return frame
    case 'shake': {
      const frameNo = spec.frame
      if (!Number.isInteger(frameNo) || (frameNo as number) < 0) {
        throw new CompositeError(
          'E_COMPOSITE_FRAME',
          'shake needs a non-negative integer frame, got ' + String(frameNo)
        )
      }
      const seed = spec.seed ?? 0
      const intensity = spec.intensity ?? num(1)
      if (!Number.isFinite(intensity) || intensity < 0) {
        throw new CompositeError('E_COMPOSITE_INTENSITY', 'intensity must be >= 0, got ' + String(intensity))
      }
      frame.shakeX = jitter(seed, 'camera.shake.x', frameNo as number, intensity)
      frame.shakeY = jitter(seed, 'camera.shake.y', frameNo as number, intensity)
      return frame
    }
  }
}

export interface ParallaxLayer {
  /** 该层的视差系数：0 = 不动（远景），1 = 跟满（前景） */
  factor: number
}

/** 图层视差：滚动量按层系数分配。系数非法一律抛错，不做「当 0 处理」。 */
export function parallaxOffsets(layers: readonly ParallaxLayer[], scroll: number): number[] {
  if (!Number.isFinite(scroll)) {
    throw new CompositeError('E_COMPOSITE_SCROLL', 'scroll must be finite, got ' + String(scroll))
  }
  if (!Array.isArray(layers)) throw new CompositeError('E_COMPOSITE_LAYERS', 'layers must be an array')
  return layers.map((l, i) => {
    const f = l && l.factor
    if (!Number.isFinite(f)) {
      throw new CompositeError('E_COMPOSITE_FACTOR', 'layers[' + i + '].factor must be finite, got ' + String(f))
    }
    return scroll * (f as number)
  })
}

export type TransitionKind = 'dissolve' | 'wipe-left' | 'wipe-right' | 'dip'

export const TRANSITION_KINDS: readonly TransitionKind[] = ['dissolve', 'wipe-left', 'wipe-right', 'dip']

export interface TransitionState {
  fromAlpha: number
  toAlpha: number
  /** 擦除类转场的揭示矩形；其余为 null */
  reveal: { x: number; y: number; width: number; height: number } | null
}

/** 转场求值：进度 → 两层不透明度与揭示矩形。未知 kind 抛错，不默认为 dissolve。 */
export function transitionAt(
  kind: TransitionKind,
  progress: number,
  rect: { width: number; height: number } = { width: 0, height: 0 }
): TransitionState {
  if (!TRANSITION_KINDS.includes(kind)) {
    throw new CompositeError(
      'E_COMPOSITE_TRANSITION',
      'unknown transition "' + String(kind) + '"; known: ' + TRANSITION_KINDS.join(', ')
    )
  }
  if (!Number.isFinite(progress)) {
    throw new CompositeError('E_COMPOSITE_PROGRESS', 'progress must be finite, got ' + String(progress))
  }
  const p = Math.min(1, Math.max(0, progress))
  if (kind === 'dissolve') return { fromAlpha: 1 - p, toAlpha: p, reveal: null }
  if (kind === 'dip') return { fromAlpha: Math.max(0, 1 - 2 * p), toAlpha: Math.max(0, 2 * p - 1), reveal: null }
  const width = kind === 'wipe-left' ? rect.width * p : rect.width * (1 - p)
  const x = kind === 'wipe-left' ? 0 : rect.width - width
  return { fromAlpha: 1, toAlpha: 1, reveal: { x, y: 0, width, height: rect.height } }
}

export type RevealKind = 'linear' | 'radial'

/** 遮罩揭示：进度 → 揭示矩形与半径（radial 用半径，linear 用宽度）。 */
export function revealRect(
  kind: RevealKind,
  progress: number,
  rect: { width: number; height: number }
): { clip: { x: number; y: number; width: number; height: number }; radius: number } {
  if (kind !== 'linear' && kind !== 'radial') {
    throw new CompositeError('E_COMPOSITE_REVEAL', 'unknown reveal "' + String(kind) + '"; known: linear, radial')
  }
  if (!Number.isFinite(progress)) {
    throw new CompositeError('E_COMPOSITE_PROGRESS', 'progress must be finite, got ' + String(progress))
  }
  if (!Number.isFinite(rect.width) || !Number.isFinite(rect.height) || rect.width < 0 || rect.height < 0) {
    throw new CompositeError('E_COMPOSITE_RECT', 'rect needs finite non-negative width/height')
  }
  const p = Math.min(1, Math.max(0, progress))
  if (kind === 'linear') {
    return { clip: { x: 0, y: 0, width: rect.width * p, height: rect.height }, radius: 0 }
  }
  const r = (Math.min(rect.width, rect.height) / 2) * p
  return { clip: { x: 0, y: 0, width: rect.width, height: rect.height }, radius: r }
}
