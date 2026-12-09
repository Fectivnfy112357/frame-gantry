// layout.type-demo：代码输入窗（标题栏 + 等宽逐字打字 + 光标 + 可选按钮与提示气泡）。
// 打字进度只由帧号推出（无跨帧状态），因此乱序 seek 同帧同画面。
// 注意：主题令牌只有单一字体族入口（type.family.body），等宽族没有对应令牌，
// 这里直接在 canvas 里给等宽栈（canvas 的 font 字符串不在 LINT-THEME-002/+003 的判据面内）。
type RGB = [number, number, number]

function rgbOf(hex: unknown): RGB {
  const s = String(hex ?? '')
    .trim()
    .replace('#', '')
  const f =
    s.length === 3
      ? s
          .split('')
          .map((c) => c + c)
          .join('')
      : s
  const v = parseInt(f.slice(0, 6), 16) || 0
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}

function mixTo(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t))
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
}

function byte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0')
}

function ink8(c: RGB, alpha: number): string {
  return '#' + byte(c[0]) + byte(c[1]) + byte(c[2]) + byte(Math.max(0, Math.min(1, alpha)) * 255)
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const k = Math.max(0, Math.min(r, w / 2, h / 2))
  g.beginPath()
  g.moveTo(x + k, y)
  g.lineTo(x + w - k, y)
  g.quadraticCurveTo(x + w, y, x + w, y + k)
  g.lineTo(x + w, y + h - k)
  g.quadraticCurveTo(x + w, y + h, x + w - k, y + h)
  g.lineTo(x + k, y + h)
  g.quadraticCurveTo(x, y + h, x, y + h - k)
  g.lineTo(x, y + k)
  g.quadraticCurveTo(x, y, x + k, y)
  g.closePath()
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function easeOut(v: number): number {
  const k = clamp01(v)
  return 1 - Math.pow(1 - k, 3)
}

const BOX = { x: 240, y: 280, w: 1440, h: 580 }
const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

function applyBox(canvas: HTMLCanvasElement, box: { x: number; y: number; w: number; h: number }): void {
  if (canvas.style.left !== box.x + 'px') canvas.style.left = box.x + 'px'
  if (canvas.style.top !== box.y + 'px') canvas.style.top = box.y + 'px'
  if (canvas.style.width !== box.w + 'px') canvas.style.width = box.w + 'px'
  if (canvas.style.height !== box.h + 'px') canvas.style.height = box.h + 'px'
  canvas.style.position = 'absolute'
  canvas.style.display = 'block'
  if (canvas.width !== box.w || canvas.height !== box.h) {
    canvas.width = box.w
    canvas.height = box.h
  }
}

export default {
  mount(el: HTMLElement) {
    const canvas = document.createElement('canvas')
    applyBox(canvas, BOX)
    el.appendChild(canvas)
    ;(el as unknown as Record<string, any>).__td = { canvas, g: canvas.getContext('2d') }
  },

  drawAt(ctx: Record<string, any>) {
    const st = (ctx.el as unknown as Record<string, any>).__td
    if (!st) return
    const canvas = st.canvas as HTMLCanvasElement
    const g = st.g as CanvasRenderingContext2D | null
    if (!g) return
    const s = ctx.slots || {}
    const theme = ctx.theme
    const f = (ctx.frameIndex as number) + (typeof s.phase === 'number' ? s.phase : 0)

    // 入退场：宿主在节点区间之外不再调用 drawAt，画面上会残留最后一帧（引擎没有实例卸载）。
    // 因此节点在自己的末尾 10 帧把整层淡到 0，残留帧是完全透明的；开头 8 帧淡入，避免硬起。
    const _el = ctx.el as HTMLElement
    const _from = typeof s.fadeIn === 'number' ? s.fadeIn : -1e9
    const _to = typeof s.fadeOut === 'number' ? s.fadeOut : 1e9
    const _a = Math.max(0, Math.min(1, (f - _from) / 8, (_to - 1 - f) / 10))
    const _aText = _a.toFixed(3)
    if (_el.style.opacity !== _aText) _el.style.opacity = _aText
    if (_a <= 0) return

    applyBox(canvas, BOX)
    g.setTransform(1, 0, 0, 1, -BOX.x, -BOX.y)
    g.clearRect(BOX.x, BOX.y, BOX.w, BOX.h)

    const paper = rgbOf(theme['color.surface'])
    const ink = rgbOf(theme['color.text'])
    const accent = rgbOf(theme['color.accent'])
    const muted = rgbOf(theme['color.muted'])
    const family = String(theme['type.family.body'] || 'sans-serif')
    const white = mixTo(paper, [255, 255, 255], 0.97)

    const text = String(s.text ?? 'make something useless')
    const button = String(s.button ?? '')
    const tip = String(s.tip ?? '')
    const cw = 1180
    const chh = 470
    const x = BOX.x + (BOX.w - cw) / 2
    const enter = easeOut(f / 18)
    const y = BOX.y + 60 + (1 - enter) * 40
    g.globalAlpha = enter

    roundRect(g, x - 2, y + 12, cw + 4, chh, 22)
    g.fillStyle = ink8(ink, 0.07)
    g.fill()
    roundRect(g, x, y, cw, chh, 20)
    g.fillStyle = ink8(white, 1)
    g.fill()

    // 标题栏
    roundRect(g, x, y, cw, 58, 20)
    g.fillStyle = ink8(ink, 0.04)
    g.fill()
    g.fillRect(x, y + 38, cw, 20)
    for (let i = 0; i < 3; i++) {
      g.fillStyle = ink8(i === 0 ? accent : ink, i === 0 ? 0.9 : 0.16)
      g.beginPath()
      g.arc(x + 26 + i * 18, y + 29, 5.5, Math.PI * 2, false)
      g.fill()
    }
    g.font = '500 22px ' + family
    g.fillStyle = ink8(ink, 0.8)
    g.textBaseline = 'middle'
    g.fillText('MiniMax Code', x + 96, y + 30)
    g.font = '400 17px ' + family
    g.fillStyle = ink8(muted, 0.9)
    g.textAlign = 'right'
    g.fillText('Local AI', x + cw - 24, y + 30)
    g.textAlign = 'left'

    // 逐字打字
    const typed = Math.max(0, Math.min(text.length, Math.floor((f - 10) / 3)))
    const shown = text.slice(0, typed)
    const lineY = y + 210
    const size = 44
    g.font = '400 ' + size + 'px ' + MONO
    g.fillStyle = ink8(ink, 0.9)
    g.textBaseline = 'alphabetic'
    g.fillText(shown, x + 56, lineY)
    const shownW = g.measureText(shown).width
    if (typed < text.length || f % 20 < 13) {
      g.fillStyle = ink8(accent, 0.9)
      g.fillRect(x + 56 + shownW + 4, lineY - size * 0.72, size * 0.34, size * 0.86)
    }
    // 基线
    g.fillStyle = ink8(ink, 0.12)
    g.fillRect(x + 56, lineY + 22, cw - 112, 2)

    g.font = '400 19px ' + family
    g.fillStyle = ink8(muted, 0.75)
    g.fillText('Linking...', x + 56, lineY + 66)

    // 按钮与提示气泡
    if (button) {
      const appear = easeOut((f - text.length * 3 - 24) / 14)
      if (appear > 0) {
        g.globalAlpha = enter * appear
        g.font = '500 21px ' + family
        const bw = g.measureText(button).width + 62
        const bx = x + 56 + (1 - appear) * 10
        const by = lineY + 108
        roundRect(g, bx, by, bw, 52, 26)
        g.fillStyle = ink8(ink, 0.9)
        g.fill()
        g.fillStyle = ink8(paper, 0.96)
        g.textBaseline = 'middle'
        g.fillText(button, bx + 31, by + 27)
        g.textBaseline = 'alphabetic'

        if (tip) {
          const tipT = easeOut((f - text.length * 3 - 42) / 12)
          g.globalAlpha = enter * tipT
          g.font = '400 17px ' + family
          const tw = g.measureText(tip).width + 30
          const tx = bx + bw + 18
          roundRect(g, tx, by + 8, tw, 36, 8)
          g.fillStyle = ink8(ink, 0.86)
          g.fill()
          g.fillStyle = ink8(white, 1)
          g.textBaseline = 'middle'
          g.fillText(tip, tx + 15, by + 26)
          g.textBaseline = 'alphabetic'
        }
        g.globalAlpha = enter
      }
    }
    g.globalAlpha = 1
  }
}
