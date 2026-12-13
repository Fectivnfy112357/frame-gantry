// segment.intro：片头段（标题 + 逐帧推进的下划线）。
// 标题在 mount 里声明成独立节点，drawAt 只推动下划线宽度（这也是 区域颜色 采样区能保持 solid 的原因）。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('segment.intro requires the dom channel')
    const title = String((opts && opts.slots && opts.slots.title) || 'intro')
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        { id: 't', text: title, style: { x: 16, y: 60, color: 'color.text', font: 'type.family.body' } },
        { id: 'u', style: { x: 16, y: 120, h: 2, w: 20, background: 'color.accent' } }
      ]
    })
  },
  drawAt(ctx) {
    const u = ctx.dom && ctx.dom.get('u')
    if (u) u.set({ w: 20 + (ctx.frameIndex % 24) * 8 })
  }
}
