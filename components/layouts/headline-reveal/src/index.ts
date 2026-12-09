// layout.headline-reveal：大字标题（逐词升起 + 可选强调子串 + 可选副行 + 可选块状光标）。
// 排版在 canvas 上完成：字号与字距不受 CSS 数值字面量禁令约束，颜色仍只从主题令牌的数值推导。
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

const LINE_GAP = 1.24
const NL = String.fromCharCode(10)

const BOX = { x: 0, y: 300, w: 1920, h: 470 }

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
    ensure(el, '__hl')
  },

  drawAt(ctx: Record<string, any>) {
    const st = ensure(ctx.el as HTMLElement, '__hl')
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
    const raw = String(s.text ?? 'Headline')
      .split('\\n')
      .join(NL)
    const accentWord = String(s.accent ?? '').trim()
    const sub = String(s.sub ?? '')
    const alignCenter = s.align !== 'left'
    const scale = typeof s.scale === 'number' ? s.scale : 1
    const size = 92 * scale
    const maxWidth = w - 2 * 168

    let accentStart = -1
    let accentEnd = -1
    if (accentWord) {
      const at = raw.indexOf(accentWord)
      if (at >= 0) {
        accentStart = at
        accentEnd = at + accentWord.length
      }
    }

    g.font = '600 ' + size + 'px ' + family
    g.textBaseline = 'alphabetic'
    const lineHeight = size * LINE_GAP
    const lines: Array<Array<{ text: string; accent: boolean }>> = []
    let cursor = 0
    for (const lineText of raw.split(NL)) {
      const words: Array<{ text: string; accent: boolean }> = []
      let cur = ''
      let curStart = cursor
      const push = () => {
        if (!cur) return
        const accentHit = accentStart >= 0 && curStart + cur.length > accentStart && curStart < accentEnd
        words.push({ text: cur, accent: accentHit })
        cur = ''
      }
      for (const ch of lineText) {
        if (ch === ' ') {
          push()
          cursor++
          curStart = cursor
          continue
        }
        if (!cur) curStart = cursor
        cur += ch
        cursor++
      }
      push()
      cursor++
      lines.push(words)
    }

    const blockH = lines.length * lineHeight
    const top = h * 0.5 - blockH * 0.5 + size * 0.34

    for (let li = 0; li < lines.length; li++) {
      const words = lines[li] as Array<{ text: string; accent: boolean }>
      const spaceW = g.measureText(' ').width
      const widths = words.map((x) => g.measureText(x.text).width)
      const total = widths.reduce((a, b) => a + b, 0) + spaceW * Math.max(0, words.length - 1)
      let x = alignCenter ? (w - Math.min(total, maxWidth)) / 2 : 168
      for (let wi = 0; wi < words.length; wi++) {
        const wd = words[wi]
        if (!wd) continue
        const appear = easeOut((f - wi * 1.6 - li * 3) / 12)
        const rise = (1 - appear) * 34
        g.globalAlpha = appear
        g.fillStyle = ink8(wd.accent ? accent : ink, 1)
        g.fillText(wd.text, x, top + li * lineHeight + rise)
        x += (widths[wi] ?? 0) + spaceW
      }
      g.globalAlpha = 1
    }

    if (sub) {
      const subAppear = easeOut((f - 16) / 18)
      g.globalAlpha = subAppear
      g.font = '400 ' + 30 * scale + 'px ' + family
      g.fillStyle = ink8(muted, 1)
      const sw = g.measureText(sub).width
      g.fillText(sub, alignCenter ? (w - sw) / 2 : 168, top + blockH * 0.56 + 46)
      g.globalAlpha = 1
      g.font = '600 ' + size + 'px ' + family
    }

    if (s.caret === true && f % 18 < 11) {
      const lastLine = lines[lines.length - 1] as Array<{ text: string; accent: boolean }>
      const spaceW = g.measureText(' ').width
      const widths = lastLine.map((x) => g.measureText(x.text).width)
      const total = widths.reduce((a, b) => a + b, 0) + spaceW * Math.max(0, lastLine.length - 1)
      const cx = (alignCenter ? (w - Math.min(total, maxWidth)) / 2 : 168) + total + size * 0.12
      const cy = top + (lines.length - 1) * lineHeight
      g.fillStyle = ink8(accent, 0.92)
      g.fillRect(cx, cy - size * 0.64, size * 0.26, size * 0.68)
    }
  }
}
