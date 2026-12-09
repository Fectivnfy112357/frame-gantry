// layout.ui-panel：大尺寸界面窗（三枚窗控点 + 标题 + 状态胶囊 + 左侧列表 + 右侧内容行）。
// 几何是 1920x1080 设计画布上的常量；外观只取主题令牌；进场与扫描线只由帧号推出。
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

function shadowCard(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  paper: RGB,
  ink: RGB,
  radius: number
): void {
  const white = mixTo(paper, [255, 255, 255], 0.94)
  softShadow(g, x, y, w, h, radius, ink)
  roundRect(g, x, y, w, h, radius)
  g.fillStyle = ink8(white, 1)
  g.fill()
  roundRect(g, x, y, w, h, radius)
  g.strokeStyle = ink8(ink, 0.075)
  g.lineWidth = 1
  g.stroke()
}

const BOX = { x: 0, y: 150, w: 1920, h: 800 }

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
    ;(el as unknown as Record<string, any>).__ui = { canvas, g: canvas.getContext('2d') }
  },

  drawAt(ctx: Record<string, any>) {
    const st = (ctx.el as unknown as Record<string, any>).__ui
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

    const blockW = 1180
    const blockH = 646
    const anchor = s.anchor === 'left' ? 'left' : s.anchor === 'right' ? 'right' : 'center'
    const x = anchor === 'left' ? 168 : anchor === 'right' ? w - 168 - blockW : (w - blockW) / 2
    const y = (h - blockH) / 2
    const enter = easeOut(f / 16)
    g.globalAlpha = enter
    const lift = (1 - enter) * 26

    shadowCard(g, x, y + lift, blockW, blockH, paper, ink, 24)

    const title = String(s.title ?? 'Window')
    const status = String(s.status ?? 'live')
    const rail = Array.isArray(s.rail) ? (s.rail as unknown[]).map(String) : []
    const rows = Array.isArray(s.rows) ? (s.rows as unknown[]).map(String) : []
    const accentRow = typeof s.accentRow === 'number' ? Math.round(s.accentRow) : 0

    g.fillStyle = ink8(ink, 0.055)
    roundRect(g, x, y + lift, blockW, 62, 24)
    g.fill()
    g.fillRect(x, y + lift + 40, blockW, 22)
    for (let i = 0; i < 3; i++) {
      g.fillStyle = ink8(i === 0 ? accent : ink, i === 0 ? 0.9 : 0.16)
      g.beginPath()
      g.arc(x + 28 + i * 20, y + lift + 31, 6, Math.PI * 2, false)
      g.fill()
    }
    g.font = '500 24px ' + family
    g.fillStyle = ink8(ink, 0.78)
    g.textBaseline = 'middle'
    g.fillText(title, x + 108, y + lift + 32)

    g.font = '400 20px ' + family
    const sw = g.measureText(status).width
    const pillW = sw + 44
    const pillX = x + blockW - 34 - pillW
    roundRect(g, pillX, y + lift + 18, pillW, 28, 14)
    g.fillStyle = ink8(accent, 0.14)
    g.fill()
    g.fillStyle = ink8(accent, 1)
    g.beginPath()
    g.arc(pillX + 20, y + lift + 32, 4.5, Math.PI * 2, false)
    g.fill()
    g.fillStyle = ink8(ink, 0.7)
    g.fillText(status, pillX + 32, y + lift + 33)

    const railW = 336
    g.fillStyle = ink8(ink, 0.035)
    g.fillRect(x + 1, y + lift + 62, railW, blockH - 63)
    g.font = '600 18px ' + family
    g.fillStyle = ink8(muted, 0.8)
    g.textBaseline = 'alphabetic'
    g.fillText('CONVERSATIONS', x + 30, y + lift + 104)
    for (let i = 0; i < rail.length && i < 8; i++) {
      const ry = y + lift + 124 + i * 58
      const on = i === accentRow
      if (on) {
        roundRect(g, x + 16, ry, railW - 32, 46, 12)
        g.fillStyle = ink8(accent, 0.11)
        g.fill()
        g.fillStyle = ink8(accent, 1)
        g.fillRect(x + 16, ry + 10, 3, 26)
      }
      g.fillStyle = ink8(ink, on ? 0.86 : 0.55)
      g.font = (on ? '500 22px ' : '400 22px ') + family
      g.fillText(rail[i] ?? '', x + 36, ry + 30)
      if (on) {
        g.fillStyle = ink8(accent, 0.9)
        g.beginPath()
        g.arc(x + railW - 40, ry + 23, 4, Math.PI * 2, false)
        g.fill()
      }
    }

    const cx = x + railW + 54
    const cw = blockW - railW - 108
    for (let i = 0; i < rows.length && i < 9; i++) {
      const appear = easeOut((f - 6 - i * 3) / 10)
      if (appear <= 0) continue
      const ry = y + lift + 118 + i * 52
      g.globalAlpha = enter * appear
      g.fillStyle = ink8(ink, 0.055)
      roundRect(g, cx, ry, cw, 38, 10)
      g.fill()
      g.font = '400 22px ' + family
      g.fillStyle = ink8(i === accentRow ? accent : ink, i === accentRow ? 0.9 : 0.74)
      g.textBaseline = 'middle'
      g.fillText(String(rows[i]), cx + 18, ry + 20)
      g.textBaseline = 'alphabetic'
      g.globalAlpha = enter
    }

    const scanPeriod = 110
    const scanT = Math.abs(((f % scanPeriod) / scanPeriod) * 2 - 1)
    const scanY = y + lift + 100 + scanT * (blockH - 180)
    const grad = g.createLinearGradient(0, scanY - 26, 0, scanY + 26)
    grad.addColorStop(0, ink8(accent, 0))
    grad.addColorStop(0.5, ink8(accent, 0.1))
    grad.addColorStop(1, ink8(accent, 0))
    g.fillStyle = grad
    g.fillRect(cx, scanY - 26, cw, 52)

    g.globalAlpha = 1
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
