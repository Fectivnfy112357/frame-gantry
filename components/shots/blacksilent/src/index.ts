// SIL-01 的构造（候选面）：drawAt 在 frameIndex >= 120 后什么都不画（源码级缺陷，不是 CSS 动画）。
// 全部内容由 DOM 原子声明（dom.box/text），不写宿主元素、不自建画布。
// 声明输入 label：可见段把这行文字画在色带上；进入声明黑场后与两个盒子一起隐藏——黑场不露任何内容。
export default {
  mount(el: any, opts: any) {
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
