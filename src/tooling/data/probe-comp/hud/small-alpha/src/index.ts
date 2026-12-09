// 临时探针 C：小尺寸透明 canvas（900x200）叠加在不透明片底之上，用来判断泄漏是否随 alpha 画布面积缩放。
export default {
  mount(el: HTMLElement) {
    const canvas = document.createElement('canvas')
    canvas.style.position = 'absolute'
    canvas.style.left = '168px'
    canvas.style.top = '800px'
    canvas.style.width = '900px'
    canvas.style.height = '200px'
    canvas.style.display = 'block'
    el.appendChild(canvas)
    ;(el as unknown as Record<string, any>).__p3 = { canvas, g: canvas.getContext('2d') }
  },
  drawAt(ctx: Record<string, any>) {
    const st = (ctx.el as unknown as Record<string, any>).__p3
    if (!st) return
    const canvas = st.canvas as HTMLCanvasElement
    const g = st.g as CanvasRenderingContext2D | null
    if (!g) return
    if (canvas.width !== 900 || canvas.height !== 200) {
      canvas.width = 900
      canvas.height = 200
    }
    g.clearRect(0, 0, 900, 200)
    g.fillStyle = String(ctx.theme['color.accent'] ?? '')
    g.fillRect((ctx.frameIndex as number) % 400, 40, 240, 60)
  }
}
