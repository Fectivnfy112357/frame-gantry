// dataviz.line-series：折线序列（按帧拉出折线 + 沿线移动的扫描块）。
// 折线用 SVG polyline，颜色走令牌；不写 stroke-width 字面量（默认线宽）。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const series = Array.isArray(s.series) ? s.series : [0.2, 0.6, 0.35, 0.8]
    void series
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="chart" style="position:absolute;left:16px;top:56px;width:220px;height:160px">' +
      '<svg width="220" height="160" viewBox="0 0 220 160" style="position:absolute;left:0;top:0">' +
      '<polyline class="line" fill="none" style="stroke:var(--color-accent)" points=""></polyline>' +
      '</svg>' +
      '<div class="scan" style="position:absolute;left:0;top:0;width:6px;height:6px;background:var(--color-accent)"></div>' +
      '</div>'
  },
  drawAt(ctx) {
    const s = ctx.slots || {}
    const series = Array.isArray(s.series) ? s.series : [0.2, 0.6, 0.35, 0.8]
    const n = Math.max(1, series.length)
    const reveal = Math.min(n, 2 + ctx.frameIndex)
    const pts = []
    for (let i = 0; i < reveal; i++) {
      const v = Number(series[i])
      const y = 150 - Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0)) * 140
      const x = n === 1 ? 0 : (i * 220) / (n - 1)
      pts.push(Math.round(x) + ',' + Math.round(y))
    }
    const line = ctx.el.querySelector('.line')
    if (line) line.setAttribute('points', pts.join(' '))
    const scan = ctx.el.querySelector('.scan')
    if (scan && pts.length > 0) {
      // 扫描块沿已拉出的折线移动，折线长满后仍逐帧换点（相邻帧不会相同）。
      const idx = ctx.frameIndex % pts.length
      const p = pts[idx].split(',')
      scan.style.left = p[0] + 'px'
      scan.style.top = p[1] + 'px'
    }
  }
}
