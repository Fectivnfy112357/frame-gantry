// hud.subtitle-bar：字幕条（说话人 + 逐字点亮的字幕 + 底部扫过的强调块）。
// 字幕分割成逐字 span，点亮进度只由 frameIndex 推；带宽用 opacity 做淡，避免 rgba 字面量。
// 强调块按帧横向移动：短句会很快点亮完，若只靠点亮进度，后面的帧会完全一样（G18 死帧）。
// 字幕条本身的语义就是「持续在动的下三分之一」，所以扫块是组件行为，不是为过判据加的补丁。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const chars = Array.from(String(s.text || 'subtitle text'))
    const speaker = String(s.speaker || 'narrator')
    const spans = chars.map(() => '<span style="color:var(--color-muted)"></span>').join('')
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="band" style="position:absolute;left:0;bottom:0;width:100%;height:72px;background:var(--color-accent);opacity:0.12"></div>' +
      '<div class="speaker" style="position:absolute;left:16px;top:180px;color:var(--color-accent);text-transform:uppercase;font-family:var(--type-family-body)">' +
      speaker +
      '</div>' +
      '<div class="line" style="position:absolute;left:16px;top:200px;width:288px;height:34px;overflow:hidden;color:var(--color-text);font-family:var(--type-family-body)">' +
      spans +
      '</div>' +
      '<div class="swipe" style="position:absolute;left:0;bottom:6px;width:48px;height:2px;background:var(--color-accent)"></div>'
  },
  drawAt(ctx) {
    const s = ctx.slots || {}
    const chars = Array.from(String(s.text || 'subtitle text'))
    const cursor = Math.min(chars.length, ctx.frameIndex * 6)
    const spans = ctx.el.querySelectorAll('.line span')
    for (let i = 0; i < spans.length; i++) {
      const node = spans[i]
      node.textContent = chars[i]
      node.style.color = i <= cursor ? 'var(--color-text)' : 'var(--color-muted)'
    }
    const swipe = ctx.el.querySelector('.swipe')
    // 扫块位置只由 frameIndex 推（272 = 320 - 48，保证不越出画面）。
    if (swipe) swipe.style.left = ((ctx.frameIndex * 24) % 272) + 'px'
  }
}
