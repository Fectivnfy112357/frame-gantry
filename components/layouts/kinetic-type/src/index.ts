// layout.kinetic-type：逐字解码 / 逐字显示。
// 无跨帧状态：每个字符该显示什么只由 frameIndex、槽位与字符下标决定（乱序重放同帧同画面）。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const chars = Array.from(String(s.text || 'kinetic type'))
    const spans = chars.map(() => '<span></span>').join('')
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="line" style="position:absolute;left:16px;top:88px;width:220px;height:72px;overflow:hidden;font-family:var(--type-family-body);color:var(--color-text)">' +
      spans +
      '<span class="caret" style="display:inline-block;width:6px;height:10px;background:var(--color-accent)"></span>' +
      '</div>'
  },
  drawAt(ctx) {
    const s = ctx.slots || {}
    const chars = Array.from(String(s.text || 'kinetic type'))
    const mode = s.mode === 'reveal' ? 'reveal' : 'decode'
    const speed = typeof s.speed === 'number' ? s.speed : 2
    // 光标位置随帧前进；解码模式下未落定的字符用固定字符集轮流替换（确定性，不含随机源）。
    const cursor = Math.min(chars.length, ctx.frameIndex * speed)
    const glyphs = '#%&*+=?/<>0123456789ABCDEF'
    const spans = ctx.el.querySelectorAll('.line span:not(.caret)')
    for (let i = 0; i < spans.length; i++) {
      const node = spans[i]
      if (i < cursor) {
        node.textContent = chars[i]
        node.style.color = 'var(--color-text)'
      } else if (i === cursor && mode === 'decode') {
        node.textContent = glyphs[(i + ctx.frameIndex * 3) % glyphs.length]
        node.style.color = 'var(--color-accent)'
      } else if (mode === 'decode') {
        node.textContent = glyphs[(i * 7 + ctx.frameIndex) % glyphs.length]
        node.style.color = 'var(--color-muted)'
      } else {
        node.textContent = ''
      }
    }
    const caret = ctx.el.querySelector('.caret')
    if (caret) caret.style.opacity = ctx.frameIndex % 2 === 0 ? '1' : '0'
  }
}
