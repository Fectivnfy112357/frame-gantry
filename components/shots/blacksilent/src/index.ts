// 时间线前半段绘制色带与标签，后半段进入声明的黑场。
export default {
  mount(_el: any, opts: any) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('shot.blacksilent requires the dom channel')
    dom.box({ id: 'top', x: 0, y: 0, w: '100%', h: 140, background: 'color.surface' })
    dom.box({ id: 'bottom', x: 0, y: 140, w: '100%', h: 100, background: 'color.text' })
    const label = opts && opts.slots && typeof opts.slots.label === 'string' ? opts.slots.label : ''
    if (label.length > 0) dom.text({ id: 'label', x: 24, y: 24, text: label, color: 'color.text' })
  },
  drawAt(ctx: any) {
    const dom = ctx.dom
    if (!dom) return
    // 声明黑场：frameIndex >= 120 把全部内容（两个盒子 + label）一起隐藏
    const visible = ctx.frameIndex < 120
    for (const id of ['top', 'bottom', 'label']) {
      const node = dom.get(id)
      if (node) node.set({ visible })
    }
  }
}
