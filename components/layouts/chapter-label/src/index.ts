// layout.chapter-label：章节标记（色块 + 序号 + 短横线 + 大写标签）与一条逐帧生长的细轨。
// 左边界与片头大字对齐（x=168）；字距用手工逐字推进，避开 CSS 字距数值字面量。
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

const TRACK_SET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 -.'

function tracked(g: CanvasRenderingContext2D, text: string, x: number, y: number, gap: number): number {
  let cx = x
  for (const ch of text) {
    g.fillText(ch, cx, y)
    cx += g.measureText(ch).width + gap
  }
  return cx - gap
}

const BOX = { x: 120, y: 64, w: 940, h: 170 }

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
    ensure(el, '__ch')
  },

  drawAt(ctx: Record<string, any>) {
    const st = ensure(ctx.el as HTMLElement, '__ch')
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
    const family = String(theme['type.family.body'] || 'sans-serif')
    g.clearRect(0, 0, w, h)

    const idx = typeof s.index === 'number' ? Math.round(s.index) : 1
    const label = String(s.label ?? 'CHAPTER').toUpperCase()
    const total = typeof s.total === 'number' ? Math.max(0, Math.round(s.total)) : 0
    const enter = easeOut(f / 12)
    const y = 112

    g.globalAlpha = enter
    g.fillStyle = ink8(accent, 1)
    g.fillRect(168, y - 16, 15, 15)

    g.font = '600 31px ' + family
    g.fillStyle = ink8(accent, 1)
    const numText = (idx < 10 ? '0' : '') + idx
    g.fillText(numText, 204, y)

    const numW = g.measureText(numText).width
    g.fillStyle = ink8(muted, 0.8)
    g.fillRect(204 + numW + 22, y - 12, 26, 2)

    g.font = '500 26px ' + family
    g.fillStyle = ink8(muted, 0.95)
    let clean = ''
    for (const ch of label) if (TRACK_SET.indexOf(ch) >= 0) clean += ch
    const endX = tracked(g, clean, 204 + numW + 64, y, 3.4)

    const railW = 520
    const grown = railW * clamp01((f + 8) / 70)
    g.fillStyle = ink8(ink, 0.13)
    g.fillRect(168, y + 36, railW, 2)
    g.fillStyle = ink8(accent, 0.9)
    g.fillRect(168, y + 36, grown, 2)

    if (total > 0) {
      g.font = '500 20px ' + family
      g.fillStyle = ink8(muted, 0.72)
      g.fillText('/ ' + total, Math.max(endX + 36, 168 + railW + 28), y - 2)
    }
    g.globalAlpha = 1
  }
}
