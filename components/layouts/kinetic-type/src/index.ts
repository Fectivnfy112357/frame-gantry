// layout.kinetic-type：逐字解码 / 逐字显示。
// 无跨帧状态：每个字符该显示什么只由 frameIndex、槽位与字符下标决定（乱序重放同帧同画面）。
const GLYPHS = '#%&*+=?/<>0123456789ABCDEF'

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('layout.kinetic-type requires the dom channel')
    const s = (opts && opts.slots) || {}
    const chars = Array.from(String(s.text || 'kinetic type'))
    const spans = chars.map((_ch, i) => ({ id: 'ch' + i, tag: 'span' }))
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'line',
          style: {
            x: 16,
            y: 88,
            w: 220,
            h: 72,
            overflow: 'hidden',
            font: 'type.family.body',
            color: 'color.text'
          },
          children: [
            ...spans,
            { id: 'caret', tag: 'span', style: { display: 'inline-block', w: 6, h: 10, background: 'color.accent' } }
          ]
        }
      ]
    })
    this.count = chars.length
  },
  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const s = ctx.slots || {}
    const chars = Array.from(String(s.text || 'kinetic type'))
    const mode = s.mode === 'reveal' ? 'reveal' : 'decode'
    const speed = typeof s.speed === 'number' ? s.speed : 2
    // 光标位置随帧前进；解码模式下未落定的字符用固定字符集轮流替换（确定性，不含随机源）。
    const cursor = Math.min(chars.length, ctx.frameIndex * speed)
    const n = this.count || chars.length
    for (let i = 0; i < n; i++) {
      const node = dom.get('ch' + i)
      if (!node) continue
      if (i < cursor) node.set({ text: chars[i], color: 'color.text' })
      else if (i === cursor && mode === 'decode')
        node.set({ text: GLYPHS[(i + ctx.frameIndex * 3) % GLYPHS.length], color: 'color.accent' })
      else if (mode === 'decode')
        node.set({ text: GLYPHS[(i * 7 + ctx.frameIndex) % GLYPHS.length], color: 'color.muted' })
      else node.set({ text: '' })
    }
    const caret = dom.get('caret')
    if (caret) caret.set({ opacity: ctx.frameIndex % 2 === 0 ? 1 : 0 })
  }
}
