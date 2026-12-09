// SIL-01-f：同样的「后段什么都不画」缺陷，但组件不声明采样区 → G20 看不见，只有 G18 能拦。
export default {
  mount(el) {
    el.innerHTML =
      '<div class="top" style="position:absolute;left:0;top:0;width:100%;height:140px;background:var(--color-surface)"></div>' +
      '<div class="bottom" style="position:absolute;left:0;top:140px;width:100%;height:100px;background:var(--color-text)"></div>'
  },
  drawAt(ctx) {
    const top = ctx.el.querySelector('.top')
    const bottom = ctx.el.querySelector('.bottom')
    const visible = ctx.frameIndex < 12
    if (top) top.style.display = visible ? '' : 'none'
    if (bottom) bottom.style.display = visible ? '' : 'none'
  }
}
