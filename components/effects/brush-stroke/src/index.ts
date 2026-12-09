// effect.brush-stroke：笔触（沿路径推进的笔刷笔画 + 笔头）——批五「笔触」那一档。
// 笔画进度 = 帧号 / 周期；笔头位置用 SVG 的 getPointAtLength 取路径上的点，
// 因此任意帧都能独立算出（不依赖上一帧画到哪）。
const CYCLE = 24
const PATH = 'M12 96 C 62 8, 118 118, 182 44 S 246 18, 292 62'

export default {
  mount(el) {
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<svg class="ink" width="300" height="130" style="position:absolute;left:8px;top:34px">' +
      '<path class="stroke" d="' +
      PATH +
      '" fill="none" stroke-width="7" stroke-linecap="round"' +
      ' stroke-dasharray="900 900" style="stroke:var(--color-accent)"></path>' +
      '<circle class="head" cx="12" cy="96" r="7" style="fill:var(--color-text)"></circle>' +
      '</svg>' +
      '<div class="meta" style="position:absolute;left:10px;top:184px;color:var(--color-muted);font-family:var(--type-family-body)"></div>'
  },

  drawAt(ctx) {
    const f = ctx.frameIndex
    const progress = (f % CYCLE) / CYCLE
    const path = ctx.el.querySelector('.stroke')
    const head = ctx.el.querySelector('.head')
    if (path) {
      const len = typeof path.getTotalLength === 'function' ? path.getTotalLength() : 600
      // 起笔到当前进度：dasharray 与 dashoffset 都按路径长度缩放，换路径不用改常量
      path.setAttribute('stroke-dasharray', String(len) + ' ' + String(len))
      path.setAttribute('stroke-dashoffset', String(len * (1 - progress)))
      if (head && typeof path.getPointAtLength === 'function') {
        const p = path.getPointAtLength(len * progress)
        head.setAttribute('cx', String(p.x))
        head.setAttribute('cy', String(p.y))
      }
    }
    const meta = ctx.el.querySelector('.meta')
    if (meta) meta.textContent = 'stroke ' + Math.round(progress * 100) + '%'
  }
}
