// 绘制成本基准：同一个组件按 mode 切换「每帧做多少事」，用来量化 1920x1080 上各类操作的每帧耗时。
function rgb(hex: unknown): number[] {
  const s = String(hex ?? '').replace('#', '')
  const v = parseInt(s.slice(0, 6), 16) || 0
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255]
}
function h8(c: number[], a: number): string {
  const q = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0')
  return '#' + q(c[0] ?? 0) + q(c[1] ?? 0) + q(c[2] ?? 0) + q(Math.round(a * 255))
}
export default {
  mount(el: HTMLElement) {
    const canvas = document.createElement('canvas')
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.display = 'block'
    el.appendChild(canvas)
    ;(el as unknown as Record<string, any>).__fb = { canvas, g: canvas.getContext('2d', { alpha: false }) }
  },
  drawAt(ctx: Record<string, any>) {
    const st = (ctx.el as unknown as Record<string, any>).__fb
    if (!st) return
    const canvas = st.canvas as HTMLCanvasElement
    const g = st.g as CanvasRenderingContext2D | null
    if (!g) return
    const el = ctx.el as HTMLElement
    const w = el.clientWidth || 1920
    const h = el.clientHeight || 1080
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    const mode = String((ctx.slots || {}).mode ?? 'solid')
    const paper = rgb(ctx.theme['color.surface'])
    const accent = rgb(ctx.theme['color.accent'])
    const ink = rgb(ctx.theme['color.text'])
    const f = ctx.frameIndex as number
    g.fillStyle = h8(paper, 1)
    g.fillRect(0, 0, w, h)
    if (mode === 'radial1' || mode === 'radial2') {
      const r1 = g.createRadialGradient(w * 0.5, h * 0.4, 0, w * 0.5, h * 0.42, h * 0.8)
      r1.addColorStop(0, h8(accent, 0.2))
      r1.addColorStop(1, h8(accent, 0))
      g.fillStyle = r1
      g.fillRect(0, 0, w, h)
    }
    if (mode === 'radial2') {
      const vg = g.createRadialGradient(w * 0.5, h * 0.46, h * 0.3, w * 0.5, h * 0.5, h * 1.04)
      vg.addColorStop(0, h8(ink, 0))
      vg.addColorStop(1, h8(ink, 0.1))
      g.fillStyle = vg
      g.fillRect(0, 0, w, h)
    }
    if (mode === 'blit') {
      let layer = (st as Record<string, any>).layer as HTMLCanvasElement | null
      if (!layer) {
        layer = document.createElement('canvas')
        layer.width = w
        layer.height = h
        const lg = layer.getContext('2d')
        if (lg) {
          lg.fillStyle = h8(accent, 0.2)
          lg.fillRect(0, 0, w, h)
        }
        ;(st as Record<string, any>).layer = layer
      }
      g.drawImage(layer, 0, 0)
    }
    if (mode === 'text') {
      const family = String(ctx.theme['type.family.body'] ?? 'sans-serif')
      g.textBaseline = 'alphabetic'
      g.fillStyle = h8(ink, 0.9)
      for (let i = 0; i < 40; i++) {
        g.font = '600 ' + (22 + (i % 5) * 8) + 'px ' + family
        g.fillText('The launch package is ready ' + i, 120, 120 + i * 22)
      }
    }
    if (mode === 'rounds') {
      for (let i = 0; i < 24; i++) {
        const x = 80 + (i % 6) * 300
        const y = 100 + Math.floor(i / 6) * 200
        g.beginPath()
        g.moveTo(x + 18, y)
        g.lineTo(x + 282, y)
        g.quadraticCurveTo(x + 300, y, x + 300, y + 18)
        g.lineTo(x + 300, y + 182)
        g.quadraticCurveTo(x + 300, y + 200, x + 282, y + 200)
        g.lineTo(x + 18, y + 200)
        g.quadraticCurveTo(x, y + 200, x, y + 182)
        g.lineTo(x, y + 18)
        g.quadraticCurveTo(x, y, x + 18, y)
        g.closePath()
        g.fillStyle = h8(ink, 0.05)
        g.fill()
        g.strokeStyle = h8(ink, 0.1)
        g.stroke()
      }
    }
    if (mode.indexOf('bg') === 0) {
      const lvl = Number(mode.slice(2))
      const r1 = g.createRadialGradient(
        w * (0.5 + Math.sin((f / 300) * 6.283) * 0.05),
        h * 0.38,
        0,
        w * 0.5,
        h * 0.42,
        h * 0.82
      )
      r1.addColorStop(0, h8(accent, 0.22))
      r1.addColorStop(0.42, h8(accent, 0.1))
      r1.addColorStop(1, h8(accent, 0))
      g.fillStyle = r1
      g.fillRect(0, 0, w, h)
      if (lvl >= 2) {
        const r2 = g.createRadialGradient(w * 0.16, h * 0.92, 0, w * 0.16, h * 0.92, h * 0.7)
        r2.addColorStop(0, h8(ink, 0.12))
        r2.addColorStop(1, h8(ink, 0))
        g.fillStyle = r2
        g.fillRect(0, 0, w, h)
      }
      if (lvl >= 3) {
        const vg = g.createRadialGradient(w * 0.5, h * 0.46, h * 0.32, w * 0.5, h * 0.5, h * 1.04)
        vg.addColorStop(0, h8(ink, 0))
        vg.addColorStop(1, h8(ink, 0.1))
        g.fillStyle = vg
        g.fillRect(0, 0, w, h)
      }
      if (lvl >= 4) {
        const bandH = Math.round(h * 0.09)
        const y = Math.round(-bandH + ((f % 260) / 260) * (h + bandH))
        const sheen = g.createLinearGradient(0, y, 0, y + bandH)
        sheen.addColorStop(0, h8(accent, 0))
        sheen.addColorStop(0.5, h8(accent, 0.05))
        sheen.addColorStop(1, h8(accent, 0))
        g.fillStyle = sheen
        g.fillRect(0, y, w, bandH)
      }
      return
    }
    g.fillStyle = h8(accent, 1)
    g.fillRect((f * 6) % (w - 200), 40, 200, 60)
  }
}
