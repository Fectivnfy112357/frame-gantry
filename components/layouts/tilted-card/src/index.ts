// layout.tilted-card：倾斜卡片（透视 + 双侧倾角 + 掠光）——界面物料里「摆出来的卡片」那一类。
// 倾角是 frameIndex 的纯函数，因此任意帧可 seek；掠光位置同样按帧推进。
// 采样区在右上角 60x40：卡面 190x150、居左 30，倾角 ±13° 时右边界仍在 x<250。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const title = String(s.title || 'tilted')
    const subtitle = String(s.subtitle || 'perspective card')
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="stage" style="position:absolute;left:30px;top:40px;width:190px;height:150px;perspective:600px">' +
      '<div class="card" style="position:absolute;inset:0;background:var(--color-surface);overflow:hidden;' +
      'border-color:var(--color-muted);border-style:solid;border-width:1px;font-family:var(--type-family-body)">' +
      '<div class="t" style="position:absolute;left:14px;top:18px;color:var(--color-text)">' +
      title +
      '</div>' +
      '<div class="s" style="position:absolute;left:14px;top:44px;width:150px;color:var(--color-muted);opacity:0.85">' +
      subtitle +
      '</div>' +
      '<div class="rule" style="position:absolute;left:14px;top:78px;height:2px;background:var(--color-accent)"></div>' +
      '<div class="gloss" style="position:absolute;top:0;width:18px;height:150px;background:var(--color-muted);opacity:0.22"></div>' +
      '</div>' +
      '</div>'
  },

  drawAt(ctx) {
    const f = ctx.frameIndex
    const card = ctx.el.querySelector('.card')
    if (card) {
      const ry = -13 + (f % 14) * 2
      const rx = 6 - (f % 9)
      card.style.transform = 'rotateY(' + ry + 'deg) rotateX(' + rx + 'deg)'
    }
    const gloss = ctx.el.querySelector('.gloss')
    if (gloss) gloss.style.left = -18 + (f % 20) * 11 + 'px'
    const rule = ctx.el.querySelector('.rule')
    if (rule) rule.style.width = 20 + (f % 16) * 8 + 'px'
  }
}
