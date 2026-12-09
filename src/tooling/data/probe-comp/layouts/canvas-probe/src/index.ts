// 临时探针：只做「整屏纯色 + 一个小方块位移」，用来区分「canvas 1920x1080 本身」与「我的绘制成本」。
export default {
  mount(el: HTMLElement) {
    const canvas = document.createElement('canvas')
    canvas.style.width = '100%'
    canvas.style.height = '100%'
    canvas.style.display = 'block'
    el.appendChild(canvas)
    ;(el as unknown as Record<string, any>).__p = { canvas, g: canvas.getContext('2d') }
  },
  drawAt(ctx: Record<string, any>) {
    const st = (ctx.el as unknown as Record<string, any>).__p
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
    g.clearRect(0, 0, w, h)
    g.fillStyle = String(ctx.theme['color.surface'] ?? '')
    g.fillRect(0, 0, w, h)
    g.fillStyle = String(ctx.theme['color.accent'] ?? '')
    g.fillRect((ctx.frameIndex as number) * 8, 200, 320, 320)
  }
}
