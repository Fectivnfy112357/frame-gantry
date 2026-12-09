// layout.form-card：表单卡片（字段行 + 焦点框 + 填写进度）——流程与录入类界面的通用物料。
// 焦点在字段间轮转、插入符在焦点行内平移、进度条按帧伸长；三者都是 frameIndex 的纯函数。
// 采样区在右上角 60x40：卡片宽度 236、居左 12，右边界 248 < 260。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const title = String(s.title || 'form')
    const fields = Math.max(1, Math.min(5, Number(s.fields) || 3))
    let rows = ''
    for (let i = 0; i < fields; i++) {
      rows +=
        '<div class="row" data-i="' +
        i +
        '" style="position:absolute;left:0;top:' +
        (26 + i * 34) +
        'px;width:236px;height:26px;border-color:var(--color-muted);border-style:solid;border-width:1px">' +
        '<div class="lab" style="position:absolute;left:8px;top:5px;color:var(--color-muted)">field ' +
        (i + 1) +
        '</div>' +
        '<div class="caret" data-c="' +
        i +
        '" style="position:absolute;top:5px;width:2px;height:14px;background:var(--color-accent)"></div>' +
        '</div>'
    }
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="card" style="position:absolute;left:12px;top:10px;width:236px;height:220px;font-family:var(--type-family-body)">' +
      '<div class="t" style="position:absolute;left:0;top:0;color:var(--color-text)">' +
      title +
      '</div>' +
      rows +
      '<div class="prog" style="position:absolute;left:0;top:196px;height:4px;background:var(--color-accent)"></div>' +
      '</div>'
  },

  drawAt(ctx) {
    const f = ctx.frameIndex
    const rows = ctx.el.querySelectorAll('.row')
    const focus = f % rows.length
    for (let i = 0; i < rows.length; i++) {
      rows[i].style.borderColor = i === focus ? 'var(--color-accent)' : 'var(--color-muted)'
      const caret = rows[i].querySelector('.caret')
      if (caret) {
        caret.style.opacity = i === focus ? '1' : '0'
        caret.style.left = 56 + (f % 12) * 12 + 'px'
      }
    }
    const prog = ctx.el.querySelector('.prog')
    if (prog) prog.style.width = ((f % 24) + 1) * 9 + 'px'
  }
}
