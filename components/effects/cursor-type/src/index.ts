// effect.cursor-type：光标与打字（逐字出字 + 方块光标）——文字类动效的通用件。
// 已出字数与光标可见性都由 frameIndex 算出：不累加、不读墙钟。
// 采样区在右上角 60x40：文字带压在 y<96、宽度 238，右边界 250 < 260。
export default {
  mount(el) {
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="line" style="position:absolute;left:12px;top:40px;width:238px;overflow:hidden;' +
      'font-family:var(--type-family-body);color:var(--color-text)">' +
      '<span class="out"></span>' +
      '<span class="caret" style="display:inline-block;width:9px;height:14px;vertical-align:middle;background:var(--color-accent)"></span>' +
      '</div>' +
      '<div class="meta" style="position:absolute;left:12px;top:66px;color:var(--color-muted);font-family:var(--type-family-body)">' +
      '</div>'
  },

  drawAt(ctx) {
    const s = ctx.slots || {}
    const text = String(s.text || 'typing on frame index')
    const f = ctx.frameIndex
    // 每帧多出一个字；走完一轮从头再来（循环点由内容长度决定，不是随机）
    const n = f % (text.length + 1)
    const out = ctx.el.querySelector('.out')
    if (out) out.textContent = text.slice(0, n)
    const caret = ctx.el.querySelector('.caret')
    if (caret) caret.style.opacity = f % 2 === 0 ? '1' : '0'
    const meta = ctx.el.querySelector('.meta')
    if (meta) meta.textContent = 'chars ' + n
  }
}
