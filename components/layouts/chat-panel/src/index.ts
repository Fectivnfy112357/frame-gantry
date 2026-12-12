// layout.chat-panel：聊天面板（顶栏 + 消息气泡 + 输入框 + 打字指示）——对话与流程表达的通用物料。
// 第 i 条气泡在 frameIndex >= i*2 时出现；打字指示的三个点在输入框内逐帧平移。
// 采样区在右上角 60x40：面板宽度 236、居左 12，右边界 248 < 260。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('layout.chat-panel requires the dom channel')
    const s = (opts && opts.slots) || {}
    const sender = String(s.sender || 'guest')
    const message = String(s.message || 'hello')
    const lines = [sender, message, 'ack']
    const bubbles = lines.map((text, i) => ({
      id: 'bubble' + i,
      style: {
        x: i === 1 ? 40 : 0,
        y: 30 + i * 40,
        w: i === 1 ? 150 : 110,
        h: 28,
        border: 'color.muted',
        color: 'color.text'
      },
      children: [{ id: 'bubbleText' + i, text, style: { x: 6, y: 4 } }]
    }))
    const dots = [0, 1, 2].map((i) => ({
      id: 'dot' + i,
      style: { x: 8, y: 9, w: 4, h: 4, background: 'color.accent' }
    }))
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'panel',
          style: { x: 12, y: 10, w: 236, h: 220, font: 'type.family.body' },
          children: [
            { id: 'head', text: sender, style: { x: 0, y: 0, w: 236, h: 22, color: 'color.text', opacity: 0.8 } },
            ...bubbles,
            {
              id: 'typing',
              style: { x: 0, y: 186, w: 236, h: 24, border: 'color.muted' },
              children: dots
            }
          ]
        }
      ]
    })
  },

  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const f = ctx.frameIndex
    for (let i = 0; i < 3; i++) {
      const bubble = dom.get('bubble' + i)
      if (bubble) bubble.set({ opacity: f >= i * 2 ? 1 : 0.12 })
    }
    // 打字指示：三个点的水平位置由帧号推进（相邻帧必然不同）
    for (let i = 0; i < 3; i++) {
      const dot = dom.get('dot' + i)
      if (dot) dot.set({ x: 8 + ((f * 6 + i * 10) % 36) })
    }
  }
}
