// layout.vertical-copy：竖排句（writing-mode: vertical-rl）；强调线按帧伸长。
// 竖排文本宽度约一行字高，放在内容带右侧，右上角采样区不与任何元素重叠。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const text = String(s.text || 'vertical copy')
    const toLeft = s.side === 'left'
    const colLeft = toLeft ? 32 : 272
    const ruleLeft = toLeft ? 16 : 256
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="rule" style="position:absolute;left:' +
      ruleLeft +
      'px;top:56px;width:2px;height:20px;background:var(--color-accent)"></div>' +
      '<div class="col" style="position:absolute;left:' +
      colLeft +
      'px;top:56px;height:160px;writing-mode:vertical-rl;color:var(--color-text);font-family:var(--type-family-body)">' +
      text +
      '</div>'
  },
  drawAt(ctx) {
    const rule = ctx.el.querySelector('.rule')
    // 20..180 px 之间按帧推进，4 帧内每帧高度都不同。
    if (rule) rule.style.height = 20 + (ctx.frameIndex % 20) * 8 + 'px'
  }
}
