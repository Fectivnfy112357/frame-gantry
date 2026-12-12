// layout.vertical-copy：竖排句（writing-mode: vertical-rl）；强调线按帧伸长。
// 竖排文本宽度约一行字高，放在内容带右侧，右上角采样区不与任何元素重叠。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('layout.vertical-copy requires the dom channel')
    const s = (opts && opts.slots) || {}
    const text = String(s.text || 'vertical copy')
    const toLeft = s.side === 'left'
    const colLeft = toLeft ? 32 : 272
    const ruleLeft = toLeft ? 16 : 256
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        { id: 'rule', style: { x: ruleLeft, y: 56, w: 2, h: 20, background: 'color.accent' } },
        {
          id: 'col',
          text,
          style: {
            x: colLeft,
            y: 56,
            h: 160,
            writingMode: 'vertical-rl',
            color: 'color.text',
            font: 'type.family.body'
          }
        }
      ]
    })
  },
  drawAt(ctx) {
    const rule = ctx.dom && ctx.dom.get('rule')
    // 20..180 px 之间按帧推进，4 帧内每帧高度都不同。
    if (rule) rule.set({ h: 20 + (ctx.frameIndex % 20) * 8 })
  }
}
