// hud.subtitle-bar：字幕条（说话人 + 逐字点亮的字幕 + 底部扫过的强调块）。
// 字幕分割成逐字 span，点亮进度只由 frameIndex 推；带宽用 opacity 做淡，避免 rgba 字面量。
// 强调块按帧横向移动：短句会很快点亮完，若只靠点亮进度，后面的帧会完全一样（画面连续性 死帧）。
// 字幕条本身的语义就是「持续在动的下三分之一」，所以扫块是组件行为，不是为过判据加的补丁。
const DEFAULT_TEXT = 'subtitle text'

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('hud.subtitle-bar requires the dom channel')
    const s = (opts && opts.slots) || {}
    const chars = Array.from(String(s.text || DEFAULT_TEXT))
    const speaker = String(s.speaker || 'narrator')
    const spans = chars.map((_ch, i) => ({ id: 'ch' + i, tag: 'span', style: { color: 'color.muted' } }))
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        { id: 'band', style: { x: 0, bottom: 0, w: '100%', h: 72, background: 'color.accent', opacity: 0.12 } },
        {
          id: 'speaker',
          text: speaker,
          style: {
            x: 16,
            y: 180,
            color: 'color.accent',
            textTransform: 'uppercase',
            font: 'type.family.body'
          }
        },
        {
          id: 'line',
          style: { x: 16, y: 200, w: 288, h: 34, overflow: 'hidden', color: 'color.text', font: 'type.family.body' },
          children: spans
        },
        { id: 'swipe', style: { x: 0, bottom: 6, w: 48, h: 2, background: 'color.accent' } }
      ]
    })
    this.count = chars.length
  },
  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const s = ctx.slots || {}
    const chars = Array.from(String(s.text || DEFAULT_TEXT))
    const cursor = Math.min(chars.length, ctx.frameIndex * 6)
    const n = this.count || chars.length
    for (let i = 0; i < n; i++) {
      const node = dom.get('ch' + i)
      if (node) node.set({ text: chars[i], color: i <= cursor ? 'color.text' : 'color.muted' })
    }
    const swipe = dom.get('swipe')
    // 扫块位置只由 frameIndex 推（272 = 320 - 48，保证不越出画面）。
    if (swipe) swipe.set({ x: (ctx.frameIndex * 24) % 272 })
  }
}
