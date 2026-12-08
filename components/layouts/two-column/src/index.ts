// layout.two-column：左右分栏；分隔线逐帧移动（确定性，无跨帧状态）。
export default {
  mount(el) {
    el.innerHTML =
      '<div class="l" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="r" style="position:absolute;left:50%;top:0;width:50%;height:100%;background:var(--color-accent);opacity:0.25"></div>' +
      '<div class="d" style="position:absolute;top:0;width:2px;height:100%;background:var(--color-accent)"></div>'
  },
  drawAt(ctx) {
    ctx.fill('color.surface')
    const d = ctx.el.querySelector('.d')
    if (d) d.style.left = 150 + (ctx.frameIndex % 20) + 'px'
  }
}
