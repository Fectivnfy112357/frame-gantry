// layout.doc-field：文档 / 上下文卡片的两种排布——row（一行胶囊）与 scatter（满屏散落、缓慢漂移）。
// 散落的落点由实例种子生成一次（挂载时定），与帧号无关；位移只由帧号推出，因此乱序 seek 同帧同画面。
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

function lcg(seed: number): () => number {
  let s = (seed || 1) >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const ICON_KINDS = ['doc', 'sheet', 'mail', 'cal', 'note', 'img']

const BOX = { x: 0, y: 0, w: 1920, h: 1080 }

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
  mount(el: HTMLElement, c: Record<string, any>) {
    const canvas = document.createElement('canvas')
    applyBox(canvas, BOX)
    el.appendChild(canvas)
    const seed = (c && typeof c.instanceSeed === 'number' ? c.instanceSeed : 7) >>> 0
    ;(el as unknown as Record<string, any>).__df = { canvas, g: canvas.getContext('2d'), seed }
  },

  drawAt(ctx: Record<string, any>) {
    const st = (ctx.el as unknown as Record<string, any>).__df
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
    const scatter = s.mode === 'scatter'
    const white = mixTo(paper, [255, 255, 255], 0.95)
    g.textBaseline = 'middle'

    if (!scatter) {
      g.font = '400 24px ' + family
      const widths = items.map((txt: string) => g.measureText(txt).width + 92)
      const gap = 22
      const total = widths.reduce((a: number, b: number) => a + b, 0) + gap * Math.max(0, items.length - 1)
      let x = (w - total) / 2
      // y 槽位：0..1 指定这一行落在画面的哪个高度（默认居中），避免与大字标题撞在一起
      const rowY = typeof s.y === 'number' ? Math.max(0, Math.min(1, s.y)) : 0.5
      const y = h * rowY - 32
      for (let i = 0; i < items.length; i++) {
        const appear = easeOut((f - i * 2) / 10)
        if (appear <= 0) break
        const bob = Math.sin(((f + i * 9) / 46) * Math.PI * 2) * 3
        g.globalAlpha = appear
        roundRect(g, x, y + bob + 6, widths[i], 64, 32)
        g.fillStyle = ink8(ink, 0.05)
        g.fill()
        roundRect(g, x, y + bob, widths[i], 64, 32)
        g.fillStyle = ink8(white, 0.97)
        g.fill()
        roundRect(g, x, y + bob, widths[i], 64, 32)
        g.strokeStyle = ink8(ink, 0.08)
        g.lineWidth = 1
        g.stroke()
        g.fillStyle = ink8(accent, 0.85)
        roundRect(g, x + 22, y + bob + 26, 12, 12, 3)
        g.fill()
        g.font = '400 24px ' + family
        g.fillStyle = ink8(ink, 0.82)
        g.fillText(items[i] ?? '', x + 46, y + bob + 34)
        x += widths[i] + gap
      }
      g.globalAlpha = 1
      return
    }

    // scatter：落点由实例种子一次生成，位移按帧号做缓慢视差漂移
    const rand = lcg(st.seed as number)
    const count = Math.min(items.length, 14)
    const cards: Array<{ x: number; y: number; wid: number; rot: number; depth: number; kind: number }> = []
    for (let i = 0; i < count; i++) {
      const wid = 300 + Math.round(rand() * 130)
      cards.push({
        x: 60 + rand() * (w - 120 - wid),
        y: 90 + rand() * (h - 260),
        wid,
        rot: (rand() - 0.5) * 5,
        depth: 0.35 + rand() * 0.75,
        kind: Math.floor(rand() * ICON_KINDS.length)
      })
    }
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i]
      if (!c) continue
      const appear = easeOut((f - i * 1.6) / 14)
      if (appear <= 0) continue
      const dx = Math.sin((f / 240 + i * 0.6) * Math.PI * 2) * 26 * c.depth
      const dy = Math.cos((f / 300 + i * 0.9) * Math.PI * 2) * 14 * c.depth
      const wid = c.wid
      const hei = 96
      g.globalAlpha = 0.55 + 0.45 * appear
      g.save()
      g.translate(c.x + dx + wid / 2, c.y + dy + hei / 2)
      g.rotate((c.rot * Math.PI) / 180)
      roundRect(g, -wid / 2 - 2, -hei / 2 + 7, wid + 4, hei + 2, 22)
      g.fillStyle = ink8(ink, 0.055)
      g.fill()
      roundRect(g, -wid / 2, -hei / 2, wid, hei, 20)
      g.fillStyle = ink8(white, 0.96)
      g.fill()
      g.restore()
      g.globalAlpha = 0.55 + 0.45 * appear
      g.save()
      g.translate(c.x + dx + wid / 2, c.y + dy + hei / 2)
      g.rotate((c.rot * Math.PI) / 180)
      roundRect(g, -wid / 2, -hei / 2, wid, hei, 20)
      g.strokeStyle = ink8(ink, 0.07)
      g.lineWidth = 1
      g.stroke()
      // 图标：按 kind 画不同的小色块组合（自绘，不取任何外部像素）
      const iconX = -wid / 2 + 26
      const iconY = -8
      g.fillStyle = ink8(accent, 0.85)
      if (c.kind === 0) {
        roundRect(g, iconX, iconY - 14, 22, 28, 3)
        g.fill()
        g.fillStyle = ink8(accent, 0.35)
        g.fillRect(iconX + 6, iconY - 6, 10, 2)
        g.fillRect(iconX + 6, iconY - 1, 10, 2)
      } else if (c.kind === 1) {
        roundRect(g, iconX, iconY - 14, 22, 28, 3)
        g.fill()
        g.fillStyle = ink8(paper, 0.85)
        for (let r = 0; r < 3; r++) {
          g.fillRect(iconX + 4, iconY - 9 + r * 8, 14, 1)
          g.fillRect(iconX + 10, iconY - 9 + r * 8, 1, 8)
        }
      } else if (c.kind === 2) {
        roundRect(g, iconX, iconY - 9, 24, 18, 3)
        g.fill()
        g.fillStyle = ink8(paper, 0.9)
        g.fillRect(iconX + 3, iconY - 6, 18, 1)
      } else if (c.kind === 3) {
        roundRect(g, iconX, iconY - 14, 22, 28, 4)
        g.fill()
        g.fillStyle = ink8(paper, 0.9)
        g.beginPath()
        g.arc(iconX + 11, iconY - 4, 3, Math.PI * 2, false)
        g.fill()
        g.fillRect(iconX + 4, iconY + 2, 14, 7)
      } else if (c.kind === 4) {
        roundRect(g, iconX, iconY - 13, 22, 26, 3)
        g.fill()
        g.fillStyle = ink8(accent, 0.4)
        g.fillRect(iconX + 4, iconY + 4, 14, 2)
        g.fillRect(iconX + 4, iconY + 8, 9, 2)
      } else {
        roundRect(g, iconX, iconY - 12, 24, 24, 5)
        g.fill()
        g.fillStyle = ink8(paper, 0.9)
        g.beginPath()
        g.arc(iconX + 8, iconY - 4, 3, Math.PI * 2, false)
        g.fill()
        g.beginPath()
        g.moveTo(iconX + 4, iconY + 10)
        g.lineTo(iconX + 11, iconY + 1)
        g.lineTo(iconX + 20, iconY + 10)
        g.fill()
      }
      g.font = '400 22px ' + family
      g.fillStyle = ink8(ink, 0.78)
      g.textBaseline = 'middle'
      g.fillText(items[i] ?? '', iconX + 38, -3)
      g.font = '400 16px ' + family
      g.fillStyle = ink8(muted, 0.85)
      g.fillText('2 min ago', iconX + 38, 22)
      g.restore()
      g.globalAlpha = 1
    }
    g.textBaseline = 'alphabetic'
  }
}
