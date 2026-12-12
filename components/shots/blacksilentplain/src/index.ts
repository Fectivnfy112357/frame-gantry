// SIL-01-f：同样的「后段什么都不画」缺陷，但组件不声明采样区 → G20 看不见，只有 G18 能拦。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('shot.blacksilentplain requires the dom channel')
    dom.tree({
      children: [
        { id: 'top', style: { x: 0, y: 0, w: '100%', h: 140, background: 'color.surface' } },
        { id: 'bottom', style: { x: 0, y: 140, w: '100%', h: 100, background: 'color.text' } }
      ]
    })
  },
  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const visible = ctx.frameIndex < 12
    for (const id of ['top', 'bottom']) {
      const node = dom.get(id)
      if (node) node.set({ visible })
    }
  }
}
