// hud.readout-panel：读数面板（标签 + 放大读数 + 逐帧移动的刻度高亮）。
// 读数来自槽位（不随时间跳动，避免「读数由帧号算出」的误读）；变化的是刻度高亮位。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const label = String(s.label || 'value')
    const value = typeof s.value === 'number' ? Math.round(s.value) : 128
    const ticks = []
    for (let i = 0; i < 12; i++) {
      ticks.push(
        '<div class="tick" style="position:absolute;left:' +
          i * 18 +
          'px;top:0;width:14px;height:6px;background:var(--color-muted)"></div>'
      )
    }
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="panel" style="position:absolute;left:16px;top:56px;width:220px;height:160px;overflow:hidden;font-family:var(--type-family-body)">' +
      '<div class="label" style="position:absolute;left:0;top:0;color:var(--color-muted);text-transform:uppercase">' +
      label +
      '</div>' +
      '<div class="value" style="position:absolute;left:0;top:24px;color:var(--color-accent);transform:scale(2.2);transform-origin:left top">' +
      String(value) +
      '</div>' +
      '<div class="ticks" style="position:absolute;left:0;top:104px;width:220px;height:6px">' +
      ticks.join('') +
      '</div>' +
      '</div>'
  },
  drawAt(ctx) {
    const ticks = ctx.el.querySelectorAll('.tick')
    const active = ctx.frameIndex % Math.max(1, ticks.length)
    for (let i = 0; i < ticks.length; i++) {
      ticks[i].style.background = i === active ? 'var(--color-accent)' : 'var(--color-muted)'
    }
  }
}
