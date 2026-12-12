// layout.tilted-card：倾斜卡片（透视 + 双侧倾角 + 掠光）——界面物料里「摆出来的卡片」那一类。
// 倾角是 frameIndex 的纯函数，因此任意帧可 seek；掠光位置同样按帧推进。
// 采样区在右上角 60x40：卡面 190x150、居左 30，倾角 ±13° 时右边界仍在 x<250。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('layout.tilted-card requires the dom channel')
    const s = (opts && opts.slots) || {}
    const title = String(s.title || 'tilted')
    const subtitle = String(s.subtitle || 'perspective card')
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'stage',
          style: { x: 30, y: 40, w: 190, h: 150, perspective: 600 },
          children: [
            {
              id: 'card',
              style: {
                inset: true,
                background: 'color.surface',
                overflow: 'hidden',
                border: 'color.muted',
                font: 'type.family.body'
              },
              children: [
                { id: 't', text: title, style: { x: 14, y: 18, color: 'color.text' } },
                { id: 's', text: subtitle, style: { x: 14, y: 44, w: 150, color: 'color.muted', opacity: 0.85 } },
                { id: 'rule', style: { x: 14, y: 78, h: 2, w: 20, background: 'color.accent' } },
                { id: 'gloss', style: { x: -18, y: 0, w: 18, h: 150, background: 'color.muted', opacity: 0.22 } }
              ]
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
    const card = dom.get('card')
    if (card) {
      const ry = -13 + (f % 14) * 2
      const rx = 6 - (f % 9)
      card.set({ transform: 'rotateY(' + ry + 'deg) rotateX(' + rx + 'deg)' })
    }
    const gloss = dom.get('gloss')
    if (gloss) gloss.set({ x: -18 + (f % 20) * 11 })
    const rule = dom.get('rule')
    if (rule) rule.set({ w: 20 + (f % 16) * 8 })
  }
}
