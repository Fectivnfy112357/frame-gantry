// layout.brand-endcard：片尾品牌锁定（自绘标记 + 词标 + 标语 + 字距拉开的一行脚注 + 细规线）。
// 标记是原创几何（圆角方块 + 强调圆盘 + 斜切缝隙），不从任何外部素材取像素。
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

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t
}

function easeOut(t: number): number {
  const k = clamp01(t)
  return 1 - Math.pow(1 - k, 3)
}

function spread(g: CanvasRenderingContext2D, text: string, cx: number, y: number, gap: number): void {
  let total = 0
  for (const ch of text) total += g.measureText(ch).width + gap
  total -= gap
  let x = cx - total / 2
  for (const ch of text) {
    g.fillText(ch, x, y)
    x += g.measureText(ch).width + gap
  }
}

const BOX = { x: 0, y: 260, w: 1920, h: 620 }

/** 把画布收缩到组件自己的视觉盒：整屏 alpha 画布逐帧叠加是 1080p 上的主要成本与泄漏源。
 *  绘制坐标仍按 1920x1080 舞台写，靠 translate 折算到盒内。 */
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
    ;(el as unknown as Record<string, any>).__end = { canvas, g: canvas.getContext('2d') }
  },

  drawAt(ctx: Record<string, any>) {
    const st = (ctx.el as unknown as Record<string, any>).__end
    if (!st) return
    const canvas = st.canvas as HTMLCanvasElement
    const g = st.g as CanvasRenderingContext2D | null
    if (!g) return
    const el = ctx.el as HTMLElement
    const w = el.clientWidth || 1920
    const h = el.clientHeight || 1080
    applyBox(canvas, BOX)
    g.setTransform(1, 0, 0, 1, -BOX.x, -BOX.y)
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

    const ink = rgbOf(theme['color.text'])
    const accent = rgbOf(theme['color.accent'])
    const muted = rgbOf(theme['color.muted'])
    const paper = rgbOf(theme['color.surface'])
    const family = String(theme['type.family.body'] || 'sans-serif')
    g.clearRect(0, 0, w, h)
    g.textBaseline = 'alphabetic'

    const wordmark = String(s.wordmark ?? 'Linger')
    const tagline = String(s.tagline ?? 'Open-Source Personal Agent That Runs Fully on Your PC.')
    const footer = String(s.footer ?? 'YOUR AGENTS - YOUR MACHINE - YOUR RULES')
    const kicker = String(s.kicker ?? '')

    const markT = easeOut(f / 18)
    const wordT = easeOut((f - 6) / 20)
    const tagT = easeOut((f - 26) / 22)
    const footT = easeOut((f - 40) / 20)

    g.font = '600 118px ' + family
    const wmW = g.measureText(wordmark).width
    const markSize = 104
    const totalW = markSize + 26 + wmW
    const left = (w - totalW) / 2
    const baseY = h * 0.5 + 16

    // 标记
    g.globalAlpha = markT
    const ms = markSize * (0.72 + 0.28 * markT)
    const mx = left + (markSize - ms) / 2
    const my = baseY - ms + 24
    roundRect(g, mx, my, ms, ms, ms * 0.26)
    g.fillStyle = ink8(ink, 0.96)
    g.fill()
    g.fillStyle = ink8(accent, 1)
    g.beginPath()
    g.arc(mx + ms * 0.34, my + ms * 0.66, ms * 0.235, Math.PI * 2, false)
    g.fill()
    g.fillStyle = ink8(paper, 0.98)
    roundRect(g, mx + ms * 0.5, my + ms * 0.2, ms * 0.2, ms * 0.6, ms * 0.1)
    g.fill()
    g.globalAlpha = 1

    // 词标
    g.globalAlpha = wordT
    g.font = '600 118px ' + family
    g.fillStyle = ink8(ink, 0.95)
    g.fillText(wordmark, left + markSize + 26 + (1 - wordT) * 28, baseY)
    g.globalAlpha = 1

    // 标语
    if (tagline) {
      g.globalAlpha = tagT
      g.font = '400 30px ' + family
      g.fillStyle = ink8(muted, 0.95)
      const tw = g.measureText(tagline).width
      g.fillText(tagline, (w - tw) / 2, baseY + 78)
      g.globalAlpha = 1
    }

    if (kicker) {
      g.globalAlpha = tagT
      g.font = '500 18px ' + family
      g.fillStyle = ink8(accent, 0.9)
      spread(g, kicker.toUpperCase(), w / 2, baseY - 132, 6)
      g.globalAlpha = 1
    }

    // 脚注：细规线 + 字距拉开的一行
    g.globalAlpha = footT
    g.fillStyle = ink8(ink, 0.14)
    g.fillRect(w / 2 - 260, h - 150, 520, 1)
    g.font = '500 15px ' + family
    g.fillStyle = ink8(muted, 0.8)
    spread(g, footer.toUpperCase(), w / 2, h - 112, 4.6)
    g.globalAlpha = 1
  }
}
