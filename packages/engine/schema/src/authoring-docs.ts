/**
 * 资产文档族（S1）：ShapeDoc / FigureDoc / RasterChainDoc / CameraPlan 的类型。
 *
 * 三条铁律（设计文档 §2.8.2）：纯数据可哈希（无函数、可序列化往返）、不进 Project、
 * 必带 schemaVersion。进 manifest.assets[] 的方式是把 kind 取这里声明的值，加 sha256。
 *
 * 本文件只有类型，运行时校验在 @framegantry/authoring 的 checkDoc：
 * 校验要用到几何（闭合、面积），放到 schema 会让 schema 反向依赖几何。
 */

/** 资产 kind 的新增值（manifest.ASSET_KINDS 的 9 值 → 本版只在文档侧声明，未改枚举）。 */
export type AuthoringDocKind = 'shape' | 'figure' | 'raster-chain' | 'camera-plan'

export interface ShapePartDoc {
  id: string
  /** 几何：路径串（M/L/H/V/C/Q/Z 绝对命令）在**部件本地坐标**里 */
  geometry: { path: string } | { ref: string }
  /** 绑定到关节；缺省绑 root */
  bind?: { joint: string; offset?: [number, number]; rotation?: number }
  /**
   * 填充：语义 ramp 名 + 档位（数字或 'auto'）。
   * gradient：沿 normal 方向在部件包围盒上把档位从 from 线性插到 to——
   * 半调/网点需要一个**连续音调源**，平涂一件一个档只能画出剪影。
   */
  fill: {
    ramp: string
    level?: number | 'auto'
    gradient?: { normal: [number, number]; from: number; to: number }
  }
  /**
   * 描边。width 用 design 单位给，渲染时按 cell 取整成整数格宽（保证粗细一致）。
   * over：这些部件的填充会压掉本件描边的接缝段（上臂→前臂这类同材质连续体不再各自描一圈）。
   */
  stroke?: { width: number; role: string; join?: 'miter'; over?: string[] }
  /** 光向分档（cel）：按格心相对部件中心的投影给档，不再依赖作者画区域 */
  terminator?: { hi?: number; lo?: number; radius?: number }
  /** 阴影/高光区域：同一 ramp 的其它档位，按 order 依次叠在填充之上 */
  shade?: Array<{ id: string; path: string; bias?: number | 'auto' }>
  /** 全序；重复即 E_SHAPE_ORDER */
  order: number
}

export interface ShapeDoc {
  kind: 'shape'
  schemaVersion: 1
  id: string
  units: 'design'
  parts: ShapePartDoc[]
  groups?: Array<{ id: string; parts: string[] }>
}

export interface FigureDoc {
  kind: 'figure'
  schemaVersion: 1
  id: string
  units: 'design'
  rig: {
    proportions: Record<string, number>
    /** 脚底位置（design-space） */
    feet: [number, number]
    /** 脚底到头顶的高度；头高 = totalHeight * headRatio */
    totalHeight: number
  }
  parts: ShapePartDoc[]
  /** 命名姿态 = 关节角表（度） */
  poses?: Record<string, Record<string, number>>
  /** 表情只走通道，不给「换一张脸」的入口（§3.2.2 规则 ③） */
  expressions?: Record<string, ExpressionChannels>
}

export interface ExpressionChannels {
  browTilt?: number
  browRaise?: number
  eyeOpen?: number
  mouthShape?: number
  pupilScale?: number
  blush?: number
}

export type RasterOpDoc =
  | { op: 'threshold'; levels: number; value?: number }
  | { op: 'quantize'; palette: string; metric?: 'rgb' | 'weighted' }
  | { op: 'dither'; matrix: 2 | 4 | 8; strength: number; mode?: 'ordered' | 'diffusion' }
  | { op: 'halftone'; pitch: number; angle: number; dotShape?: 'round' | 'square' | 'line' }
  | { op: 'channel-offset'; dx: number; dy: number }
  | { op: 'crt'; amount: number }
  | { op: 'grain'; amount: number }

export interface RasterChainDoc {
  kind: 'raster-chain'
  schemaVersion: 1
  id: string
  source: { kind: 'layer' | 'mask' | 'field'; ref?: string; field?: string }
  /** cell 与 anchor 都是 design-space 单位 */
  grid: { cell: number; anchor: [number, number] }
  /** 调色板资产 id */
  palette?: string
  ops: RasterOpDoc[]
}

export interface CameraPlan {
  kind: 'camera-plan'
  schemaVersion: 1
  id: string
  rig: { kind: 'static' | 'push' | 'pan'; from?: [number, number]; to?: [number, number] }
  target: [number, number]
  damping: number
  fov: [number, number]
  shake?: { amplitude: number; frequency: number; seed: number }
}

/** 一份调色板资产：语义名 → 有序色带。palette.ramp 的产物也是这个形状。 */
export interface PaletteDoc {
  kind: 'palette'
  schemaVersion: 1
  id: string
  ramps: Record<string, string[]>
}

export const AUTHORING_DOC_KINDS: ReadonlyArray<AuthoringDocKind> = ['shape', 'figure', 'raster-chain', 'camera-plan']
