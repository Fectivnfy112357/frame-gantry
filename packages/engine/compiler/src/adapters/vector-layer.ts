import { anchorRoute, pathAtPhase, type AnchorRouteInput } from '@framegantry/authoring/internal'
import { particlesAtPhase, PARTICLE_BUDGET, type ParticleFieldSpec, type MotionPhaseSpec } from '@framegantry/game'
import type { SpatialLayerEffect } from './layer-effects.ts'
import { annularAtom, pathAtom, type Point, type Rect, type VectorAtom, type VectorFillRule } from './vector-atom.ts'

/**
 * 组件能声明的矢量原子。
 *
 * **沿用同一受控 VectorAtom 定义**（`vector-atom.ts` 的 `pathAtom` / `annularAtom`）：
 * 组件只写声明（点列、弧参数、token 化的颜色），引擎负责把声明变成原子；
 * 组件不 import 任何 `packages/*`，也不自己算弧、不自己拼 `d` 串。
 *
 * 颜色只写 **token 名**：实际色值由宿主按本实例的 token 解析（与 `material()` 同一口径），
 * 未知 token 显式拒绝——不回落默认色，也不让组件写死色值。
 */
export type VectorPaint =
  | { kind: 'solid'; token: string }
  | {
      kind: 'linear'
      from: readonly [number, number]
      to: readonly [number, number]
      stops: readonly { at: number; token: string }[]
    }
  | {
      kind: 'radial'
      center: readonly [number, number]
      radius: number
      stops: readonly { at: number; token: string }[]
    }

export interface VectorStrokeSpec {
  token: string
  width: number
  dash?: readonly number[]
  cap?: 'butt' | 'round' | 'square'
  join?: 'miter' | 'round' | 'bevel'
}

export type VectorAtomSpec =
  | { kind: 'route'; route: AnchorRouteInput; stroke: VectorStrokeSpec }
  | { kind: 'marker'; points: readonly Point[]; radius: number; fill: VectorPaint }
  | { kind: 'particles'; field: ParticleFieldSpec; radius: number; fill: VectorPaint }
  | {
      kind: 'path'
      contours: readonly (readonly Point[])[]
      closed: boolean
      /** Interior of closed contours; omitted keeps evenodd. */
      fillRule?: VectorFillRule
      fill?: VectorPaint
      stroke?: VectorStrokeSpec
    }
  | {
      kind: 'arc'
      center: Point
      radius: number
      inner?: number
      start?: number
      sweep: number
      fill: VectorPaint
    }

export interface VectorLayerSpec {
  /** 局部表面的像素尺寸（设计单位） */
  width: number
  height: number
  /** 矩形裁剪（合成层口径：只作用于目标层） */
  clip?: Rect
  /** 一个世界单位对应多少设计像素 */
  scale?: number
  /** 表面在场景里的位置 */
  position?: readonly [number, number, number]
  mask?: readonly VectorAtomSpec[]
  effects?: readonly SpatialLayerEffect[]
  emissive?: readonly VectorAtomSpec[]
  holdSeconds?: number
  atoms: readonly VectorAtomSpec[]
}

/** token → 具体色值；未知 token 返回 null（调用方显式拒绝，不猜） */
export type ResolveToken = (token: string) => string | null

function hex(value: string | null, token: string): string {
  if (typeof value !== 'string' || !/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/.test(value))
    throw new Error('E_VECTOR_TOKEN: unknown or non-hex theme token ' + token)
  return value
}

function paint(input: VectorPaint, resolve: ResolveToken) {
  if (input.kind === 'solid') return hex(resolve(input.token), input.token)
  if (!input.stops.length) throw new Error('E_VECTOR_GRADIENT_STOPS: a gradient needs at least two stops')
  const stops = input.stops.map((stop) => ({ at: stop.at, color: hex(resolve(stop.token), stop.token) }))
  if (input.kind === 'linear') return { kind: 'linear' as const, from: input.from, to: input.to, stops }
  return { kind: 'radial' as const, center: input.center, radius: input.radius, stops }
}

/**
 * 把声明变成引擎原子。**洞**用同一原子的多条闭合轮廓（evenodd），
 * **裁剪**用受控的矩形 clip，**圆环弧**用 `annularAtom`，**宽虚线**用描边 dash，
 * **两类渐变**用受控渐变填充——都是既有原子的既有语义，这里只做声明 → 原子的翻译。
 */
