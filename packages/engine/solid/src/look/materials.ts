/**
 * 材质按「角色」声明：内容只说这是混凝土 / 玻璃 / 金属 / 发光招牌 / 湿地面，
 * 引擎按角色给反照率、粗糙度、透射、自发光与程序化纹理。金额、色值不写进场景文档。
 *
 * 颜色一律线性空间（不是 sRGB），曝光与色彩空间转换只在 render 里做一次。
 */
export type Pattern = 'none' | 'tiles' | 'goods' | 'plank' | 'stripe' | 'weave'

export interface TextBlock {
  text: string
  height: number
  at: [number, number]
  ink: [number, number, number]
  tracking?: number
}

export interface Decal {
  kind: 'label'
  /** 单段文字（blocks 存在时忽略） */
  text: string
  /** 多段文字：招牌上的店名 + 副标 + 24H */
  blocks?: TextBlock[]
  /** 字高（米） */
  height: number
  /** 文字块中心在 UV 上的位置（0..1，u 沿面横轴、v 沿面纵轴） */
  at?: [number, number]
  /** 字色（线性） */
  ink: [number, number, number]
  /** 字距系数（相对字高） */
  tracking?: number
}

export interface Material {
  /** 线性反照率 */
  albedo: [number, number, number]
  /** 粗糙度 0 镜面 1 漫反射 */
  rough: number
  /** 金属度（影响高光色） */
  metal: number
  /** 自发光（线性，乘法强度在预设里） */
  emissive?: [number, number, number]
  /** 透射率：0 不透明，>0 玻璃 */
  transmission?: number
  /** 地面反射权重（0 不反，1 镜面） */
  reflect?: number
  /** 程序化纹理 */
  pattern?: Pattern
  /** 纹理特征尺度（米）：贴图密度诊断按它与相机距离算每像素米数 */
  grain?: number
  /** 贴花：招牌文字 */
  decal?: Decal
  /** 双面渲染（玻璃薄片） */
  thin?: boolean
  /** 玻璃厚度（米）：折射位移与吸收都按它算 */
  thickness?: number
  /** 自发光泄漏到环境的强度（灯箱会照亮周围） */
  spill?: number
}

const M = (albedo: [number, number, number], rough: number, extra: Partial<Material> = {}): Material => ({ albedo, rough, metal: 0, ...extra })

export const MATERIALS: Record<string, Material> = {
  // 结构与外墙
  'concrete.cold': M([0.055, 0.058, 0.062], 0.82, { pattern: 'grain', grain: 0.55 }),
  'concrete.pavers': M([0.062, 0.064, 0.068], 0.72, { pattern: 'tiles', grain: 0.45 }),
  'plaster.warm': M([0.10, 0.085, 0.072], 0.78, { pattern: 'plank', grain: 0.35 }),
  'plaster.panel': M([0.030, 0.029, 0.028], 0.88, { pattern: 'grain', grain: 0.7 }),
  'metal.dark': M([0.030, 0.031, 0.034], 0.42, { metal: 0.85 }),
  'metal.steel': M([0.16, 0.165, 0.175], 0.34, { metal: 0.9 }),
  'metal.alu': M([0.30, 0.31, 0.32], 0.30, { metal: 0.95 }),
  'rubber.black': M([0.012, 0.012, 0.013], 0.65),
  'paint.orange': M([0.62, 0.16, 0.02], 0.55),
  'paint.white': M([0.55, 0.56, 0.56], 0.6),
  'paint.red': M([0.35, 0.03, 0.025], 0.5),

  // 街道
  'asphalt.wet': M([0.020, 0.021, 0.024], 0.22, { reflect: 0.85, pattern: 'none', grain: 0.8 }),
  'paver.wet': M([0.055, 0.057, 0.060], 0.18, { reflect: 0.78, pattern: 'tiles', grain: 0.55 }),
  'road.paint': M([0.42, 0.43, 0.44], 0.45, { reflect: 0.35 }),

  // 店面
  'glass.clear': M([0.42, 0.50, 0.54], 0.03, { transmission: 0.06, thin: true, metal: 0.0, thickness: 0.012 }),
  'glass.tint': M([0.30, 0.36, 0.40], 0.08, { transmission: 0.18, thin: true }),
  'sign.panel': M([0.80, 0.80, 0.78], 0.88, {
    emissive: [0.225, 0.223, 0.216],
    pattern: 'none',
    grain: 1.2,
    decal: { kind: 'label', text: 'HOSHIZORA', height: 0.34, at: [0.5, 0.56], ink: [0.02, 0.02, 0.02], tracking: 0.16 }
  }),
  'sign.sub': M([0.80, 0.80, 0.78], 0.88, {
    emissive: [1.0, 0.98, 0.94],
    decal: { kind: 'label', text: 'MART', height: 0.10, at: [0.5, 0.30], ink: [0.05, 0.05, 0.05], tracking: 0.5 }
  }),
  'sign.hours': M([0.80, 0.80, 0.78], 0.55, {
    emissive: [1.0, 0.98, 0.94],
    decal: { kind: 'label', text: '24H', height: 0.22, at: [0.22, 0.5], ink: [0.02, 0.02, 0.02], tracking: 0.2 }
  }),
  'sign.glow': M([0.9, 0.9, 0.88], 0.5, { emissive: [1.0, 0.97, 0.92], spill: 1.0 }),
  'neon.red': M([0.5, 0.05, 0.04], 0.4, { emissive: [0.9, 0.06, 0.05], spill: 0.6 }),
  'lamp.lens': M([0.9, 0.86, 0.78], 0.4, { emissive: [1.0, 0.88, 0.66], spill: 1.0 }),

  // 店内
  'interior.wall': M([0.070, 0.069, 0.066], 0.93, { pattern: 'grain', grain: 0.35 }),
  'interior.ceiling': M([0.048, 0.047, 0.046], 0.94, { pattern: 'grain', grain: 0.25 }),
  'interior.lightbox': M([0.85, 0.84, 0.80], 0.5, { emissive: [1.0, 0.96, 0.88], spill: 1.0 }),
  'shelf.metal': M([0.34, 0.33, 0.31], 0.55, { metal: 0.6 }),
  'shelf.goods': M([0.50, 0.48, 0.44], 0.7, { pattern: 'goods', grain: 0.18, emissive: [0.05, 0.048, 0.042] }),
  'counter.white': M([0.40, 0.395, 0.385], 0.62),
  'floor.tile': M([0.045, 0.044, 0.043], 0.40, { pattern: 'tiles', grain: 0.45 }),

  // 小物
  'bin.steel': M([0.22, 0.22, 0.225], 0.42, { metal: 0.75 }),
  'wood.warm': M([0.16, 0.105, 0.065], 0.75, { pattern: 'plank', grain: 0.4 }),
  'panel.dark': M([0.020, 0.021, 0.023], 0.5, { metal: 0.3 }),
  'paper.white': M([0.55, 0.55, 0.535], 0.8)
}

export function material(name: string): Material {
  const m = MATERIALS[name]
  if (!m) throw new Error('E_LOOK_MATERIAL: unknown material role "' + name + '", known: ' + Object.keys(MATERIALS).join(', '))
  return m
}

export function lookNames(): string[] {
  return Object.keys(MATERIALS)
}
