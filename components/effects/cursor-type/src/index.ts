// effect.cursor-type：光标与打字（逐字出字 + 方块光标）——文字类动效的通用件。
// 已出字数与光标可见性都由 frameIndex 算出：不累加、不读墙钟。
// 采样区在右上角 60x40：文字带压在 y<96、宽度 238，右边界 250 < 260。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('effect.cursor-type requires the dom channel')
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'line',
          style: { x: 12, y: 40, w: 238, overflow: 'hidden', font: 'type.family.body', color: 'color.text' },
          children: [
            { id: 'out', tag: 'span', text: '' },
            {
              id: 'caret',
              tag: 'span',
              style: { display: 'inline-block', w: 9, h: 14, verticalAlign: 'middle', background: 'color.accent' }
            }
          ]
        },
        { id: 'meta', text: '', style: { x: 12, y: 66, color: 'color.muted', font: 'type.family.body' } }
      ]
    })
  },

  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const s = ctx.slots || {}
    const text = String(s.text || 'typing on frame index')
    const f = ctx.frameIndex
    // 每帧多出一个字；走完一轮从头再来（循环点由内容长度决定，不是随机）
    const n = f % (text.length + 1)
    const out = dom.get('out')
    if (out) out.set({ text: text.slice(0, n) })
    const caret = dom.get('caret')
    if (caret) caret.set({ opacity: f % 2 === 0 ? 1 : 0 })
    const meta = dom.get('meta')
    if (meta) meta.set({ text: 'chars ' + n })
  }
}
