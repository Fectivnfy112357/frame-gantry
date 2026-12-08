// hud.status：顶部状态条 + 逐帧移动的状态点。
export default {
  mount(el, c) {
    const label = (c && c.slots && c.slots.label) || 'status'
    el.innerHTML =
      '<div class="bar" style="position:absolute;left:0;top:0;width:100%;height:30px;background:var(--color-surface)"></div>' +
      '<div class="dot" style="position:absolute;top:12px;width:6px;height:6px;background:var(--color-accent)"></div>' +
      '<div class="t" style="position:absolute;right:8px;top:6px;font-family:var(--type-family-body);color:var(--color-text)">' +
      label +
      '</div>'
  },
  drawAt(ctx) {
    ctx.fill('color.surface')
    const dot = ctx.el.querySelector('.dot')
    if (dot) dot.style.left = 10 + (ctx.frameIndex % 40) * 6 + 'px'
  }
}
