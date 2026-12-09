// layout.artifact-stack：成果散开（六类产物卡片，扇形展开，各带自绘缩略图）。
// 缩略图全部是程序化几何（没有外部素材、没有参考片像素）；展开进度只由帧号推出。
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

function frameCard(
  g: CanvasRenderingContext2D,
  kind: number,
  cw: number,
  ch: number,
  ink: RGB,
  accent: RGB,
  muted: RGB,
  paper: RGB,
  f: number
): void {
  g.fillStyle = ink8(mixTo(paper, [255, 255, 255], 0.9), 1)
  g.fillRect(0, 0, cw, ch)
  if (kind === 0) {
    // deck：主标题 + 三条要点 + 右下角页码块
    g.fillStyle = ink8(accent, 0.9)
    g.fillRect(18, 18, 30, 4)
    g.fillStyle = ink8(ink, 0.75)
    g.fillRect(18, 34, cw * 0.55, 10)
    for (let i = 0; i < 3; i++) {
      g.fillStyle = ink8(ink, 0.16)
      g.fillRect(18, 60 + i * 14, cw - 36 - i * 22, 6)
    }
  } else if (kind === 1) {
    // page：正文块 + 侧栏
    g.fillStyle = ink8(ink, 0.62)
    g.fillRect(18, 18, cw * 0.5, 8)
    for (let i = 0; i < 6; i++) {
      g.fillStyle = ink8(ink, 0.12)
      g.fillRect(18, 38 + i * 11, cw - 36, 5)
    }
  } else if (kind === 2) {
    // sheet：网格 + 一条强调行
    const cols = 5
    const rows = 4
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        g.fillStyle = ink8(r === 1 ? accent : ink, r === 1 ? 0.32 : 0.1)
        g.fillRect(16 + c * ((cw - 32) / cols), 20 + r * ((ch - 40) / rows), (cw - 32) / cols - 4, (ch - 40) / rows - 4)
      }
    }
  } else if (kind === 3) {
    // app：竖屏内含列表
    g.fillStyle = ink8(ink, 0.1)
    roundRect(g, cw * 0.22, 10, cw * 0.56, ch - 20, 10)
    g.fill()
    g.fillStyle = ink8(accent, 0.55)
    g.fillRect(cw * 0.3, 24, cw * 0.4, 6)
    for (let i = 0; i < 4; i++) {
      g.fillStyle = ink8(ink, 0.18)
      g.fillRect(cw * 0.3, 44 + i * 16, cw * 0.4, 8)
    }
  } else if (kind === 4) {
    // game：等距地砖 + 一个角色点
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 6; c++) {
        g.fillStyle = ink8(ink, (r + c) % 2 === 0 ? 0.16 : 0.08)
        g.fillRect(14 + c * ((cw - 28) / 6), 20 + r * ((ch - 40) / 4), (cw - 28) / 6 - 3, (ch - 40) / 4 - 3)
      }
    }
    const px = 14 + ((f % 40) / 40) * (cw - 40)
    g.fillStyle = ink8(accent, 0.95)
    g.beginPath()
    g.arc(px, ch * 0.5, 7, Math.PI * 2, false)
    g.fill()
  } else {
    // picture：抽象山形 + 太阳
    g.fillStyle = ink8(accent, 0.4)
    g.beginPath()
    g.arc(cw * 0.74, ch * 0.3, 12, Math.PI * 2, false)
    g.fill()
    g.fillStyle = ink8(muted, 0.4)
    g.beginPath()
    g.moveTo(10, ch - 14)
    g.lineTo(cw * 0.36, ch * 0.34)
    g.lineTo(cw * 0.6, ch - 14)
    g.fill()
    g.fillStyle = ink8(ink, 0.24)
    g.beginPath()
    g.moveTo(cw * 0.42, ch - 14)
    g.lineTo(cw * 0.66, ch * 0.5)
    g.lineTo(cw * 0.94, ch - 14)
    g.fill()
  }
}

const BOX = { x: 120, y: 200, w: 1680, h: 800 }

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
    ;(el as unknown as Record<string, any>).__stack = { canvas, g: canvas.getContext('2d') }
  },

  drawAt(ctx: Record<string, any>) {
    const st = (ctx.el as unknown as Record<string, any>).__stack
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

    const items = Array.isArray(s.items) ? (s.items as unknown[]).map(String) : []
    const count = Math.min(items.length, 6)
    const cw = 300
    const ch = 208
    const cx = w / 2
    const cy = h * 0.52
    for (let i = 0; i < count; i++) {
      const appear = easeOut((f - i * 3) / 16)
      if (appear <= 0) continue
      const spread = (i - (count - 1) / 2) * 236
      const rot = ((i - (count - 1) / 2) * 3.4 + Math.sin(((f + i * 10) / 90) * Math.PI * 2) * 0.8) * (Math.PI / 180)
      const bob = Math.sin(((f + i * 22) / 70) * Math.PI * 2) * 8
      const ox = cx + spread * (0.55 + 0.45 * appear)
      const oy = cy + Math.abs(i - (count - 1) / 2) * 16 + bob
      g.globalAlpha = 0.35 + 0.65 * appear
      g.save()
      g.translate(ox, oy)
      g.rotate(rot)
      roundRect(g, -cw / 2 - 3, -ch / 2 + 11, cw + 6, ch + 4, 16)
      g.fillStyle = ink8(ink, 0.07)
      g.fill()
      roundRect(g, -cw / 2, -ch / 2, cw, ch, 14)
      g.fillStyle = ink8(mixTo(paper, [255, 255, 255], 0.95), 1)
      g.fill()
      g.restore()

      g.save()
      g.translate(ox, oy)
      g.rotate(rot)
      roundRect(g, -cw / 2, -ch / 2, cw, ch, 14)
      g.save()
      g.clip()
      g.translate(-cw / 2, -ch / 2)
      frameCard(g, i % 6, cw, ch, ink, accent, muted, paper, f)
      g.restore()
      roundRect(g, -cw / 2, -ch / 2, cw, ch, 14)
      g.strokeStyle = ink8(ink, 0.09)
      g.lineWidth = 1
      g.stroke()
      g.restore()

      const raw = items[i] ?? ''
      const cut = raw.indexOf('|')
      const label = cut >= 0 ? raw.slice(0, cut) : raw
      g.globalAlpha = 0.4 + 0.6 * appear
      g.font = '500 19px ' + family
      g.fillStyle = ink8(ink, 0.72)
      g.textAlign = 'center'
      g.fillText(label, ox, oy + ch / 2 + 30)
      g.textAlign = 'left'
      g.globalAlpha = 1
    }
  }
}
