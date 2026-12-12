// hud.terminal-log：终端日志面板（标题 + 逐行滚出的日志 + 闪烁光标）。
// 行内容与行数来自槽位；第 i 行在第 i 帧出现，光标按帧闪烁 —— 全部是 frameIndex 的函数。
const DEFAULT_LINES = ['boot', 'load', 'ready']

function linesOf(slots) {
  const s = slots || {}
  return Array.isArray(s.lines) ? s.lines.slice(0, 6) : DEFAULT_LINES
}

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('hud.terminal-log requires the dom channel')
    const s = (opts && opts.slots) || {}
    const title = String(s.title || 'log')
    const lines = linesOf(opts && opts.slots)
    const rows = lines.map((_line, i) => ({
      id: 'ln' + i,
      style: { y: i * 19, h: 19, overflow: 'hidden', whiteSpace: 'nowrap', color: 'color.muted' }
    }))
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'panel',
          style: { x: 16, y: 56, w: 220, h: 160, overflow: 'hidden', font: 'type.family.body' },
          children: [
            { id: 'head', text: title, style: { x: 0, y: 0, color: 'color.accent', textTransform: 'uppercase' } },
            { id: 'body', style: { x: 0, y: 28, w: 220 }, children: rows },
            { id: 'caret', style: { x: 0, y: 140, w: 6, h: 10, background: 'color.accent' } }
          ]
        }
      ]
    })
    this.count = lines.length
  },
  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const lines = linesOf(ctx.slots)
    const n = this.count || lines.length
    for (let i = 0; i < n; i++) {
      const node = dom.get('ln' + i)
      if (node && i <= ctx.frameIndex) node.set({ text: '> ' + String(lines[i]), color: 'color.text' })
    }
    const caret = dom.get('caret')
    if (caret) caret.set({ opacity: ctx.frameIndex % 2 === 0 ? 1 : 0 })
  }
}
