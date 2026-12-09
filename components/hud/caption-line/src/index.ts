// hud.caption-line：左下角字幕条（浅色胶囊 + 强调点 + 一行说明）。
// 胶囊宽度由文本实测宽度决定；进场是 8 帧的升起淡入，只依赖帧号。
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
function ensure(el: HTMLElement, key: string) {
  const box = el as unknown as Record<string, any>
  const st = box[key]
  if (st) return st as Record<string, any>
  const canvas = document.createElement('canvas')
  applyBox(canvas, BOX)
  el.appendChild(canvas)
  const fresh: Record<string, any> = { canvas, g: canvas.getContext('2d') }
  box[key] = fresh
  return fresh
}

const BOX = { x: 120, y: 890, w: 1000, h: 170 }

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
    ensure(el, '__cap')
  },

  drawAt(ctx: Record<string, any>) {
    const st = ensure(ctx.el as HTMLElement, '__cap')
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
    const paper = rgbOf(theme['color.surface'])
    const family = String(theme['type.family.body'] || 'sans-serif')
    g.clearRect(0, 0, w, h)

    const text = String(s.text ?? '')
    const dark = s.tone === 'dark'
    const appear = easeOut(f / 8)
    const rise = (1 - appear) * 18
    g.globalAlpha = appear

    g.font = '400 25px ' + family
    const tw = g.measureText(text).width
    const padX = 26
    const dot = 9
    const boxW = padX * 2 + dot + 16 + tw
    const boxH = 58
    const x = 168
    const y = h - 156 + rise

    roundRect(g, x, y, boxW, boxH, boxH / 2)
    g.fillStyle = dark ? ink8(mixTo(ink, [0, 0, 0], 0.4), 0.86) : ink8(mixTo(paper, [255, 255, 255], 0.92), 0.94)
    g.fill()
    roundRect(g, x, y, boxW, boxH, boxH / 2)
    g.strokeStyle = ink8(ink, dark ? 0.2 : 0.09)
    g.lineWidth = 1
    g.stroke()

    g.fillStyle = ink8(accent, 1)
    g.beginPath()
    g.arc(x + padX + dot / 2, y + boxH / 2, dot / 2, Math.PI * 2, false)
    g.fill()

    g.fillStyle = ink8(dark ? paper : ink, 0.93)
    g.textBaseline = 'middle'
    g.fillText(text, x + padX + dot + 16, y + boxH / 2 + 1)
    g.globalAlpha = 1
  }
}
