// 同一个局部时刻驱动笔画覆盖、笔头和题注。24fps 下仍是一秒一轮。
const CYCLE_SECONDS = 1
const PATH = 'M12 96 C 62 8, 118 118, 182 44 S 246 18, 292 62'
const DESIGN_WIDTH = 300
const DESIGN_HEIGHT = 130

export default {
  mount(el: any, opts: any) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('effect.brush-stroke requires the dom channel')
    const curve = dom.samplePath(PATH, 24)
    const width = opts.rect?.w ?? opts.composition.width
    const height = opts.rect?.h ?? opts.composition.height
    const x = Math.min(8, width * 0.04),
      y = Math.min(34, height * 0.19)
    const captionRoom = height >= 100 ? 22 : 0
    const scale = Math.min(1, (width - x * 2) / DESIGN_WIDTH, (height - y - captionRoom) / DESIGN_HEIGHT)
    const svgWidth = DESIGN_WIDTH * scale
    const svgHeight = DESIGN_HEIGHT * scale
    const textY = Math.min(184, y + svgHeight + 4, height - captionRoom)
    el.brush = { curve, caption: opts.slots?.text ?? '' }
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'ink',
          tag: 'svg',
          attrs: { width: svgWidth, height: svgHeight, viewBox: '0 0 ' + DESIGN_WIDTH + ' ' + DESIGN_HEIGHT },
          style: { x, y, overflow: 'hidden' },
          children: [
            {
              id: 'stroke',
              tag: 'path',
              attrs: { d: PATH, strokeDasharray: curve.length + ' ' + curve.length, strokeLinecap: 'round' },
              style: { fill: 'none', stroke: 'color.accent', visible: false }
            },
            { id: 'head', tag: 'circle', attrs: { cx: 12, cy: 96, r: 7 }, style: { fill: 'color.text' } }
          ]
        },
        {
          id: 'meta',
          text: '',
          style: {
            x,
            y: textY,
            w: width - x * 2,
            h: captionRoom,
            visible: captionRoom > 0,
            overflow: 'hidden',
            whiteSpace: 'nowrap',
            color: 'color.muted',
            font: 'type.family.body'
          }
        }
      ]
    })
  },

  drawAt(ctx: any) {
    const dom = ctx.dom
    if (!dom) return
    const { curve, caption } = ctx.el.brush
    const seconds = ctx.clock.localFrame / ctx.clock.fps
    const progress = (seconds % CYCLE_SECONDS) / CYCLE_SECONDS
    const distance = curve.length * progress
    const point = curve.at(distance)
    dom.get('stroke')?.set({
      strokeDashoffset: String(curve.length - distance),
      strokeWidth: ctx.theme?.['line.width.brush'],
      visible: progress > 0
    })
    dom.get('head')?.set({ cx: point.x, cy: point.y })
    dom.get('meta')?.set({ text: (caption ? caption + ' · ' : '') + 'stroke ' + Math.round(progress * 100) + '%' })
  }
}
