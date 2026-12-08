// effect.pulse：中心扩散环（半径受控，不进入右下采样区）。
export default {
  mount(el) {
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="ring" style="position:absolute;left:50%;top:50%;width:40px;height:40px;transform:translate(-50%,-50%);border:2px solid var(--color-accent)"></div>'
  },
  drawAt(ctx) {
    ctx.fill('color.surface')
    const ring = ctx.el.querySelector('.ring')
    if (!ring) return
    const s = 1 + (ctx.frameIndex % 20) / 10
    ring.style.transform = 'translate(-50%,-50%) scale(' + s + ')'
  }
}
