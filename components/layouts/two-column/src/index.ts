// layout.two-column：左右分栏；分隔线逐帧移动（确定性，无跨帧状态）。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('layout.two-column requires the dom channel')
    dom.tree({
      children: [
        { id: 'l', style: { inset: true, background: 'color.surface' } },
        { id: 'r', style: { x: '50%', y: 0, w: '50%', h: '100%', background: 'color.accent', opacity: 0.25 } },
        { id: 'd', style: { x: 150, y: 0, w: 2, h: '100%', background: 'color.accent' } }
      ]
    })
  },
  drawAt(ctx) {
    if (ctx.fill) ctx.fill('color.surface')
    const d = ctx.dom && ctx.dom.get('d')
    if (d) d.set({ x: 150 + (ctx.frameIndex % 20) })
  }
}
