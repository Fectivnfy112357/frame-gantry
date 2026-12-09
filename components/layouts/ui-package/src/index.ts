// layout.ui-package：交付包卡（标题 + 进度徽标 + 逐行文件条目 + 页脚说明）。
// 条目为「名称|元信息」形式；条目出现与进度环只由帧号推出。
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

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t
}

function easeOut(t: number): number {
  const k = clamp01(t)
  return 1 - Math.pow(1 - k, 3)
}

function shell(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  paper: RGB,
  ink: RGB,
  r: number
): void {
  const white = mixTo(paper, [255, 255, 255], 0.95)
  softShadow(g, x, y, w, h, r, ink)
  roundRect(g, x, y, w, h, r)
  g.fillStyle = ink8(white, 0.98)
  g.fill()
  roundRect(g, x, y, w, h, r)
  g.strokeStyle = ink8(ink, 0.075)
  g.lineWidth = 1
  g.stroke()
}

const BOX = { x: 0, y: 300, w: 1920, h: 500 }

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
    ;(el as unknown as Record<string, any>).__pkg = { canvas, g: canvas.getContext('2d') }
  },

  drawAt(ctx: Record<string, any>) {
    const st = (ctx.el as unknown as Record<string, any>).__pkg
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

    const paper = rgbOf(theme['color.surface'])
    const ink = rgbOf(theme['color.text'])
    const accent = rgbOf(theme['color.accent'])
    const muted = rgbOf(theme['color.muted'])
    const family = String(theme['type.family.body'] || 'sans-serif')
    g.clearRect(0, 0, w, h)

    const title = String(s.title ?? 'Package')
    const badge = String(s.badge ?? '3 / 3')
    const footnote = String(s.footnote ?? '')
    const items = Array.isArray(s.items) ? (s.items as unknown[]).map(String) : []
    const blockW = 880
    const blockH = 132 + Math.max(1, items.length) * 74 + 96
    const x = (w - blockW) / 2
    const y = (h - blockH) / 2
    const enter = easeOut(f / 16)
    g.globalAlpha = enter
    shell(g, x, y + (1 - enter) * 24, blockW, blockH, paper, ink, 24)

    // 头部
    g.textBaseline = 'middle'
    g.font = '600 30px ' + family
    g.fillStyle = ink8(ink, 0.9)
    g.fillText(title, x + 40, y + 56)

    g.font = '400 19px ' + family
    const bw = g.measureText(badge).width + 46
    roundRect(g, x + blockW - 40 - bw, y + 38, bw, 36, 18)
    g.fillStyle = ink8(accent, 0.13)
    g.fill()
    g.fillStyle = ink8(accent, 1)
    g.beginPath()
    g.arc(x + blockW - 40 - bw + 20, y + 56, 4.5, Math.PI * 2, false)
    g.fill()
    g.fillStyle = ink8(ink, 0.72)
    g.fillText(badge, x + blockW - 40 - bw + 32, y + 57)

    g.fillStyle = ink8(ink, 0.07)
    g.fillRect(x + 40, y + 92, blockW - 80, 1)

    // 条目
    for (let i = 0; i < items.length; i++) {
      const appear = easeOut((f - 6 - i * 5) / 10)
      if (appear <= 0) break
      const raw = items[i] ?? ''
      const cut = raw.indexOf('|')
      const name = cut >= 0 ? raw.slice(0, cut) : raw
      const meta = cut >= 0 ? raw.slice(cut + 1) : ''
      const ry = y + 116 + i * 74
      g.globalAlpha = enter * appear
      roundRect(g, x + 40, ry, blockW - 80, 60, 12)
      g.fillStyle = ink8(ink, 0.038)
      g.fill()
      // 文件小图标
      roundRect(g, x + 60, ry + 16, 26, 30, 4)
      g.fillStyle = ink8(accent, 0.28 + 0.3 * appear)
      g.fill()
      g.fillStyle = ink8(paper, 0.95)
      g.fillRect(x + 66, ry + 24, 14, 2)
      g.fillRect(x + 66, ry + 30, 10, 2)

      g.font = '500 22px ' + family
      g.fillStyle = ink8(ink, 0.84)
      g.fillText(name, x + 104, ry + 27)
      g.font = '400 17px ' + family
      g.fillStyle = ink8(muted, 0.9)
      g.fillText(meta, x + 104, ry + 47)
      g.globalAlpha = enter
    }

    if (footnote) {
      g.font = '400 19px ' + family
      g.fillStyle = ink8(muted, 0.9)
      g.fillText(footnote, x + 40, y + blockH - 44)
    }
    g.globalAlpha = 1
    g.textBaseline = 'alphabetic'
  }
}
function softShadow(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  ink: RGB
): void {
  // 不用 shadowBlur：每帧新建模糊面在 1080p 上是主要成本之一。三层外扩的低透明度圆角矩形足够读出「柔和投影」。
  for (let i = 3; i >= 1; i--) {
    const k = i * 6
    roundRect(g, x - k * 0.25, y + k * 0.5, w + k * 0.5, h + k * 0.2, r + k * 0.35)
    g.fillStyle = ink8(ink, 0.032)
    g.fill()
  }
}
