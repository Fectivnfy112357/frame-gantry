/**
 * 装配文档的四个骨架（§4.3 C6）：ShapeDoc / FigureDoc / TypeDoc / RasterChainDoc。
 *
 * 一条判据式的话：**这个 phase 结束时，一份不合法的装配文档应该在 checkDoc 阶段被拒，
 * 而不是渲染完才发现。** 所以这些类型只描述「能被静态检查的部分」：闭合、色阶、弧长、
 * 档位、悬空部件、层序。渲染期的观感不在 schema 里。
 *
 * 九个 `define*Doc` 里先落这四个（P5 补齐其余五个）；求解入口七个 P4 才来。
 */

export interface DocPoint {
  x: number
  y: number
}

/** 层：order 唯一（顺序稳定），parts 引用本文件内的部件 id。 */
export interface DocLayer {
  order: number
  parts: string[]
}

export interface ShapePart {
  id: string
  /** 闭合轮廓：首尾必须重合（checkDoc 的 E_DOC_CONTOUR_OPEN） */
  contour: DocPoint[]
  /** 色阶（每档 0..1）；长度不得超过 doc.levels */
  tone?: number[]
  /** 作者声明的弧长；给了就与轮廓实测弧长对账 */
  arcLength?: number
}

export interface ShapeDoc {
  kind: 'shape'
  id: string
  /** 色阶档数（2..16）；缺省 4 */
  levels?: number
  /** 弧长相对误差上限；缺省 0.02 */
  tolerance?: number
  parts: ShapePart[]
  layers: DocLayer[]
}

export interface FigurePart {
  id: string
  /** 引用的 shape id（必须出现在 shapes 里） */
  shape: string
  layer: number
  /** 2D 仿射 [a,b,c,d,e,f] */
  transform?: [number, number, number, number, number, number]
}

export interface FigureDoc {
  kind: 'figure'
  id: string
  shapes: string[]
  parts: FigurePart[]
  layers: DocLayer[]
}

export interface TypeDoc {
  kind: 'type'
  id: string
  text: string
  font: { family: string; weight: number }
  size: number
  tracking?: number
  levels?: number
  ramp?: number[]
}

export interface DocRect {
  x: number
  y: number
  w: number
  h: number
}

export type RasterOpDoc =
  | { op: 'threshold'; levels: number }
  | { op: 'quantize'; palette: string; metric?: 'rgb' | 'weighted' }
  | { op: 'dither'; matrix: 2 | 4 | 8; strength: number }
  | { op: 'halftone'; pitch: number; angle?: number }
  | { op: 'channel-offset'; dx: number; dy: number }
  | { op: 'crt'; lineWidth: number; contrast: number }
  | { op: 'grain'; amount: number }

export interface RasterChainDoc {
  kind: 'raster-chain'
  id: string
  palette?: string
  rect?: DocRect
  ops: RasterOpDoc[]
}

export type AuthoringDoc = ShapeDoc | FigureDoc | TypeDoc | RasterChainDoc
export type AuthoringDocKind = AuthoringDoc['kind']

export const AUTHORING_DOC_KINDS: readonly AuthoringDocKind[] = ['shape', 'figure', 'type', 'raster-chain']
