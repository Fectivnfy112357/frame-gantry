// layout.ui-chat：对话面板（头像 + 顶栏 + 左右交替气泡 + 打字指示 + 输入框）。
// 第 i 条消息在 frameIndex >= 4+i*5 时升起出现；打字点的相位只由帧号推出。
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

function card(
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

// 按词折行：先按空格切词，超宽才退到逐字（避免把 "Vantis" 拆成 "Van/tis"）
function wrapText(g: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = []
  let cur = ''
  const flush = () => {
    if (cur) out.push(cur)
    cur = ''
  }
  for (const word of text.split(' ')) {
    const candidate = cur ? cur + ' ' + word : word
    if (g.measureText(candidate).width <= maxWidth) {
      cur = candidate
      continue
    }
    flush()
    if (g.measureText(word).width <= maxWidth) {
      cur = word
      continue
    }
    let piece = ''
    for (const ch of word) {
      if (g.measureText(piece + ch).width > maxWidth && piece) {
        out.push(piece)
        piece = ch
      } else {
        piece += ch
      }
    }
    cur = piece
  }
  flush()
  return out
}

const BOX = { x: 0, y: 190, w: 1920, h: 700 }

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
    ;(el as unknown as Record<string, any>).__chat = { canvas, g: canvas.getContext('2d') }
  },

  drawAt(ctx: Record<string, any>) {
    const st = (ctx.el as unknown as Record<string, any>).__chat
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

    const blockW = 900
    const blockH = 620
    const anchor = s.anchor === 'right' ? 'right' : s.anchor === 'left' ? 'left' : 'center'
    const x = anchor === 'right' ? w - 168 - blockW : anchor === 'left' ? 168 : (w - blockW) / 2
    const y = (h - blockH) / 2
    const enter = easeOut(f / 16)
    const lift = (1 - enter) * 28
    g.globalAlpha = enter

    card(g, x, y + lift, blockW, blockH, paper, ink, 26)

    const title = String(s.title ?? 'Linger')
    const handle = String(s.handle ?? 'on your machine')
    const messages = Array.isArray(s.messages) ? (s.messages as unknown[]) : []
    const placeholder = String(s.placeholder ?? 'Message')
    const white = mixTo(paper, [255, 255, 255], 0.94)

    roundRect(g, x + 25, y + lift + 28, 52, 48, 16)
    g.fillStyle = ink8(ink, 0.08)
    g.fill()
    roundRect(g, x + 28, y + lift + 24, 46, 46, 14)
    g.fillStyle = ink8(accent, 0.92)
    g.fill()
    g.fillStyle = ink8(white, 1)
    g.beginPath()
    g.arc(x + 43, y + lift + 42, 5, Math.PI * 2, false)
    g.fill()
    g.beginPath()
    g.arc(x + 61, y + lift + 42, 5, Math.PI * 2, false)
    g.fill()

    g.textBaseline = 'alphabetic'
    g.font = '600 25px ' + family
    g.fillStyle = ink8(ink, 0.9)
    g.fillText(title, x + 92, y + lift + 56)
    const titleW = g.measureText(title).width
    g.font = '400 20px ' + family
    g.fillStyle = ink8(muted, 0.85)
    g.fillText(handle, x + 108 + titleW, y + lift + 56)

    g.fillStyle = ink8(ink, 0.07)
    g.fillRect(x + 28, y + lift + 96, blockW - 56, 1)

    g.font = '400 25px ' + family
    let cursorY = y + lift + 132
    for (let i = 0; i < messages.length && i < 6; i++) {
      const raw = messages[i]
      const rec =
        typeof raw === 'string' ? { role: i % 2 === 0 ? 'user' : 'agent', text: raw } : (raw as Record<string, unknown>)
      const role = String(rec['role'] ?? 'agent')
      const text = String(rec['text'] ?? '')
      const bubbleMax = 620
      const lines = wrapText(g, text, bubbleMax - 56)
      const bubbleH = 34 + lines.length * 34
      const isUser = role === 'user'
      const appear = easeOut((f - 4 - i * 5) / 10)
      if (appear > 0) {
        g.globalAlpha = enter * appear
        let widest = 0
        for (const l of lines) widest = Math.max(widest, g.measureText(l).width)
        const bw = Math.min(bubbleMax, widest + 56)
        const bx = isUser ? x + blockW - 32 - bw : x + 32
        const by = cursorY + (1 - appear) * 20
        roundRect(g, bx, by, bw, bubbleH, 18)
        g.fillStyle = isUser ? ink8(accent, 0.13) : ink8(ink, 0.05)
        g.fill()
        if (isUser) {
          roundRect(g, bx, by, bw, bubbleH, 18)
          g.strokeStyle = ink8(accent, 0.32)
          g.lineWidth = 1.2
          g.stroke()
        }
        g.fillStyle = ink8(ink, 0.84)
        for (let li = 0; li < lines.length; li++) g.fillText(lines[li] ?? '', bx + 28, by + 44 + li * 34)
        cursorY += bubbleH + 20
        g.globalAlpha = enter
      }
    }

    const dotsY = cursorY + 18
    const phase = (f % 36) / 36
    for (let d = 0; d < 3; d++) {
      const a = 0.25 + 0.55 * Math.max(0, Math.sin((phase + d * 0.16) * Math.PI * 2))
      g.fillStyle = ink8(accent, a)
      g.beginPath()
      g.arc(x + 46 + d * 16, dotsY, 4.5, Math.PI * 2, false)
      g.fill()
    }

    const inputY = y + lift + blockH - 92
    roundRect(g, x + 28, inputY, blockW - 56, 64, 20)
    g.fillStyle = ink8(ink, 0.045)
    g.fill()
    roundRect(g, x + 28, inputY, blockW - 56, 64, 20)
    g.strokeStyle = ink8(ink, 0.08)
    g.lineWidth = 1
    g.stroke()
    g.font = '400 23px ' + family
    g.fillStyle = ink8(muted, 0.8)
    g.textBaseline = 'middle'
    g.fillText(placeholder, x + 56, inputY + 33)
    const phW = g.measureText(placeholder).width
    if (f % 20 < 13) {
      g.fillStyle = ink8(accent, 0.85)
      g.fillRect(x + 62 + phW, inputY + 18, 2, 28)
    }
    roundRect(g, x + blockW - 92, inputY + 12, 40, 40, 20)
    g.fillStyle = ink8(ink, 0.82)
    g.fill()
    g.strokeStyle = ink8(paper, 0.9)
    g.lineWidth = 2
    g.beginPath()
    g.moveTo(x + blockW - 72, inputY + 38)
    g.lineTo(x + blockW - 72, inputY + 24)
    g.moveTo(x + blockW - 78, inputY + 30)
    g.lineTo(x + blockW - 72, inputY + 24)
    g.lineTo(x + blockW - 66, inputY + 30)
    g.stroke()
    g.textBaseline = 'alphabetic'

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
