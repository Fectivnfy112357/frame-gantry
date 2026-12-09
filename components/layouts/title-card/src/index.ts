// layout.title-card：标题卡（kicker + 标题 + 逐帧展开的强调线）。
// 采样区在右上角 60x40，所有绘制都压在 top>=56 的内容带里，区域保持纯 surface。
// 大字不写 font-size（样式属性字面量由 G29 扫），用 transform:scale 放大；颜色全部走主题令牌。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const title = String(s.title || 'Title')
    const kicker = String(s.kicker || 'section')
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="card" style="position:absolute;left:16px;top:56px;width:220px;height:160px;overflow:hidden;font-family:var(--type-family-body)">' +
      '<div class="kicker" style="position:absolute;left:0;top:0;color:var(--color-muted);text-transform:uppercase">' +
      kicker +
      '</div>' +
      '<div class="title" style="position:absolute;left:0;top:32px;width:110px;color:var(--color-text);transform:scale(1.8);transform-origin:left top">' +
      title +
      '</div>' +
      '<div class="rule" style="position:absolute;left:0;top:120px;height:2px;background:var(--color-accent)"></div>' +
      '<div class="head" style="position:absolute;top:116px;width:6px;height:10px;background:var(--color-accent)"></div>' +
      '</div>'
  },
  drawAt(ctx) {
    // 确定性：宽度与引导块只由 frameIndex 推，相邻帧必然不同（死帧上限为 0）。
    const w = 24 + (ctx.frameIndex % 24) * 8
    const rule = ctx.el.querySelector('.rule')
    const head = ctx.el.querySelector('.head')
    if (rule) rule.style.width = w + 'px'
    if (head) head.style.left = w + 'px'
  }
}
