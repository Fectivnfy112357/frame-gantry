// layout.grid-cards：2x2 卡片网格；高亮格逐帧切换。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('layout.grid-cards requires the dom channel')
    const cells = []
    for (let i = 0; i < 4; i++) {
      const x = (i % 2) * 50
      const y = Math.floor(i / 2) * 50
      cells.push({
        id: 'c' + i,
        style: {
          x: x + '%',
          y: y + '%',
          w: '50%',
          h: '50%',
          boxSizing: 'border-box',
          border: 'color.text',
          background: 'color.surface',
          opacity: 0.55
        }
      })
    }
    dom.tree({ children: cells })
  },
  drawAt(ctx) {
    if (ctx.fill) ctx.fill('color.surface')
    const dom = ctx.dom
    if (!dom) return
    const active = ctx.frameIndex % 4
    for (let i = 0; i < 4; i++) {
      const cell = dom.get('c' + i)
      if (cell) cell.set({ opacity: i === active ? 0.85 : 0.55 })
    }
  }
}
