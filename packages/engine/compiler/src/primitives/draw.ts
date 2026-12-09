/**
 * 2D 图形与文字基础（原语域）。
 *
 * 这些是「绘制动词」而不是画面单元（development §3.5）：形状给点集、渐变给采样器、
 * 变换给矩阵、排版给断行。组件拿它们去画自己的容器，不因此获得旁路能力。
 * 所有函数纯运算：无 DOM、无 canvas、无随机。
 */

export class DrawError extends Error {
  readonly code: string
  constructor(code: string, detail: string) {
    super(code + ': ' + detail)
    this.name = 'DrawError'
    this.code = code
  }
}

export interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

/** 只接受 #rgb / #rrggbb / #rrggbbaa：非法格式抛错，不静默用黑色（那会让「配色写错」表现成黑块）。 */
export function parseColor(input: string): Rgba {
  const s = String(input).trim()
  const m = s.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/)
  if (!m) throw new DrawError('E_DRAW_COLOR', 'expected #rgb/#rrggbb/#rrggbbaa, got "' + s + '"')
  let hex = m[1] as string
  if (hex.length === 3)
    hex = hex
      .split('')
      .map((ch) => ch + ch)
      .join('')
  const r = Number.parseInt(hex.slice(0, 2), 16)
  const g = Number.parseInt(hex.slice(2, 4), 16)
  const b = Number.parseInt(hex.slice(4, 6), 16)
  const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1
  return { r, g, b, a }
}

export interface GradientStop {
  /** 0..1 的位置 */
  at: number
  color: string
}

function sortedStops(stops: readonly GradientStop[]): GradientStop[] {
  if (!Array.isArray(stops) || stops.length < 2) {
    throw new DrawError('E_DRAW_GRADIENT_STOPS', 'a gradient needs at least two stops')
  }
  for (const [i, s] of stops.entries()) {
    if (!Number.isFinite(s.at) || s.at < 0 || s.at > 1) {
      throw new DrawError('E_DRAW_GRADIENT_AT', 'stops[' + i + '].at must be within [0,1], got ' + String(s.at))
    }
    parseColor(s.color)
  }
  return [...stops].sort((x, y) => x.at - y.at)
}

/** 渐变采样：at ∈ [0,1]。色值按线性插值，alpha 单独插值。 */
export function gradientAt(stops: readonly GradientStop[], at: number): Rgba {
  const list = sortedStops(stops)
  if (!Number.isFinite(at))
    throw new DrawError('E_DRAW_GRADIENT_AT', 'sample position must be finite, got ' + String(at))
  const p = Math.min(1, Math.max(0, at))
  let prev = list[0] as GradientStop
  for (const next of list) {
    if (p <= next.at) {
      const span = next.at - prev.at
      const k = span === 0 ? 0 : (p - prev.at) / span
      const a = parseColor(prev.color)
      const b = parseColor(next.color)
      return {
        r: Math.round(a.r + (b.r - a.r) * k),
        g: Math.round(a.g + (b.g - a.g) * k),
        b: Math.round(a.b + (b.b - a.b) * k),
        a: Number((a.a + (b.a - a.a) * k).toFixed(4))
      }
    }
    prev = next
  }
  return parseColor((list[list.length - 1] as GradientStop).color)
}

/** CSS 线性渐变字符串（DOM 组件的落值入口；同样是纯函数，浮点格式固定）。 */
export function cssLinearGradient(angleDeg: number, stops: readonly GradientStop[]): string {
  if (!Number.isFinite(angleDeg)) throw new DrawError('E_DRAW_ANGLE', 'angle must be finite, got ' + String(angleDeg))
  const list = sortedStops(stops)
  const parts = list.map((s) => {
    const c = parseColor(s.color)
    const pct = (s.at * 100).toFixed(2).replace(/\.?0+$/, '')
    return 'rgba(' + c.r + ',' + c.g + ',' + c.b + ',' + c.a + ') ' + pct + '%'
  })
  return 'linear-gradient(' + Number(angleDeg.toFixed(3)) + 'deg, ' + parts.join(', ') + ')'
}

export type ShapeKind = 'rect' | 'ellipse' | 'polygon'

export interface ShapeSpec {
  kind: ShapeKind
  width: number
  height: number
  /** 椭圆近似与圆角多边形的段数；固定值让同一输入恒等 */
  segments?: number
  /** polygon 的边数（>=3） */
  sides?: number
}

/** 形状 → 闭合点集（相对左上角）。椭圆/多边形用固定段数近似，两次调用逐点相等。 */
export function shapePoints(spec: ShapeSpec): { closed: boolean; points: Array<[number, number]> } {
  const { kind, width, height } = spec
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) {
    throw new DrawError('E_DRAW_SHAPE_SIZE', 'width/height must be finite and non-negative')
  }
  if (kind === 'rect') {
    return {
      closed: true,
      points: [
        [0, 0],
        [width, 0],
        [width, height],
        [0, height]
      ]
    }
  }
  const segments = spec.segments ?? 64
  if (!Number.isInteger(segments) || segments < 8) {
    throw new DrawError('E_DRAW_SEGMENTS', 'segments must be an integer >= 8, got ' + String(segments))
  }
  const cx = width / 2
  const cy = height / 2
  if (kind === 'ellipse') {
    const pts: Array<[number, number]> = []
    for (let i = 0; i < segments; i++) {
      const t = (i / segments) * Math.PI * 2
      pts.push([cx + Math.cos(t) * cx, cy + Math.sin(t) * cy])
    }
    return { closed: true, points: pts }
  }
  if (kind === 'polygon') {
    const sides = spec.sides ?? 6
    if (!Number.isInteger(sides) || sides < 3) {
      throw new DrawError('E_DRAW_SIDES', 'polygon sides must be an integer >= 3, got ' + String(sides))
    }
    const pts: Array<[number, number]> = []
    for (let i = 0; i < sides; i++) {
      const t = (i / sides) * Math.PI * 2 - Math.PI / 2
      pts.push([cx + Math.cos(t) * cx, cy + Math.sin(t) * cy])
    }
    return { closed: true, points: pts }
  }
  throw new DrawError('E_DRAW_SHAPE_KIND', 'unknown shape "' + String(kind) + '"; known: rect, ellipse, polygon')
}

