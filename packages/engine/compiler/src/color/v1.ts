/**
 * 公共色彩默认值 v1。
 *
 * 工作域：线性 Rec.709 原色、D65 白点、sRGB 传递函数、输出端预乘 alpha。
 * 这里只放**数值权威**：色调映射算子、sRGB 传递、亮度系数。GLSL 片段由同一组常量
 * 生成，页面上的着色器不再手抄一份（抄两份就会漂移，而漂移在这一层等于两条色彩链）。
 *
 * 算子（计划的已定口径，不是审美滤镜）：
 *   Y = dot(C, [.2126, .7152, .0722]);  L = Y/(1+Y);  C1 = C/(1+Y)
 *   若 max(C1) > 1：C2 = L + (C1 - L) · (1 - L)/(max(C1) - L)（逐分量）
 *   否则 C2 = C1
 * 输入是**曝光后的非预乘**线性值；α = 0 输出透明黑，其余在输出端重新预乘。
 */
export const COLOR_V1 = {
  version: 'color/1.0.0',
  /** 工作原色（线性） */
  primaries: 'bt709',
  whitePoint: 'd65',
  /** 输出传递函数 */
  transfer: 'srgb',
  /** alpha 约定：算子吃非预乘，输出端预乘 */
  alpha: 'premultiplied-at-output',
  /** 亮度系数（Rec.709） */
  luma: [0.2126, 0.7152, 0.0722]
} as const

/** 曝光缺省乘数：中性，不映射以外的任何调档。 */
export const DEFAULT_EXPOSURE = 1

export type Rgb = readonly [number, number, number]

export class ColorError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(code + ': ' + message)
    this.name = 'ColorError'
    this.code = code
  }
}

function assertChannel(value: number, what: string): void {
  if (!Number.isFinite(value)) throw new ColorError('E_COLOR_NONFINITE', what + ' must be finite, got ' + value)
  if (value < 0) throw new ColorError('E_COLOR_NEGATIVE', what + ' must be >= 0, got ' + value)
}

/** 逐通道校验：非法数值明示不支持，不能靠编码端夹断冒充。 */
export function assertLinearRgb(rgb: Rgb, what = 'rgb'): Rgb {
  assertChannel(rgb[0], what + '[0]')
  assertChannel(rgb[1], what + '[1]')
  assertChannel(rgb[2], what + '[2]')
  return rgb
}

export function luminance709(rgb: Rgb): number {
  const [r, g, b] = assertLinearRgb(rgb)
  return COLOR_V1.luma[0] * r + COLOR_V1.luma[1] * g + COLOR_V1.luma[2] * b
}

/**
 * 场景色调映射 v1：线性 Rec.709 → 线性 Rec.709（0..1，保亮度、保灰阶单调）。
 * 允许超域去饱和，不承诺饱和度原样。
 */
export function toneMapV1(rgb: Rgb): [number, number, number] {
  const [r, g, b] = assertLinearRgb(rgb)
  const y = COLOR_V1.luma[0] * r + COLOR_V1.luma[1] * g + COLOR_V1.luma[2] * b
  const denom = 1 + y
  const l = y / denom
  const c1: [number, number, number] = [r / denom, g / denom, b / denom]
  const m = Math.max(c1[0], c1[1], c1[2])
  if (m <= 1) return c1
  // m > 1 时 m > l 恒成立（l < 1），分母不会退化
  const k = (1 - l) / (m - l)
  return [l + (c1[0] - l) * k, l + (c1[1] - l) * k, l + (c1[2] - l) * k]
}

/**
 * 预乘入口：吃非预乘颜色 + alpha，输出**预乘**结果。
 * α = 0 给透明黑；否则映射后乘回 α（不能把预乘后的 Y 代入算子）。
 */
export function toneMapPremultipliedV1(rgb: Rgb, alpha: number): [number, number, number] {
  if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1)
    throw new ColorError('E_COLOR_ALPHA_RANGE', 'alpha must be within [0,1], got ' + alpha)
  if (alpha === 0) {
    assertLinearRgb(rgb)
    return [0, 0, 0]
  }
  const mapped = toneMapV1(rgb)
  return [mapped[0] * alpha, mapped[1] * alpha, mapped[2] * alpha]
}

