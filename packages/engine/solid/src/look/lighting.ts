/**
 * 光照预设：内容只说「夜间 / 主光从哪来 / 色温 / 店内灯箱」，
 * 引擎按预设给出天光、主光、补光、实用光源与曝光解算区间。
 *
 * 曝光不是手写数值：render 先按 EV=0 渲一张 1/8 分辨率的探针图，
 * 由这张图的中位亮度解出曝光，再按最终分辨率渲染。解出来的 EV 进 RenderStats，诊断会检查它。
 */
import type { Vec3 } from '../mesh/mesh.ts'

export interface LightDoc {
  preset?: string
  /** 主光方向：相对机位（behind-left / front-right / ...） */
  key?: 'behind-left' | 'behind-right' | 'front-left' | 'front-right' | 'overhead' | 'left' | 'right'
  /** 主光色温（K）；不给就用预设 */
  colorTemp?: number
  /** 主光强度倍数 */
  intensity?: number
  /** 店内灯箱：open（亮着）/ closed（关着）/ dim（半亮） */
  interior?: 'open' | 'closed' | 'dim'
  /** 招牌是否亮 */
  sign?: boolean
  /** 曝光目标（中位亮度）；不给就用预设 */
  exposureTarget?: number
}

export interface LightPreset {
  name: string
  sky: { zenith: Vec3; horizon: Vec3; haze: Vec3 }
  /** 环境光比例（乘天光） */
  ambient: number
  key: { az: number; el: number; color: Vec3; intensity: number; shadow: boolean; shadowRes: number }
  fill: { az: number; el: number; color: Vec3; intensity: number }
  interior: { color: Vec3; intensity: number; spill: number }
  signBoost: number
  practicals: { at: 'street-lamp' | 'entrance'; color: Vec3; intensity: number; radius: number }[]
  fog: { color: Vec3; density: number }
  /** 曝光区间（乘数）与目标中位亮度 */
  exposure: { min: number; max: number; target: number }
  ground: { reflectTint: Vec3; wetness: number }
}

export const LIGHT_PRESETS: Record<string, LightPreset> = {
  'night-street': {
    name: 'night-street',
    sky: { zenith: [0.0022, 0.0028, 0.005], horizon: [0.0075, 0.0088, 0.013], haze: [0.016, 0.018, 0.024] },
    ambient: 0.42,
    key: { az: -118, el: 42, color: [0.52, 0.62, 0.82], intensity: 0.45, shadow: true, shadowRes: 2048 },
    fill: { az: 96, el: 18, color: [0.20, 0.24, 0.34], intensity: 0.10 },
    interior: { color: [1.0, 0.90, 0.74], intensity: 2.3, spill: 1.0 },
    signBoost: 1.05,
    practicals: [
      { at: 'street-lamp', color: [1.0, 0.86, 0.62], intensity: 26, radius: 12 },
      { at: 'entrance', color: [1.0, 0.92, 0.80], intensity: 4.2, radius: 9 }
    ],
    fog: { color: [0.016, 0.019, 0.028], density: 0.028 },
    exposure: { min: 0.6, max: 2.6, target: 0.048 },
    ground: { reflectTint: [0.85, 0.88, 0.95], wetness: 1.0 }
  },
  'late-night': {
    name: 'late-night',
    sky: { zenith: [0.0018, 0.0022, 0.0042], horizon: [0.006, 0.007, 0.011], haze: [0.012, 0.013, 0.018] },
    ambient: 0.30,
    key: { az: -110, el: 50, color: [0.44, 0.56, 0.86], intensity: 0.32, shadow: true, shadowRes: 2048 },
    fill: { az: 90, el: 22, color: [0.16, 0.20, 0.30], intensity: 0.08 },
    interior: { color: [1.0, 0.92, 0.78], intensity: 1.9, spill: 0.8 },
    signBoost: 1.0,
    practicals: [
      { at: 'street-lamp', color: [1.0, 0.85, 0.60], intensity: 18, radius: 11 },
      { at: 'entrance', color: [1.0, 0.90, 0.78], intensity: 7, radius: 8 }
    ],
    fog: { color: [0.010, 0.012, 0.018], density: 0.032 },
    exposure: { min: 0.6, max: 3.4, target: 0.052 },
    ground: { reflectTint: [0.8, 0.85, 0.95], wetness: 1.0 }
  },
  'dusk': {
    name: 'dusk',
    sky: { zenith: [0.016, 0.022, 0.040], horizon: [0.050, 0.055, 0.075], haze: [0.07, 0.07, 0.09] },
    ambient: 0.85,
    key: { az: -100, el: 16, color: [0.95, 0.72, 0.55], intensity: 0.7, shadow: true, shadowRes: 2048 },
    fill: { az: 110, el: 30, color: [0.35, 0.42, 0.62], intensity: 0.22 },
    interior: { color: [1.0, 0.95, 0.88], intensity: 1.4, spill: 0.55 },
    signBoost: 1.0,
    practicals: [
      { at: 'street-lamp', color: [1.0, 0.88, 0.66], intensity: 10, radius: 12 },
      { at: 'entrance', color: [1.0, 0.94, 0.86], intensity: 3.2, radius: 7 }
    ],
    fog: { color: [0.030, 0.034, 0.048], density: 0.012 },
    exposure: { min: 0.5, max: 2.0, target: 0.048 },
    ground: { reflectTint: [0.95, 0.92, 0.88], wetness: 0.75 }
  }
}

