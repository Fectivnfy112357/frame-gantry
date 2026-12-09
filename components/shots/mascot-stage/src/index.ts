// shot.mascot-stage：吉祥物 + 应用图标条（2.5D 玩具感）。第 i 格图标在吉祥物经过时抬起并倾斜。
// 全部造型由程序画出：圆角体积 + 高光 + 表情，没有贴图也没有任何外部素材像素。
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

const BOX = { x: 0, y: 340, w: 1920, h: 700 }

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

const TILES = 6

export default {
  mount(el: HTMLElement) {
    const canvas = document.createElement('canvas')
    applyBox(canvas, BOX)
    el.appendChild(canvas)
    ;(el as unknown as Record<string, any>).__ms = { canvas, g: canvas.getContext('2d') }
  },

  drawAt(ctx: Record<string, any>) {
    const st = (ctx.el as unknown as Record<string, any>).__ms
    if (!st) return
    const canvas = st.canvas as HTMLCanvasElement
    const g = st.g as CanvasRenderingContext2D | null
    if (!g) return
    const s = ctx.slots || {}
    const theme = ctx.theme
    const span = typeof s.span === 'number' ? s.span : 571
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

    const t = Math.max(0, Math.min(1, f / span))
    applyBox(canvas, BOX)
    g.setTransform(1, 0, 0, 1, -BOX.x, -BOX.y)
    g.clearRect(BOX.x, BOX.y, BOX.w, BOX.h)

    const paper = rgbOf(theme['color.surface'])
    const accent = rgbOf(theme['color.accent'])
    const ink = rgbOf(theme['color.text'])
    const muted = rgbOf(theme['color.muted'])
    const accentDeep = mixTo(accent, ink, 0.35)
    const accentLight = mixTo(accent, [255, 255, 255], 0.62)
    const white = mixTo(paper, [255, 255, 255], 0.96)

    const trayY = BOX.y + 430
    const tile = 124
    const gap = 34
    const totalW = TILES * tile + (TILES - 1) * gap
    const x0 = (BOX.w - totalW) / 2

    // 图标条：托板 + 六枚图标
    roundRect(g, x0 - 34, trayY - 16, totalW + 68, tile + 34, 34)
    g.fillStyle = ink8(white, 0.72)
    g.fill()

    // 吉祥物路径：先在托盘上从左跳到右，随后升到窗口前
    const hopCount = 4
    const hopPhase = Math.min(1, t / 0.42)
    const hopIndex = Math.min(hopCount - 1, Math.floor(hopPhase * hopCount))
    const hopLocal = hopPhase * hopCount - hopIndex
    const hopX = x0 + tile / 2 + hopIndex * (tile + gap) + hopLocal * (tile + gap)
    const baseY = trayY + tile / 2
    const airborne = Math.sin(hopLocal * Math.PI)
    const lift = airborne * 120
    const rise = t > 0.42 ? Math.min(1, (t - 0.42) / 0.28) : 0
    // 起飞后移到窗口左侧，别被后面的界面挡住
    const mascotX = hopX + (236 - hopX) * rise
    const mascotY = baseY - lift - rise * (baseY - 545)
    const squash = 1 + Math.sin(hopLocal * Math.PI * 2) * 0.08 - rise * 0.05

    for (let i = 0; i < TILES; i++) {
      const tx = x0 + i * (tile + gap)
      const dist = Math.abs(tx + tile / 2 - mascotX) / (tile + gap)
      const near = Math.max(0, 1 - dist)
      const tilt = near * 6 * Math.sin((f / 9) * Math.PI)
      const ty = trayY - near * 18
      g.save()
      g.translate(tx + tile / 2, ty + tile / 2)
      g.rotate((tilt * Math.PI) / 180)
      roundRect(g, -tile / 2 + 3, -tile / 2 + 10, tile - 6, tile - 4, 26)
      g.fillStyle = ink8(ink, 0.06)
      g.fill()
      roundRect(g, -tile / 2, -tile / 2, tile, tile, 26)
      const gTile = g.createLinearGradient(0, -tile / 2, 0, tile / 2)
      gTile.addColorStop(0, ink8(white, 1))
      gTile.addColorStop(1, ink8(mixTo(white, accentLight, 0.18), 1))
      g.fillStyle = gTile
      g.fill()

      // 图标：每格一种抽象字形（全是自绘几何）
      const c = accent
      g.fillStyle = ink8(mixTo(c, ink, 0.08), 0.9)
      const r = 20
      if (i === 0) {
        roundRect(g, -r, -r, r * 2, r * 1.5, 8)
        g.fill()
        g.fillStyle = ink8(white, 0.95)
        g.fillRect(-r + 7, -r + 7, r * 1.2, 3)
        g.fillRect(-r + 7, -r + 14, r * 0.8, 3)
      } else if (i === 1) {
        roundRect(g, -r, -r * 1.1, r * 2, r * 1.1, 7)
        g.fill()
        g.fillStyle = ink8(white, 0.9)
        for (let k = 0; k < 3; k++) g.fillRect(-r + 6, -r * 0.95 + k * 9, r * 1.5, 2)
        g.fillStyle = ink8(c, 0.5)
        g.fillRect(-r, 0, r * 2, 2)
      } else if (i === 2) {
        g.beginPath()
        g.arc(0, 0, r, Math.PI * 2, false)
        g.fill()
        g.fillStyle = ink8(white, 0.95)
        g.beginPath()
        g.moveTo(-4, -10)
        g.lineTo(11, 0)
        g.lineTo(-4, 10)
        g.closePath()
        g.fill()
      } else if (i === 3) {
        roundRect(g, -r, -r * 0.75, r * 2, r * 1.5, 5)
        g.fill()
        g.strokeStyle = ink8(white, 0.95)
        g.lineWidth = 2
        g.beginPath()
        g.moveTo(-r, -r * 0.75)
        g.lineTo(0, r * 0.1)
        g.lineTo(r, -r * 0.75)
        g.stroke()
      } else if (i === 4) {
        roundRect(g, -r, -r * 1.1, r * 2, r * 2.2, 5)
        g.fill()
        g.fillStyle = ink8(white, 0.9)
        for (let k = 0; k < 4; k++) g.fillRect(-r + 6, -r * 0.9 + k * 10, r * 1.5, 2)
      } else {
        g.beginPath()
        g.moveTo(-r, r * 0.6)
        g.lineTo(-r * 0.2, -r * 0.2)
        g.lineTo(r * 0.3, r * 0.2)
        g.lineTo(r, -r * 0.7)
        g.lineTo(r, r * 0.6)
        g.closePath()
        g.fill()
      }
      g.restore()
    }

    // 吉祥物：软体 + 耳朵 + 大眼 + 腮红 + 落地阴影
    const shadowW = 120 * (1 - airborne * 0.35) * squash
    g.fillStyle = ink8(ink, 0.12 * (1 - airborne * 0.5))
    g.beginPath()
    g.ellipse(mascotX, trayY + tile - 6, shadowW / 2, 16, 0, 0, Math.PI * 2)
    g.fill()

    const bw = 132
    const bh = 112
    g.save()
    g.translate(mascotX, mascotY)
    g.scale(1 / squash, squash)
    // 耳朵
    for (const side of [-1, 1]) {
      g.beginPath()
      g.ellipse(side * bw * 0.3, -bh * 0.44, 26, 34, side * 0.4, 0, Math.PI * 2)
      g.fillStyle = ink8(accentDeep, 1)
      g.fill()
      g.beginPath()
      g.ellipse(side * bw * 0.3, -bh * 0.44, 14, 20, side * 0.4, 0, Math.PI * 2)
      g.fillStyle = ink8(accentLight, 0.9)
      g.fill()
    }
    // 身体
    const bodyGrad = g.createLinearGradient(0, -bh * 0.5, 0, bh * 0.5)
    bodyGrad.addColorStop(0, ink8(accentLight, 1))
    bodyGrad.addColorStop(0.55, ink8(accent, 1))
    bodyGrad.addColorStop(1, ink8(accentDeep, 1))
    roundRect(g, -bw / 2, -bh / 2, bw, bh, 46)
    g.fillStyle = bodyGrad
    g.fill()
    // 高光
    roundRect(g, -bw * 0.3, -bh * 0.38, bw * 0.34, bh * 0.2, 14)
    g.fillStyle = ink8([255, 255, 255], 0.35)
    g.fill()
    // 眼睛
    for (const side of [-1, 1]) {
      g.beginPath()
      g.ellipse(side * 26, -4, 15, 17, 0, 0, Math.PI * 2)
      g.fillStyle = ink8(ink8Hex(ink), 1)
      g.fill()
      g.beginPath()
      g.arc(side * 26 + 5, -10, 5, Math.PI * 2, false)
      g.fillStyle = ink8(white, 0.95)
      g.fill()
    }
    // 腮红
    for (const side of [-1, 1]) {
      g.beginPath()
      g.ellipse(side * 46, 20, 12, 7, 0, Math.PI * 2, false)
      g.fillStyle = ink8(mixTo(accent, [255, 120, 140], 0.55), 0.55)
      g.fill()
    }
    // 嘴
    g.beginPath()
    g.moveTo(-8, 22)
    g.quadraticCurveTo(0, 32, 8, 22)
    g.strokeStyle = ink8(ink8Hex(mixTo(ink, muted, 0.4)), 0.8)
    g.lineWidth = 3
    g.stroke()
    g.restore()
  }
}

function ink8Hex(c: RGB): RGB {
  return c
}
