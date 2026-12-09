// layout.chapter-card：章节卡（序号 + 标题 + 扫过的强调条）。
// 序号补零后由 transform:scale 放大（不写 font-size 字面量）。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const rawIndex = typeof s.index === 'number' ? Math.round(s.index) : 1
    const label = String(rawIndex < 10 ? '0' + rawIndex : rawIndex)
    const title = String(s.title || 'chapter')
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="card" style="position:absolute;left:16px;top:56px;width:220px;height:160px;overflow:hidden;font-family:var(--type-family-body)">' +
      '<div class="num" style="position:absolute;left:0;top:0;color:var(--color-accent);transform:scale(2.4);transform-origin:left top">' +
      label +
      '</div>' +
      '<div class="title" style="position:absolute;left:0;top:64px;width:220px;color:var(--color-text)">' +
      title +
      '</div>' +
      '<div class="bar" style="position:absolute;left:0;top:120px;height:2px;background:var(--color-accent)"></div>' +
      '</div>'
  },
  drawAt(ctx) {
    const bar = ctx.el.querySelector('.bar')
    // 强调条按帧扫过，宽度只由 frameIndex 推。
    if (bar) bar.style.width = 16 + (ctx.frameIndex % 24) * 8 + 'px'
  }
}
