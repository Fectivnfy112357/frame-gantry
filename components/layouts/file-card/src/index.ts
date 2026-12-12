// layout.file-card：文件卡（文件图标 + 名称 + 体积 + 传输进度）——清单/交付物类界面的通用物料。
// 进度条宽度、掠光线位置、名称闪烁都由帧号算出。
// 采样区在右上角 60x40：卡片宽度 236、居左 12，右边界 248 < 260。
const ICON_BODY = 'M2 2 h20 l10 10 v28 h-30 z'
const ICON_FOLD = 'M22 2 l10 10 h-10 z'

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('layout.file-card requires the dom channel')
    const s = (opts && opts.slots) || {}
    const name = String(s.name || 'untitled.txt')
    const size = String(s.size || '0 kB')
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'card',
          style: { x: 12, y: 46, w: 236, h: 118, font: 'type.family.body', border: 'color.muted' },
          children: [
            {
              id: 'icon',
              tag: 'svg',
              attrs: { width: 34, height: 42 },
              style: { x: 12, y: 14 },
              children: [
                { id: 'iconBody', tag: 'path', attrs: { d: ICON_BODY }, style: { fill: 'color.muted', opacity: 0.25 } },
                { id: 'iconFold', tag: 'path', attrs: { d: ICON_FOLD }, style: { fill: 'color.accent' } }
              ]
            },
            { id: 'name', text: name, style: { x: 58, y: 16, w: 164, color: 'color.text', overflow: 'hidden' } },
            { id: 'size', text: size, style: { x: 58, y: 38, color: 'color.muted' } },
            { id: 'track', style: { x: 58, y: 62, w: 164, h: 5, background: 'color.muted', opacity: 0.3 } },
            { id: 'prog', style: { x: 58, y: 62, w: 5, h: 5, background: 'color.accent' } },
            { id: 'shine', style: { x: 14, y: 0, w: 2, h: 42, background: 'color.accent', opacity: 0.5 } }
          ]
        }
      ]
    })
  },

  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const f = ctx.frameIndex
    const prog = dom.get('prog')
    if (prog) prog.set({ w: ((f % 30) + 1) * 5 })
    const shine = dom.get('shine')
    if (shine) shine.set({ x: 14 + (f % 30) * 5 })
    const name = dom.get('name')
    if (name) name.set({ opacity: f % 12 < 9 ? 1 : 0.7 })
  }
}
