// effect.brush-stroke：笔触（沿路径推进的笔刷笔画 + 笔头）——批五「笔触」那一档。
// 笔画进度 = 帧号 / 周期；笔头位置由 dom.samplePath 纯数学采样路径弧长（不读 DOM 布局），
// 因此任意帧都能独立算出（不依赖上一帧画到哪）。
const CYCLE = 24
const PATH = 'M12 96 C 62 8, 118 118, 182 44 S 246 18, 292 62'

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('effect.brush-stroke requires the dom channel')
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'ink',
          tag: 'svg',
          attrs: { width: 300, height: 130 },
          style: { x: 8, y: 34 },
          children: [
            {
              id: 'stroke',
              tag: 'path',
              attrs: { d: PATH, strokeDasharray: '900 900', strokeLinecap: 'round' },
              style: { fill: 'none', stroke: 'color.accent' }
            },
            { id: 'head', tag: 'circle', attrs: { cx: 12, cy: 96, r: 7 }, style: { fill: 'color.text' } }
          ]
        },
        { id: 'meta', text: '', style: { x: 10, y: 184, color: 'color.muted', font: 'type.family.body' } }
      ]
    })
  },

  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const f = ctx.frameIndex
    const progress = (f % CYCLE) / CYCLE
    // 线宽是外观：从主题 token 读，不在源码里写数值（G29 LINT-THEME-003/005）
    const width = ctx.theme && ctx.theme['line.width.brush']
    const strokeNode = dom.get('stroke')
    if (strokeNode && width) strokeNode.set({ strokeWidth: width })
    // 路径几何用引擎的纯采样（不读 DOM 布局）：弧长只由 d 决定，乱序 seek 同值
    const curve = dom.samplePath(PATH, 24)
    const path = dom.get('stroke')
    if (path) {
      const len = curve.length
      // 起笔到当前进度：dasharray 与 dashoffset 都按路径长度缩放，换路径不用改常量
      path.set({ strokeDasharray: String(len) + ' ' + String(len), strokeDashoffset: String(len * (1 - progress)) })
      const head = dom.get('head')
      if (head) {
        const p = curve.at(len * progress)
        head.set({ cx: p.x, cy: p.y })
      }
    }
    const meta = dom.get('meta')
    // 声明输入 text 是这段笔触的题注：与进度一起写进 meta（不改变笔画的几何）
    const caption = ctx.slots && typeof ctx.slots.text === 'string' ? String(ctx.slots.text) : ''
    if (meta) meta.set({ text: (caption ? caption + ' · ' : '') + 'stroke ' + Math.round(progress * 100) + '%' })
  }
}
