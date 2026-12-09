// layout.minute-strip：一条时间轨（刻度 + 若干强调点 + 移动的「现在」游标 + 等宽时间读数）。
// 强调点位置与游标位置都只由帧号推出；刻度数来自槽位。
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

const MONO_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'

const BOX = { x: 160, y: 400, w: 1600, h: 320 }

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
    ;(el as unknown as Record<string, any>).__strip = { canvas, g: canvas.getContext('2d') }
  },

  drawAt(ctx: Record<string, any>) {
    const st = (ctx.el as unknown as Record<string, any>).__strip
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
    const family = String(theme['type.family.body'] || 'sans-serif')
    g.clearRect(0, 0, w, h)

    const label = String(s.label ?? 'QUIET, EVERYWHERE')
    const time = String(s.time ?? '6:12')
    const ticks = typeof s.ticks === 'number' ? Math.max(4, Math.round(s.ticks)) : 12
    const enter = easeOut(f / 20)
    g.globalAlpha = enter

    g.font = '500 18px ' + family
    g.fillStyle = ink8(muted, 0.85)
    g.textAlign = 'left'
    g.fillText(label, 240, h * 0.5 - 104)

    const railX = 240
    const railW = w - 480
    const railY = h * 0.5
    g.fillStyle = ink8(ink, 0.16)
    g.fillRect(railX, railY, railW, 1.5)

    for (let i = 0; i < ticks; i++) {
      const tx = railX + (railW / (ticks - 1)) * i
      const tall = i % 3 === 0
      g.fillStyle = ink8(ink, tall ? 0.34 : 0.16)
      g.fillRect(tx, railY - (tall ? 12 : 6), 1.4, tall ? 24 : 12)
    }

    // 三个强调点，位置固定，大小随时间呼吸
    const marks = [0.24, 0.53, 0.78]
    for (let i = 0; i < marks.length; i++) {
      const mx = railX + railW * (marks[i] ?? 0)
      const breathe = 0.55 + 0.45 * Math.abs(Math.sin(((f + i * 14) / 40) * Math.PI))
      g.fillStyle = ink8(accent, 0.25 + 0.6 * breathe)
      g.beginPath()
      g.arc(mx, railY, 7 + 2 * breathe, Math.PI * 2, false)
      g.fill()
      g.fillStyle = ink8(accent, 0.9)
      g.beginPath()
      g.arc(mx, railY, 3.2, Math.PI * 2, false)
      g.fill()
    }

    // 游标
    const cur = clamp01(f / 150)
    const cx = railX + railW * cur
    g.fillStyle = ink8(ink, 0.82)
    g.fillRect(cx - 0.8, railY - 30, 1.6, 60)
    g.font = '500 26px ' + MONO_STACK
    g.fillStyle = ink8(ink, 0.86)
    g.textAlign = 'center'
    g.fillText(time, cx, railY + 62)
    g.textAlign = 'left'
    g.globalAlpha = 1
  }
}