export const BLEND_MODES: readonly string[] = [
  'normal',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'color-burn',
  'hard-light',
  'soft-light',
  'difference',
  'exclusion'
]

/** 混合模式：封闭枚举。未知名字抛错，不退回 normal（退回等于「混合没生效」却报告成功）。 */
export function blendMode(name: string): string {
  if (!BLEND_MODES.includes(name)) {
    throw new DrawError('E_DRAW_BLEND', 'unknown blend mode "' + String(name) + '"; known: ' + BLEND_MODES.join(', '))
  }
  return name
}

export interface TransformSpec {
  x?: number
  y?: number
  scale?: number
  /** 角度（度） */
  rotation?: number
  originX?: number
  originY?: number
}

export interface TransformOut {
  matrix: [number, number, number, number, number, number]
  css: string
}

/** 2D 变换：返回仿射矩阵与 CSS 串两份同源结果（矩阵给画布，css 给 DOM）。 */
export function transformOf(spec: TransformSpec): TransformOut {
  const x = spec.x ?? 0
  const y = spec.y ?? 0
  const scale = spec.scale ?? 1
  const rotation = spec.rotation ?? 0
  const ox = spec.originX ?? 0
  const oy = spec.originY ?? 0
  for (const [k, v] of Object.entries({ x, y, scale, rotation, ox, oy })) {
    if (!Number.isFinite(v)) throw new DrawError('E_DRAW_TRANSFORM', k + ' must be finite, got ' + String(v))
  }
  if (scale < 0) throw new DrawError('E_DRAW_SCALE', 'scale must be >= 0, got ' + String(scale))
  const rad = (rotation * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  // 先平移到原点、旋转缩放、再平移回来，最后叠加位移
  const a = cos * scale
  const b = sin * scale
  const c = -sin * scale
  const d = cos * scale
  const e = x + ox - (a * ox + c * oy)
  const f = y + oy - (b * ox + d * oy)
  const round = (v: number): number => Number(v.toFixed(6))
  return {
    matrix: [round(a), round(b), round(c), round(d), round(e), round(f)],
    css:
      'translate(' +
      round(x) +
      'px,' +
      round(y) +
      'px) rotate(' +
      Number(rotation.toFixed(4)) +
      'deg) scale(' +
      Number(scale.toFixed(6)) +
      ')'
  }
}

export interface TypeSpec {
  text: string
  /** 每行最大字符数（CJK 按字符断，拉丁按词断） */
  maxCharsPerLine: number
  /** 行数上限；超出抛错，不截断（requirements §4 的「溢出必须明确报错」） */
  maxLines?: number
}

/** 排版断行：确定性的贪心断行。溢出抛可执行错误（指出行数、上限、怎么改）。 */
export function typeLines(spec: TypeSpec): { lines: string[] } {
  const { text, maxCharsPerLine } = spec
  if (typeof text !== 'string') throw new DrawError('E_DRAW_TEXT', 'text must be a string')
  if (!Number.isInteger(maxCharsPerLine) || maxCharsPerLine < 1) {
    throw new DrawError('E_DRAW_TEXT_WIDTH', 'maxCharsPerLine must be an integer >= 1, got ' + String(maxCharsPerLine))
  }
  const maxLines = spec.maxLines
  // 用码点转义写死 CJK/全角区间：直接写字符会把 U+3000 之类的不可见空白带进源码
  const isCjk = (ch: string): boolean => /[\u3000-\u9fff\uff00-\uffef]/.test(ch)
  const words: string[] = []
  let buf = ''
  for (const ch of text) {
    if (isCjk(ch) || ch === ' ') {
      if (buf) words.push(buf)
      buf = ''
      if (ch !== ' ') words.push(ch)
      if (ch === ' ') words.push(' ')
    } else {
      buf += ch
    }
  }
  if (buf) words.push(buf)
  const lines: string[] = []
  let line = ''
  for (const w of words) {
    if (w === ' ' && line.length === 0) continue
    if ([...line, ...w].length > maxCharsPerLine && line.length > 0) {
      lines.push(line)
      line = w === ' ' ? '' : w
      continue
    }
    if ([...w].length > maxCharsPerLine) {
      // 单词本身就超宽：按字符硬切，但仍是同一条确定性规则
      const chars = [...w]
      for (let i = 0; i < chars.length; i += maxCharsPerLine) {
        const chunk = chars.slice(i, i + maxCharsPerLine).join('')
        if (i === 0 && line.length === 0 && chunk.length === maxCharsPerLine) lines.push(chunk)
        else if (line.length + chunk.length > maxCharsPerLine && line.length > 0) {
          lines.push(line)
          line = chunk
        } else line += chunk
      }
      continue
    }
    line += w
  }
  if (line.length > 0) lines.push(line)
  if (typeof maxLines === 'number' && lines.length > maxLines) {
    throw new DrawError(
      'E_DRAW_TEXT_OVERFLOW',
      'text needs ' + lines.length + ' lines but maxLines=' + maxLines + '; shorten the slot value or raise maxLines'
    )
  }
  return { lines }
}
