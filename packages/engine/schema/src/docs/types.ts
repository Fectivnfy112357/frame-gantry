/**
 * 装配文档的骨架（§4.3 C6）：ShapeDoc / FigureDoc / TypeDoc / RasterChainDoc，
 * 加上 P4 批三的资产文档族（CharacterDoc / TimelineDoc / CameraDoc / StageDoc /
 * MotionDoc / AudioScoreDoc / PlayDoc，各自在同级模块里声明）。
 *
 * 一条判据式的话：**一份不合法的装配文档应该在 checkDoc 阶段被拒，而不是渲染完才发现。**
 * 所以这些类型只描述「能被静态检查的部分」：闭合、色阶、弧长、档位、悬空部件、层序、
 * 变体选择、引用完整性。渲染期的观感不在 schema 里。
 */
// 资产文档族的类型在这里汇聚：AuthoringDoc 的联合与 AUTHORING_DOC_KINDS 的闭集都以本文件为唯一处。
export type { AudioScoreDoc, AudioCue } from './audio.ts'
export type { CameraDoc, CameraRigKind } from './camera.ts'
export type { CharacterDoc } from './character.ts'
export type { MotionDoc, MotionTrack, MotionKey, MotionInterp } from './motion.ts'
export type { PlayDoc, PlayAnchor } from './play.ts'
export type { StageDoc, StageModule, StageModuleKind } from './stage.ts'
export type { TimelineDoc, TimelineTrack, TimelineClip, TimelineKey, TimelineTrackKind } from './timeline.ts'
import type { AudioScoreDoc } from './audio.ts'
import type { CameraDoc } from './camera.ts'
import type { CharacterDoc } from './character.ts'
import type { MotionDoc } from './motion.ts'
import type { PlayDoc } from './play.ts'
import type { StageDoc } from './stage.ts'
import type { TimelineDoc } from './timeline.ts'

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

/**
 * 资产文档族（D4）：CharacterDoc / TimelineDoc / CameraDoc 是四类文档里的第二、三类，
 * 与 shape/figure/type/raster-chain 一起进 `checkDoc` 的闭集；Stage/Motion/AudioScore/Play
 * 是同一套铁律下的另外四份（各自带求解入口），因此 `define*Doc` 的 9 个入口全部落在本文件之外
 * 的同级模块里，由 `docs/index.ts` 汇出。
 */
export type AuthoringDoc =
  | ShapeDoc
  | FigureDoc
  | TypeDoc
  | RasterChainDoc
  | CharacterDoc
  | TimelineDoc
  | CameraDoc
  | StageDoc
  | MotionDoc
  | AudioScoreDoc
  | PlayDoc

export type AuthoringDocKind = AuthoringDoc['kind']

export const AUTHORING_DOC_KINDS: readonly AuthoringDocKind[] = [
  'shape',
  'figure',
  'type',
  'raster-chain',
  'character',
  'timeline',
  'camera-plan',
  'stage',
  'motion',
  'audio-score',
  'play'
]
