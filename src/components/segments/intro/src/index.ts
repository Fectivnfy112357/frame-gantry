// segment.intro：片头段（标题 + 逐帧推进的下划线）。
// 注意：ctx.text 会写 el.textContent，把子节点一起清掉；因此标题在 mount 里用子节点写，
// drawAt 只推动下划线宽度（这也是 G20 采样区能保持 solid 的原因）。
export default {
  mount(el, c) {
    const title = (c && c.slots && c.slots.title) || 'intro'
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="t" style="position:absolute;left:16px;top:60px;font-family:var(--type-family-body);color:var(--color-text)">' +
      title +
      '</div>' +
      '<div class="u" style="position:absolute;left:16px;top:120px;height:2px;background:var(--color-accent)"></div>'
  },
  drawAt(ctx) {
    const u = ctx.el.querySelector('.u')
    if (u) u.style.width = 20 + (ctx.frameIndex % 24) * 8 + 'px'
  }
}
