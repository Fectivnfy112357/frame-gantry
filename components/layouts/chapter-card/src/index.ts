// layout.chapter-card：章节卡（序号 + 标题 + 扫过的强调条）。
// 序号补零后由 transform:scale 放大（不写 font-size 字面量）。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('layout.chapter-card requires the dom channel')
    const s = (opts && opts.slots) || {}
    const rawIndex = typeof s.index === 'number' ? Math.round(s.index) : 1
    const label = String(rawIndex < 10 ? '0' + rawIndex : rawIndex)
    const title = String(s.title || 'chapter')
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'card',
          style: { x: 16, y: 56, w: 220, h: 160, overflow: 'hidden', font: 'type.family.body' },
          children: [
            {
              id: 'num',
              text: label,
              style: { x: 0, y: 0, color: 'color.accent', transform: 'scale(2.4)', transformOrigin: 'left top' }
            },
            { id: 'title', text: title, style: { x: 0, y: 64, w: 220, color: 'color.text' } },
            { id: 'bar', style: { x: 0, y: 120, h: 2, w: 16, background: 'color.accent' } }
          ]
        }
      ]
    })
  },
  drawAt(ctx) {
    // 强调条按帧扫过，宽度只由 frameIndex 推。
    const bar = ctx.dom && ctx.dom.get('bar')
    if (bar) bar.set({ w: 16 + (ctx.frameIndex % 24) * 8 })
  }
}
