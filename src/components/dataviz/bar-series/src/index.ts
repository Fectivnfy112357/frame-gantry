// dataviz.bar-series：柱状序列；扫描高亮逐帧移动。
export default {
  mount(el, c) {
    const series = Array.isArray(c && c.slots && c.slots.series) ? c.slots.series : [0.4, 0.7, 0.5, 0.9]
    const bars = series.map(function (v, i) {
      const w = 100 / series.length
      return (
        '<div class="b" data-i="' +
        i +
        '" style="position:absolute;left:' +
        i * w +
        '%;bottom:0;width:' +
        w * 0.8 +
        '%;height:' +
        Math.round(Number(v) * 80) +
        '%;background:var(--color-accent)"></div>'
      )
    })
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' + bars.join('')
  },
  drawAt(ctx) {
    ctx.fill('color.surface')
    const bs = ctx.el.querySelectorAll('.b')
    for (let i = 0; i < bs.length; i++) bs[i].style.opacity = i === ctx.frameIndex % bs.length ? '1' : '0.6'
  }
}
