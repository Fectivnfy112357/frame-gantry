// effect.hit-impact：打击特效（冲击环 + 放射火花 + 画面抖动）——批五「打击特效」那一档。
// 环半径、火花长度、抖动位移全是帧号的纯函数；抖动只作用于内容层，铺底不动。
const CYCLE = 16
const RAYS = 10

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('effect.hit-impact requires the dom channel')
    const rays = []
    for (let i = 0; i < RAYS; i++) {
      const a = (i / RAYS) * Math.PI * 2
      rays.push({
        id: 'ray' + i,
        tag: 'line',
        attrs: { x1: 150, y1: 110, x2: 150 + Math.cos(a) * 60, y2: 110 + Math.sin(a) * 60 },
        style: { stroke: 'color.accent' }
      })
    }
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'hit',
          tag: 'svg',
          attrs: { width: 320, height: 240 },
          style: { x: 0, y: 0 },
          children: [
            {
              id: 'ring0',
              tag: 'circle',
              attrs: { cx: 150, cy: 110, r: 8 },
              style: { fill: 'none', stroke: 'color.accent' }
            },
            {
              id: 'ring1',
              tag: 'circle',
              attrs: { cx: 150, cy: 110, r: 8 },
              style: { fill: 'none', stroke: 'color.text' }
            },
            ...rays
          ]
        }
      ]
    })
  },

  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const f = ctx.frameIndex
    const p = (f % CYCLE) / CYCLE
    // 声明输入 intensity（1..5）缩放冲击范围：1 = 基准，5 = 两倍；缺省按 3
    const rawIntensity = Number(ctx.slots && ctx.slots.intensity)
    const intensity = Number.isFinite(rawIntensity) ? Math.max(1, Math.min(5, rawIntensity)) : 3
    const scale = 0.6 + (intensity / 5) * 0.8
    // 线宽是外观：从主题 token 读，不在源码里写数值（G29 LINT-THEME-003/005）
    const widths = [ctx.theme && ctx.theme['line.width.thick'], ctx.theme && ctx.theme['line.width.medium']]
    const rayWidth = ctx.theme && ctx.theme['line.width.medium']
    for (let i = 0; i < 2; i++) {
      const phase = (p + i * 0.18) % 1
      const ring = dom.get('ring' + i)
      if (ring) ring.set({ r: (8 + phase * 84) * scale, opacity: Math.max(0.08, 1 - phase), strokeWidth: widths[i] })
    }
    for (let i = 0; i < RAYS; i++) {
      const a = (i / RAYS) * Math.PI * 2
      const reach = (26 + Math.abs(Math.sin(p * Math.PI * 2 + i * 0.6)) * 70) * scale
      const ray = dom.get('ray' + i)
      if (ray)
        ray.set({
          strokeWidth: rayWidth,
          x2: 150 + Math.cos(a) * reach,
          y2: 110 + Math.sin(a) * reach,
          opacity: Math.max(0.1, 1 - p)
        })
    }
    // 抖动：只动内容层（-3..3px），铺底与采样区不动
    const svg = dom.get('hit')
    if (svg) svg.set({ transform: 'translate(' + ((f % 5) - 2) + 'px,' + ((f % 3) - 1) + 'px)' })
  }
}
