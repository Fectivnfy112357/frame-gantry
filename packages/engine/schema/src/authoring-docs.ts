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

/** 程序化音调场（field.value）的规范定义；求值在 @framegantry/authoring 的 evalField。 */
export type FieldSpec =
  | { kind: 'constant'; value: number }
  | { kind: 'linear'; from: [number, number]; to: [number, number]; a: number; b: number }
  | { kind: 'radial'; center: [number, number]; radius: number; a: number; b: number; falloff?: 'smooth' | 'linear' | 'inverse' }
  | { kind: 'noise'; seed: number; scale: number; octaves?: number; lacunarity?: number; a?: number; b?: number; ridged?: boolean }
  | { kind: 'combine'; op: 'add' | 'mul' | 'min' | 'max' | 'over'; items: FieldSpec[] }

export interface ShapePartDoc {
  id: string
  /** 几何：路径串（M/L/H/V/C/Q/Z 绝对命令）在**部件本地坐标**里 */
  geometry: { path: string } | { ref: string }
  /** 绑定到关节；缺省绑 root。mirror 沿关节的 x 轴镜像（左右对称体的唯一入口） */
  bind?: { joint: string; offset?: [number, number]; rotation?: number; mirror?: boolean }
  /**
   * 填充：语义 ramp 名 + 档位（数字或 'auto'）。
   * gradient：沿 normal 方向在部件包围盒上把档位从 from 线性插到 to——
   * 半调/网点需要一个**连续音调源**，平涂一件一个档只能画出剪影。
   */
  fill: {
    ramp: string
    level?: number | 'auto'
    gradient?: { normal: [number, number]; from: number; to: number }
    /** 格内渐变的另一端档位：给了就在同一格里从本档平滑过渡到这一档（呈现层按覆盖率逐像素混合） */
    altLevel?: number
    /**
     * 同一部件多条色带：按 axis 把部件切成若干带，每带一条 ramp。
     * 为什么需要：一个部件只能有一条色带时，头发八百多格共用一个色相族，整图颜色上不去。
     * from/to 是**归一化位置**（0 = 该轴起点，1 = 终点），带与带之间不重叠。
     */
    bands?: Array<{ ramp: string; from: number; to: number; axis?: 'x' | 'y' | 'r' }>
  }
  /**
   * 描边。width 用 design 单位给，渲染时按 cell 取整成整数格宽（保证粗细一致）。
   * over：这些部件的填充会压掉本件描边的接缝段（上臂→前臂这类同材质连续体不再各自描一圈）。
   */
  stroke?: {
    width: number
    role: string
    join?: 'miter'
    over?: string[]
    /**
     * 描边档位（音调直通路径用）。缺省 0 = 最暗。
     * 为什么要它：暗底亮点的画面上「最暗」等于没有点，描边会静默消失；
     * 描边的可见性必须是作者能给的，不能写死。
     */
    level?: number
    /** 描边变宽幅度 0..1（1 = 背光侧更重、受光侧更细）；0 = 等宽 */
    taper?: number
    /**
     * 描边策略。material（默认）= 同一条 ramp 的部件之间不描边（只留整块的外轮廓）；
     * manual = 只按 over 列表压接缝。同材质各自描一圈，在 64 格尺度上会把墨摊到三成落格。
     */
    mode?: 'material' | 'manual'
  }
  /**
   * 跨版擦除（knockout）：本件所在的那一圈要从**所有墨版**里挖空，
   * 于是暗底上它读成一道缝、亮底上读成一条实线。宽度由引擎按网点间距定，不写这里。
   */
  knockout?: { widthCells: number }
  /** 光向分档（cel）：按格心相对部件中心的投影给档，不再依赖作者画区域 */
  terminator?: { hi?: number; lo?: number; radius?: number }
  /** 程序化场调制音调（field.value）：把场值混进档位，做出形体明暗 */
  field?: { spec: FieldSpec; mode?: 'mix' | 'mul'; amount?: number }
  /** 沿轮廓的内缩环（形体光照的最小实现）：环内降/升档 */
  insetShade?: { widthCells: number; level: number; side?: 'all' }
  /**
   * 形体光照（距离场）：部件内部按「到边界的距离」从 near 衰减到 far。
   * 明暗跟着形体走，而不是整块一个档——这是脸有体积、不是平贴面的前置。
   */
  formShade?: { radiusCells: number; near: number; far: number }
  /**
   * 件内结构（凸/凹/脊/沟/褶）：作者用结构名词 + 相对量声明，引擎把它变成高度场。
   * 坐标是 design 坐标；h 是无量纲幅度，高低由 kind 决定（凹/沟为负）。
   */
  structures?: Array<{
    kind: 'bump' | 'dent' | 'ridge' | 'groove' | 'fold'
    at: [number, number]
    to?: [number, number]
    r: number
    h: number
    sharp?: number
  }>
  /**
   * 引擎推导的明暗场（形体 + 主光 + 走向）。作者只声明「要有明暗」，
   * 窗口 lo/hi 由引擎按量程定标给出，不在这里手调。
   */
  relief?: {
    lo: number
    hi: number
    edgeWeight?: number
    lightWeight?: number
    light?: [number, number]
    edgeCells?: number
    strand?: { weight: number; freqCells: number; along: 'x' | 'y' }
    /** 轮廓提亮：沿边界 widthCells 格抬高 gain 档（1 档 = 调色板一步） */
    rim?: { widthCells: number; gain: number }
    /** 高度场边缘项权重：1 = 旧行为（边界被顶到最高档），压小才有"沿边高光"的提升空间 */
    heightWeight?: number
    /** 局部高光：at 处最亮、radius 内线性衰减，gain 是档数（第二个光源） */
    highlights?: Array<{
      at: [number, number]
      radius: number
      gain: number
      /** 'edge' = 只照亮朝 dir 那一侧、贴边界 widthCells 格内的一条带（沿边高光）；缺省是圆点光 */
      falloff?: 'radial' | 'edge'
      dir?: [number, number]
      widthCells?: number
    }>
  }
  /**
   * 布尔（语义级，落到渲染掩码，不是多边形裁剪）：
   *   clip：本件只画在这个部件内部（交）= ResolvedLayer.clip
   *   subtract：本件不画在这些部件上（差）= ResolvedLayer.exclude
   * 为什么不做通用多边形裁剪：网点尺度下「画/不画在某格」就是全部效果，
   * 而多边形布尔自交在凹角上要一整套裁剪算法；这里只保证同一条判据（格子归属）只有一份实现。
   */
  clip?: string
  subtract?: string[]
  /**
   * 内联操作数：直接给路径（编译期已解析成 design 坐标）。
   * 用来表达「挖一个孔」这类不该变成一件部件的东西——环形辫的洞就是内联的，
   * 否则那件「洞」既会被判成废件，也要占一个 id 与一个层序。
   */
  clipShape?: { path: string }
  subtractShapes?: Array<{ path: string }>
  /** 阴影/高光区域：同一 ramp 的其它档位，按 order 依次叠在填充之上 */
  shade?: Array<{ id: string; path: string; bias?: number | 'auto' }>
  /** 复合件 id：多件声明同一个 unit 时，验收/诊断按单元聚合（引擎不解释它的语义） */
  unit?: string
  /**
   * 局部前后：在 path 这个区域内，本件压到 over 那件之上（不改全局 order）。
   * 用来表达「同一件在前额要在前、在肩后要在后」这类按区域的前后关系。
   */
  frontIn?: { over: string; path: string }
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
  /**
   * 网点屏（raster.halftone）。regions 让同一块网屏在不同区域有各自的掩码/映射/底色/点色——
   * 参考帧的「洋红底暗点 | 斜切 | 黑底亮点」就是一条屏的两个 region，不再是 SDK 层的临时拼装。
   */
  screen?: ScreenDoc
}

