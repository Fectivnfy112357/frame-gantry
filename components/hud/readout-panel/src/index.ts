// hud.readout-panel：读数面板（标签 + 放大读数 + 逐帧移动的刻度高亮）。
// 读数来自槽位（不随时间跳动，避免「读数由帧号算出」的误读）；变化的是刻度高亮位。
const TICKS = 12

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('hud.readout-panel requires the dom channel')
    const s = (opts && opts.slots) || {}
    const label = String(s.label || 'value')
    const value = typeof s.value === 'number' ? Math.round(s.value) : 128
    const ticks = []
    for (let i = 0; i < TICKS; i++) {
      ticks.push({ id: 'tick' + i, style: { x: i * 18, y: 0, w: 14, h: 6, background: 'color.muted' } })
    }
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'panel',
          style: { x: 16, y: 56, w: 220, h: 160, overflow: 'hidden', font: 'type.family.body' },
          children: [
            { id: 'label', text: label, style: { x: 0, y: 0, color: 'color.muted', textTransform: 'uppercase' } },
            {
              id: 'value',
              text: String(value),
              style: { x: 0, y: 24, color: 'color.accent', transform: 'scale(2.2)', transformOrigin: 'left top' }
            },
            { id: 'ticks', style: { x: 0, y: 104, w: 220, h: 6 }, children: ticks }
          ]
        }
      ]
    })
  },
  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const active = ctx.frameIndex % TICKS
    for (let i = 0; i < TICKS; i++) {
      const tick = dom.get('tick' + i)
      if (tick) tick.set({ background: i === active ? 'color.accent' : 'color.muted' })
    }
  }
}
