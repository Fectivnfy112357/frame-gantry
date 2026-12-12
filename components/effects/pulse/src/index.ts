// effect.pulse（候选面）：中心扩散环，全部由 DOM 原子声明；不写宿主元素。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('effect.pulse requires the dom channel')
    dom.box({ id: 'bg', inset: true, background: 'color.surface' })
    dom.box({ id: 'ring', center: true, w: 40, h: 40, border: 'color.accent', borderWidth: 2 })
  },
  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    ctx.fill('color.surface')
    const ring = dom.get('ring')
    if (!ring) return
    const s = 1 + (ctx.frameIndex % 20) / 10
    ring.set({ transform: 'translate(-50%,-50%) scale(' + s + ')' })
  }
}