/** 色温 → 线性 RGB（黑体近似，Tanner Helland 拟合后转到线性）。 */
export function kelvinToLinear(k: number): Vec3 {
  const t = k / 100
  let r: number, g: number, b: number
  if (t <= 66) {
    r = 255
    g = 99.4708025861 * Math.log(t) - 161.1195681661
    b = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592)
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492)
    b = 255
  }
  const cl = (v: number): number => {
    const x = Math.min(255, Math.max(0, v)) / 255
    return Math.pow(x, 2.2)
  }
  return [cl(r), cl(g), cl(b)]
}

export function lightPreset(name: string | undefined): LightPreset {
  const key = name ?? 'night-street'
  const p = LIGHT_PRESETS[key]
  if (!p) throw new Error('E_LOOK_LIGHT: unknown light preset "' + key + '", known: ' + Object.keys(LIGHT_PRESETS).join(', '))
  return p
}

/** 预设 + 文档覆盖 → 本次渲染真正用的一组光。 */
export interface SolvedLighting {
  preset: LightPreset
  keyAz: number
  keyEl: number
  keyColor: Vec3
  keyIntensity: number
  interiorScale: number
  signScale: number
  exposureTarget: number
  /** 说明：这一组光是怎么来的（进 RenderStats，便于核对） */
  notes: string[]
}

const DIR_WORDS: Record<string, number> = {
  'behind-left': 145, 'behind-right': -145, front: 0, 'front-left': -35, 'front-right': 35,
  left: -80, right: 80, overhead: 0
}

export function solveLighting(doc: LightDoc | undefined, cameraAzimuthDeg: number): SolvedLighting {
  const preset = lightPreset(doc?.preset)
  const notes: string[] = []
  const word = doc?.key ?? 'behind-left'
  const relAz = DIR_WORDS[word] ?? 145
  const keyAz = cameraAzimuthDeg + relAz
  const keyEl = word === 'overhead' ? 78 : preset.key.el
  const keyColor = doc?.colorTemp ? kelvinToLinear(doc.colorTemp) : preset.key.color
  const keyIntensity = preset.key.intensity * (doc?.intensity ?? 1)
  if (doc?.key) notes.push('主光取 "' + doc.key + '"（相对机位 ' + relAz + '°）')
  if (doc?.colorTemp) notes.push('主光色温 ' + doc.colorTemp + 'K')
  const interior = doc?.interior ?? 'open'
  const interiorScale = interior === 'open' ? 1 : interior === 'dim' ? 0.45 : 0
  const signScale = doc?.sign === false ? 0 : 1
  notes.push('店内灯箱 ' + interior + '（×' + interiorScale + '）' + (signScale ? '，招牌点亮' : '，招牌熄灭'))
  return {
    preset,
    keyAz,
    keyEl,
    keyColor,
    keyIntensity,
    interiorScale,
    signScale,
    exposureTarget: doc?.exposureTarget ?? preset.exposure.target,
    notes
  }
}
