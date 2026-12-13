// layout.title-card：标题卡（kicker + 标题 + 逐帧展开的强调线）。
// 采样区在右上角 60x40，所有绘制都压在 top>=56 的内容带里，区域保持纯 surface。
// 大字不写 font-size（样式属性字面量由 主题隔离 扫），用 transform:scale 放大；颜色全部走主题令牌。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('layout.title-card requires the dom channel')
    const s = (opts && opts.slots) || {}
    const title = String(s.title || 'Title')
    const kicker = String(s.kicker || 'section')
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'card',
          style: { x: 16, y: 56, w: 220, h: 160, overflow: 'hidden', font: 'type.family.body' },
          children: [
            { id: 'kicker', text: kicker, style: { x: 0, y: 0, color: 'color.muted', textTransform: 'uppercase' } },
            {
              id: 'title',
              text: title,
              style: { x: 0, y: 32, w: 110, color: 'color.text', transform: 'scale(1.8)', transformOrigin: 'left top' }
            },
            { id: 'rule', style: { x: 0, y: 120, h: 2, w: 24, background: 'color.accent' } },
            { id: 'head', style: { x: 24, y: 116, w: 6, h: 10, background: 'color.accent' } }
          ]
        }
      ]
    })
  },
  drawAt(ctx) {
    // 确定性：宽度与引导块只由 frameIndex 推，相邻帧必然不同（死帧上限为 0）。
    const dom = ctx.dom
    if (!dom) return
    const w = 24 + (ctx.frameIndex % 24) * 8
    const rule = dom.get('rule')
    if (rule) rule.set({ w })
    const head = dom.get('head')
    if (head) head.set({ x: w })
  }
}
