// layout.window：窗口（标题栏 + 内容区 + 滚动条）——界面物料里最基础的一枚。
// 采样区在右上角 60x40：窗口压在下半部（top>=48）且宽度 220，区域保持纯 surface。
// 外观全部走主题令牌；尺寸与位置是几何常量，不是外观数值。
const ROWS = ['alpha', 'beta', 'gamma', 'delta']

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('layout.window requires the dom channel')
    const title = String((opts && opts.slots && opts.slots.title) || 'untitled')
    const status = String((opts && opts.slots && opts.slots.status) || 'ready')
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'win',
          style: {
            x: 16,
            y: 48,
            w: 220,
            h: 168,
            overflow: 'hidden',
            font: 'type.family.body',
            border: 'color.muted'
          },
          children: [
            {
              id: 'bar',
              style: { x: 0, y: 0, w: 220, h: 20, borderColor: 'color.muted', borderStyle: 'solid', borderWidth: 1 },
              children: [
                { id: 't', text: title, style: { x: 8, y: 2, color: 'color.text' } },
                { id: 'st', text: status, style: { x: 148, y: 2, color: 'color.muted' } }
              ]
            },
            {
              id: 'body',
              style: { x: 0, y: 20, w: 220, h: 148, overflow: 'hidden' },
              children: ROWS.map((label, i) => ({
                id: 'row' + i,
                text: label,
                style: { x: 10, y: 10 + i * 30, color: 'color.text', opacity: 0.55 }
              }))
            },
            { id: 'scan', style: { x: 0, y: 24, w: 220, h: 2, background: 'color.accent', opacity: 0.5 } },
            { id: 'thumb', style: { x: 216, y: 20, w: 4, h: 24, background: 'color.accent' } }
          ]
        }
      ]
    })
  },

  drawAt(ctx) {
    // 三条随帧变化的量都由 frameIndex 直接算出：不保留跨帧累加状态（DET-008）。
    const dom = ctx.dom
    if (!dom) return
    const f = ctx.frameIndex
    const scan = dom.get('scan')
    if (scan) scan.set({ y: 24 + (f % 36) * 4 })
    const thumb = dom.get('thumb')
    if (thumb) thumb.set({ h: 24 + (f % 4) * 6, y: 20 + (f % 36) * 3 })
    // 状态行每 6 帧轮到下一行点亮：换的是 opacity，不动布局。
    const active = f % 4
    for (let i = 0; i < ROWS.length; i++) {
      const row = dom.get('row' + i)
      if (row) row.set({ opacity: i === active ? 1 : 0.45 })
    }
  }
}
