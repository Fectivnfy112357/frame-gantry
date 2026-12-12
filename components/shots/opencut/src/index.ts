// 演示组件：每帧按 frameIndex 移动一条 bar（确定性，无跨帧状态）。
// 声明输入 label 画在左上角；文字样式走主题令牌（font），不写字面量。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('shot.opencut requires the dom channel')
    const label = String((opts && opts.slots && opts.slots.label) || 'open')
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        { id: 'bar', style: { x: 0, y: 150, w: 40, h: 24, background: 'color.accent' } },
        { id: 't', text: label, style: { x: 12, y: 12, color: 'color.text', font: 'type.family.body' } }
      ]
    })
  },
  drawAt(ctx) {
    const bar = ctx.dom && ctx.dom.get('bar')
    // 取模保证长时间样片里相邻帧始终不同（240 帧样片用）
    if (bar) bar.set({ x: (ctx.frameIndex % 80) * 4 })
  }
}