/** sRGB OETF（线性 → 编码）：输出端只做这一次。 */
export function encodeSrgbV1(linear: number): number {
  if (!Number.isFinite(linear)) throw new ColorError('E_COLOR_NONFINITE', 'linear must be finite, got ' + linear)
  const c = Math.min(1, Math.max(0, linear))
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
}

/** sRGB EOTF（编码 → 线性）：读入已编码素材时用，输入域外不猜。 */
export function decodeSrgbV1(encoded: number): number {
  if (!Number.isFinite(encoded)) throw new ColorError('E_COLOR_NONFINITE', 'encoded must be finite, got ' + encoded)
  const c = Math.min(1, Math.max(0, encoded))
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

/** 8 位量化（四舍五入），参考向量的比较单位。 */
export function encodeSrgb8V1(rgb: Rgb): [number, number, number] {
  const enc = (v: number): number => Math.round(encodeSrgbV1(v) * 255)
  return [enc(rgb[0]), enc(rgb[1]), enc(rgb[2])]
}

/** GLSL ES 片段的唯一产源（合成趟内联与 three 的 tonemapping chunk 共用这一份）。 */
export const SRGB_TRANSFER_GLSL = [
  'vec3 linearToSrgbV1(vec3 c){',
  '  vec3 x = clamp(c, 0.0, 1.0);',
  '  vec3 lo = x * 12.92;',
  '  vec3 hi = 1.055 * pow(x, vec3(1.0 / 2.4)) - 0.055;',
  '  return mix(lo, hi, step(vec3(0.0031308), x));',
  '}'
].join('\n')

export const TONE_MAP_V1_GLSL = [
  'vec3 toneMapV1Positive(vec3 x, float y, float white){',
  '  float d = white + y;',
  '  float l = y / d;',
  '  vec3 c1 = x / d;',
  '  float m = max(c1.r, max(c1.g, c1.b));',
  '  if (m > 1.0) {',
  '    float k = (1.0 - l) / (m - l);',
  '    return l + (c1 - vec3(l)) * k;',
  '  }',
  '  return c1;',
  '}',
  'vec3 toneMapV1(vec3 c){',
  '  vec3 x = max(c, vec3(0.0));',
  '  float y = dot(x, vec3(' + COLOR_V1.luma.join(', ') + '));',
  '  return toneMapV1Positive(x, y, 1.0);',
  '}',
  'vec3 toneMapV1SceneExposure(vec3 c, float gain){',
  '  if (gain <= 1.0) return toneMapV1(gain == 1.0 ? c : c * gain);',
  '  vec3 x = max(c, vec3(0.0));',
  '  float y = dot(x, vec3(' + COLOR_V1.luma.join(', ') + '));',
  // Dividing numerator and denominator by gain gives the same gain-before-tone
  // operation without an overflowing HDR intermediate for large finite gains.
  '  return (y == 0.0) ? vec3(0.0) : toneMapV1Positive(x, y, 1.0 / gain);',
  '}'
].join('\n')

/** 合成趟的输出段：场景整合 → 映射 → 编码一次。 */
export const SCENE_OUTPUT_GLSL = [TONE_MAP_V1_GLSL, SRGB_TRANSFER_GLSL].join('\n')

const CUSTOM_TONE_STUB = 'vec3 CustomToneMapping( vec3 color ) { return color; }'

/**
 * 直渲趟（post 关闭）走 three 的材质管线，只有这一处可插：把默认空实现换成 v1。
 * 找不到空实现就抛错——静默不替换等于两条色彩链，宁可失败。
 */
export function patchCustomToneMapping(chunk: string): string {
  if (!chunk.includes(CUSTOM_TONE_STUB))
    throw new ColorError('E_COLOR_CHUNK_UNPATCHED', 'three tonemapping chunk no longer contains the custom stub')
  const replacement = [
    TONE_MAP_V1_GLSL,
    'vec3 CustomToneMapping( vec3 color ) {',
    '  return toneMapV1( color * toneMappingExposure );',
    '}'
  ].join('\n')
  return chunk.replace(CUSTOM_TONE_STUB, replacement)
}
