// SIL-01 的构造（候选面）：drawAt 在 frameIndex >= 120 后什么都不画（源码级缺陷，不是 CSS 动画）。
// 全部内容由 DOM 原子声明（`dom.box`），不写宿主元素、不自建画布。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('shot.blacksilent requires the dom channel')
    dom.box({ id: 'top', x: 0, y: 0, w: '100%', h: 140, background: 'color.surface' })
    dom.box({ id: 'bottom', x: 0, y: 140, w: '100%', h: 100, background: 'color.text' })
  },
  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const visible = ctx.frameIndex < 120
    const top = dom.get('top')
    const bottom = dom.get('bottom')
    if (top) top.set({ visible })
    if (bottom) bottom.set({ visible })
  }
}