export interface ScreenRegionDoc {
  id: string
  /** 作用域；缺省 = 全幅 */
  mask?: { kind: 'halfplane'; point: [number, number]; normal: [number, number] }
  ground: string
  ink: string
  radius?: { min: number; max: number }
  mapping?: 'ink' | 'area' | 'radius'
  polarity?: 'screen' | 'inverse'
  divider?: { width: number; color: string }
  tone?: { scale?: number; black?: number; white?: number; gamma?: number }
}

export interface ScreenDoc {
  kind: 'halftone'
  /** 网点间距（输出像素） */
  pitch: number
  angle?: number
  phase?: [number, number]
  dotShape?: 'round' | 'square'
  curve?: { gamma?: number; contrast?: number }
  /** 屏之前的局部对比增强：让 3–4px 的特征（发丝/眼线/唇线）仍能改变点径 */
  edgeBoost?: { radiusPx: number; amount: number }
  regions: ScreenRegionDoc[]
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
  /** 多色标色带：definePaletteDoc 会展开成 ramps（色相/饱和/明度一起走），渲染侧只认 ramps */
  bands?: Record<string, { stops: string[]; steps: number; space?: 'rgb' | 'hsl' }>
}

export const AUTHORING_DOC_KINDS: ReadonlyArray<AuthoringDocKind> = ['shape', 'figure', 'raster-chain', 'camera-plan']
