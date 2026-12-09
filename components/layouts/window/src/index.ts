// layout.window：窗口（标题栏 + 内容区 + 滚动条）——界面物料里最基础的一枚。
// 采样区在右上角 60x40：窗口压在下半部（top>=48）且宽度 220，区域保持纯 surface。
// 外观全部走主题令牌（背景/文字/弱化色/强调色/字体族）；尺寸与位置是几何常量，不是外观数值。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const title = String(s.title || 'untitled')
    const status = String(s.status || 'ready')
    const rows = ['alpha', 'beta', 'gamma', 'delta']
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="win" style="position:absolute;left:16px;top:48px;width:220px;height:168px;overflow:hidden;' +
      'font-family:var(--type-family-body);border-color:var(--color-muted);border-style:solid;border-width:1px">' +
      '<div class="bar" style="position:absolute;left:0;top:0;width:220px;height:20px;border-color:var(--color-muted);' +
      'border-style:solid;border-width:0 0 1px">' +
      '<div class="t" style="position:absolute;left:8px;top:2px;color:var(--color-text)">' +
      title +
      '</div>' +
      '<div class="st" style="position:absolute;right:48px;top:2px;color:var(--color-muted)">' +
      status +
      '</div>' +
      '</div>' +
      '<div class="body" style="position:absolute;left:0;top:20px;width:220px;height:148px;overflow:hidden">' +
      rows
        .map(function (r, i) {
          return (
            '<div class="row" data-row="' +
            i +
            '" style="position:absolute;left:10px;top:' +
            (10 + i * 30) +
            'px;color:var(--color-text);opacity:0.55">' +
            r +
            '</div>'
          )
        })
        .join('') +
      '</div>' +
      '<div class="scan" style="position:absolute;left:0;width:220px;height:2px;background:var(--color-accent);opacity:0.5"></div>' +
      '<div class="thumb" style="position:absolute;right:0;top:20px;width:4px;background:var(--color-accent)"></div>' +
      '</div>'
  },

  drawAt(ctx) {
    // 三条随帧变化的量都由 frameIndex 直接算出：不保留跨帧累加状态（DET-008）。
    const f = ctx.frameIndex
    const scan = ctx.el.querySelector('.scan')
    if (scan) scan.style.top = 24 + (f % 36) * 4 + 'px'
    const thumb = ctx.el.querySelector('.thumb')
    if (thumb) {
      thumb.style.height = 24 + (f % 4) * 6 + 'px'
      thumb.style.top = 20 + (f % 36) * 3 + 'px'
    }
    // 状态行每 6 帧轮到下一行点亮：换的是 opacity，不动布局。
    const active = f % 4
    const rows = ctx.el.querySelectorAll('.row')
    for (let i = 0; i < rows.length; i++) rows[i].style.opacity = i === active ? '1' : '0.45'
  }
}
