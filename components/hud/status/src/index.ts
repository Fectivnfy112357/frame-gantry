// hud.status：顶部状态条 + 逐帧移动的状态点。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('hud.status requires the dom channel')
    const label = String((opts && opts.slots && opts.slots.label) || 'status')
    dom.tree({
      children: [
        { id: 'bar', style: { x: 0, y: 0, w: '100%', h: 30, background: 'color.surface' } },
        { id: 'dot', style: { x: 10, y: 12, w: 6, h: 6, background: 'color.accent' } },
        { id: 't', text: label, style: { right: 8, y: 6, color: 'color.text', font: 'type.family.body' } }
      ]
    })
  },
  drawAt(ctx) {
    if (ctx.fill) ctx.fill('color.surface')
    const dot = ctx.dom && ctx.dom.get('dot')
    if (dot) dot.set({ x: 10 + (ctx.frameIndex % 40) * 6 })
  }
}