type Sample = { clock: MotionPhaseSpec; frame: number }
export function buildVectorAtoms(
  spec: VectorLayerSpec,
  resolve: ResolveToken,
  sample?: Sample,
  budget = { remaining: PARTICLE_BUDGET }
): VectorAtom[] {
  if (!spec || typeof spec !== 'object') throw new Error('E_VECTOR_LAYER: expected a layer spec')
  if (![spec.width, spec.height].every((n) => Number.isSafeInteger(n) && n > 0))
    throw new Error('E_VECTOR_LAYER_SIZE: invalid surface size')
  if (!Array.isArray(spec.atoms)) throw new Error('E_VECTOR_LAYER: atoms must be an array')

  return spec.atoms.flatMap((input: VectorAtomSpec): VectorAtom | VectorAtom[] => {
    if (input.kind === 'particles' || input.kind === 'marker') {
      if (!sample) throw new Error('E_VECTOR_CLOCK: moving atoms require a frame clock')
      const dot = (center: Point, radius: number) =>
        annularAtom({ center, radius, sweep: 360, fill: paint(input.fill, resolve) })
      if (input.kind === 'marker') {
        const { position } = pathAtPhase(
          { points: input.points.map(([x, y]) => ({ x, y })) },
          sample.clock,
          sample.frame
        )
        return dot([position.x, position.y], input.radius)
      }
      const { count } = input.field
      if (!Number.isSafeInteger(count) || count < 0) throw new Error('E_GAME_PARTICLE_BUDGET: invalid particle count')
      const samples = particlesAtPhase(input.field, sample.clock, sample.frame, budget.remaining)
      budget.remaining -= count
      return samples.filter((p) => p.life > 0).map((p) => dot([p.x, p.y], input.radius * p.life))
    }
    const atom =
      input.kind === 'route'
        ? {
            kind: 'path' as const,
            contours: [anchorRoute(input.route).points],
            closed: false,
            stroke: input.stroke,
            fill: undefined
          }
        : input
    if (atom.kind === 'path') {
      return pathAtom({
        contours: atom.contours,
        closed: atom.closed,
        ...(atom.fillRule !== undefined ? { fillRule: atom.fillRule } : {}),
        ...(atom.fill ? { fill: paint(atom.fill, resolve) } : {}),
        ...(atom.stroke
          ? {
              stroke: {
                color: hex(resolve(atom.stroke.token), atom.stroke.token),
                width: atom.stroke.width,
                ...(atom.stroke.dash ? { dash: [...atom.stroke.dash] } : {}),
                ...(atom.stroke.cap ? { cap: atom.stroke.cap } : {}),
                ...(atom.stroke.join ? { join: atom.stroke.join } : {})
              }
            }
          : {})
      })
    }
    if (atom.kind === 'arc') {
      return annularAtom({
        center: atom.center,
        radius: atom.radius,
        ...(atom.inner !== undefined ? { inner: atom.inner } : {}),
        ...(atom.start !== undefined ? { start: atom.start } : {}),
        sweep: atom.sweep,
        fill: paint(atom.fill, resolve)
      })
    }
    throw new Error('E_VECTOR_ATOM_KIND: unsupported atom kind ' + String((atom as { kind?: unknown }).kind))
  })
}

export function buildVectorLayer(spec: VectorLayerSpec, resolve: ResolveToken, sample?: Sample) {
  const { width, height, clip, mask, emissive, effects } = spec
  if (mask !== undefined && (!Array.isArray(mask) || !mask.length)) throw new Error('E_VECTOR_MASK: empty mask')
  if (emissive !== undefined && (!Array.isArray(emissive) || !emissive.length))
    throw new Error('E_DOMAIN_LAYER_EFFECT: empty vector emissive source')
  const budget = { remaining: PARTICLE_BUDGET }
  const atoms = buildVectorAtoms(spec, resolve, sample, budget)
  return {
    width,
    height,
    ...(clip ? { clip } : {}),
    atoms,
    ...(effects !== undefined ? { effects } : {}),
    ...(emissive !== undefined
      ? { emissive: buildVectorAtoms({ ...spec, atoms: emissive }, resolve, sample, budget) }
      : {}),
    ...(mask ? { mask: buildVectorAtoms({ ...spec, atoms: mask }, resolve, sample, budget) } : {})
  }
}
