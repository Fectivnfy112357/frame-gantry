// layout.form-card：表单卡片（字段行 + 焦点框 + 填写进度）——流程与录入类界面的通用物料。
// 焦点在字段间轮转、插入符在焦点行内平移、进度条按帧伸长；三者都是 frameIndex 的纯函数。
// 采样区在右上角 60x40：卡片宽度 236、居左 12，右边界 248 < 260。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('layout.form-card requires the dom channel')
    const s = (opts && opts.slots) || {}
    const title = String(s.title || 'form')
    const fields = Math.max(1, Math.min(5, Number(s.fields) || 3))
    const rows = []
    for (let i = 0; i < fields; i++) {
      rows.push({
        id: 'row' + i,
        style: { x: 0, y: 26 + i * 34, w: 236, h: 26, border: 'color.muted' },
        children: [
          { id: 'lab' + i, text: 'field ' + (i + 1), style: { x: 8, y: 5, color: 'color.muted' } },
          { id: 'caret' + i, style: { x: 56, y: 5, w: 2, h: 14, background: 'color.accent', opacity: i === 0 ? 1 : 0 } }
        ]
      })
    }
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'card',
          style: { x: 12, y: 10, w: 236, h: 220, font: 'type.family.body' },
          children: [
            { id: 't', text: title, style: { x: 0, y: 0, color: 'color.text' } },
            ...rows,
            { id: 'prog', style: { x: 0, y: 196, w: 9, h: 4, background: 'color.accent' } }
          ]
        }
      ]
    })
    this.fields = fields
  },

  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const f = ctx.frameIndex
    const n = this.fields || 3
    const focus = f % n
    for (let i = 0; i < n; i++) {
      const row = dom.get('row' + i)
      if (row) row.set({ borderColor: i === focus ? 'color.accent' : 'color.muted' })
      const caret = dom.get('caret' + i)
      if (caret) caret.set({ opacity: i === focus ? 1 : 0, x: 56 + (f % 12) * 12 })
    }
    const prog = dom.get('prog')
    if (prog) prog.set({ w: ((f % 24) + 1) * 9 })
  }
}
