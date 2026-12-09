// SIL-01 的构造：drawAt 在 frameIndex >= 120 后什么都不画（源码级缺陷，不是 CSS 动画）。
// 上半 140px 是采样区（color.surface），下半是亮面板 —— 后者让「内容 → 黑」是一次
// 可被 cutThreshold 0.15 检出的切点，于是 G19 能证明「切点已声明且无额外候选」。
export default {
  mount(el) {
    el.innerHTML =
      '<div class="top" style="position:absolute;left:0;top:0;width:100%;height:140px;background:var(--color-surface)"></div>' +
      '<div class="bottom" style="position:absolute;left:0;top:140px;width:100%;height:100px;background:var(--color-text)"></div>'
  },
  drawAt(ctx) {
    const top = ctx.el.querySelector('.top')
    const bottom = ctx.el.querySelector('.bottom')
    const visible = ctx.frameIndex < 120
    if (top) top.style.display = visible ? '' : 'none'
    if (bottom) bottom.style.display = visible ? '' : 'none'
  }
}
