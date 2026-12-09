// hud.terminal-log：终端日志面板（标题 + 逐行滚出的日志 + 闪烁光标）。
// 行内容与行数来自槽位；第 i 行在第 i 帧出现，光标按帧闪烁 —— 全部是 frameIndex 的函数。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const title = String(s.title || 'log')
    const lines = Array.isArray(s.lines) ? s.lines.slice(0, 6) : ['boot', 'load', 'ready']
    const rows = lines
      .map(function () {
        return '<div class="ln" style="height:19px;overflow:hidden;white-space:nowrap;color:var(--color-muted)"></div>'
      })
      .join('')
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="panel" style="position:absolute;left:16px;top:56px;width:220px;height:160px;overflow:hidden;font-family:var(--type-family-body)">' +
      '<div class="head" style="position:absolute;left:0;top:0;color:var(--color-accent);text-transform:uppercase">' +
      title +
      '</div>' +
      '<div class="body" style="position:absolute;left:0;top:28px;width:220px">' +
      rows +
      '</div>' +
      '<div class="caret" style="position:absolute;left:0;top:140px;width:6px;height:10px;background:var(--color-accent)"></div>' +
      '</div>'
  },
  drawAt(ctx) {
    const s = ctx.slots || {}
    const lines = Array.isArray(s.lines) ? s.lines.slice(0, 6) : ['boot', 'load', 'ready']
    const rows = ctx.el.querySelectorAll('.ln')
    for (let i = 0; i < rows.length; i++) {
      const node = rows[i]
      if (i <= ctx.frameIndex) {
        node.textContent = '> ' + String(lines[i])
        node.style.color = 'var(--color-text)'
      }
    }
    const caret = ctx.el.querySelector('.caret')
    if (caret) caret.style.opacity = ctx.frameIndex % 2 === 0 ? '1' : '0'
  }
}
