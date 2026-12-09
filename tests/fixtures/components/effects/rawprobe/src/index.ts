// ctx.raw 探针：每帧调一次 raw，并让画面逐帧变化（避免 G18 死帧干扰）。
export default {
  mount(el) {
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="m" style="position:absolute;left:0;top:40px;width:8px;height:8px;background:var(--color-accent)"></div>'
  },
  drawAt(ctx) {
    ctx.fill('color.surface')
    ctx.raw('need raw canvas')
    const m = ctx.el.querySelector('.m')
    if (m) m.style.left = ctx.frameIndex * 8 + 'px'
  }
}
