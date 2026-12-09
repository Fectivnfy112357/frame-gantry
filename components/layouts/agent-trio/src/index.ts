// layout.agent-trio：三张并行的代理卡（头像 + 名称 + 状态 + 逐条产出的结果行），底部一条合并进度。
// 第 i 张卡第 j 条结果行在 frameIndex >= 8+i*4+j*6 时出现；合并条的推进只由帧号推出。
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

const BOX = { x: 400, y: 240, w: 1120, h: 620 }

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
    ;(el as unknown as Record<string, any>).__trio = { canvas, g: canvas.getContext('2d') }
  },

  drawAt(ctx: Record<string, any>) {
    const st = (ctx.el as unknown as Record<string, any>).__trio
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

    const agents = Array.isArray(s.agents) ? (s.agents as unknown[]).map(String) : []
    const notes = Array.isArray(s.notes) ? (s.notes as unknown[]).map(String) : []
    const white = mixTo(paper, [255, 255, 255], 0.95)
    const count = Math.min(agents.length, 3)
    const cardW = 318
    const cardH = 396
    const gap = 34
    const totalW = count * cardW + (count - 1) * gap
    const x0 = (w - totalW) / 2
    const y0 = 292

    for (let i = 0; i < count; i++) {
      const enter = easeOut((f - i * 4) / 14)
      if (enter <= 0) continue
      const lift = (1 - enter) * 30
      const x = x0 + i * (cardW + gap)
      const y = y0 + lift
      g.globalAlpha = enter
      softShadow(g, x, y, cardW, cardH, 22, ink)
      roundRect(g, x, y, cardW, cardH, 22)
      g.fillStyle = ink8(white, 0.97)
      g.fill()
      roundRect(g, x, y, cardW, cardH, 22)
      g.strokeStyle = ink8(ink, 0.07)
      g.lineWidth = 1
      g.stroke()

      // 头像
      roundRect(g, x + 24, y + 24, 44, 44, 13)
      g.fillStyle = ink8(i === 0 ? accent : mixTo(accent, ink, 0.18 + i * 0.16), 0.9)
      g.fill()
      g.fillStyle = ink8(paper, 0.95)
      g.font = '600 20px ' + family
      g.textBaseline = 'middle'
      g.fillText((agents[i] ?? 'a').slice(0, 1).toUpperCase(), x + 38, y + 47)

      g.font = '600 23px ' + family
      g.fillStyle = ink8(ink, 0.9)
      g.fillText(agents[i] ?? '', x + 82, y + 40)
      g.font = '400 17px ' + family
      g.fillStyle = ink8(muted, 0.9)
      g.fillText(i === 0 ? 'research' : i === 1 ? 'copy' : 'visual', x + 82, y + 62)

      // 状态灯
      const pulse = 0.4 + 0.6 * Math.abs(Math.sin(((f + i * 12) / 44) * Math.PI))
      g.fillStyle = ink8(accent, pulse)
      g.beginPath()
      g.arc(x + cardW - 30, y + 40, 5, Math.PI * 2, false)
      g.fill()

      // 结果行
      const rows = 4
      for (let r = 0; r < rows; r++) {
        const appear = easeOut((f - 8 - i * 4 - r * 6) / 9)
        const ry = y + 104 + r * 58
        g.globalAlpha = enter * (0.18 + 0.82 * appear)
        g.fillStyle = ink8(ink, 0.05)
        roundRect(g, x + 22, ry, cardW - 44, 46, 10)
        g.fill()
        g.fillStyle = ink8(ink, 0.5 + 0.36 * appear)
        g.font = '400 18px ' + family
        g.textBaseline = 'middle'
        const cell = String(notes[i] ?? '').split('|')
        g.fillText(cell[r] ?? String(notes[r] ?? ''), x + 38, ry + 24)
        g.fillStyle = ink8(accent, 0.18 + 0.3 * appear)
        roundRect(g, x + 22, ry + 40, (cardW - 44) * (0.3 + 0.7 * appear), 4, 2)
        g.fill()
        g.globalAlpha = enter
      }

      // 卡内页脚
      g.fillStyle = ink8(ink, 0.05)
      roundRect(g, x + 22, y + cardH - 58, cardW - 44, 38, 12)
      g.fill()
      g.fillStyle = ink8(ink, 0.62)
      g.font = '400 16px ' + family
      g.textBaseline = 'middle'
      g.fillText(
        i === 0 ? 'Source packet - 4 items' : i === 1 ? 'Draft - 3 variants' : 'Key visual - 2 crops',
        x + 40,
        y + cardH - 38
      )
      g.textBaseline = 'alphabetic'
      g.textBaseline = 'alphabetic'
      g.globalAlpha = 1
    }

    // 合并进度
    const mergeY = y0 + cardH + 62
    const barW = totalW
    const fillT = clamp01((f - 44) / 70)
    g.fillStyle = ink8(ink, 0.1)
    roundRect(g, x0, mergeY, barW, 6, 3)
    g.fill()
    g.fillStyle = ink8(accent, 0.92)
    roundRect(g, x0, mergeY, Math.max(6, barW * fillT), 6, 3)
    g.fill()
    g.font = '400 19px ' + family
    g.fillStyle = ink8(muted, 0.9)
    g.textBaseline = 'middle'
    g.fillText(String(s.merge ?? 'merging the results'), x0, mergeY + 34)
    g.textAlign = 'right'
    g.fillStyle = ink8(ink, 0.66)
    g.fillText(Math.round(fillT * 100) + '%', x0 + barW, mergeY + 34)
    g.textAlign = 'left'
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
