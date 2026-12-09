// layout.chat-panel：聊天面板（顶栏 + 消息气泡 + 输入框 + 打字指示）——对话与流程表达的通用物料。
// 第 i 条气泡在 frameIndex >= i*2 时出现；打字指示的三个点在输入框内逐帧平移。
// 采样区在右上角 60x40：面板宽度 236、居左 12，右边界 248 < 260。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const sender = String(s.sender || 'guest')
    const message = String(s.message || 'hello')
    const lines = [sender, message, 'ack']
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="panel" style="position:absolute;left:12px;top:10px;width:236px;height:220px;font-family:var(--type-family-body)">' +
      '<div class="head" style="position:absolute;left:0;top:0;width:236px;height:22px;color:var(--color-text);opacity:0.8">' +
      sender +
      '</div>' +
      lines
        .map(function (text, i) {
          const w = i === 1 ? 150 : 110
          return (
            '<div class="bubble" data-i="' +
            i +
            '" style="position:absolute;left:' +
            (i === 1 ? 40 : 0) +
            'px;top:' +
            (30 + i * 40) +
            'px;width:' +
            w +
            'px;height:28px;border-color:var(--color-muted);border-style:solid;' +
            'border-width:1px;color:var(--color-text)">' +
            '<div style="position:absolute;left:6px;top:4px">' +
            text +
            '</div>' +
            '</div>'
          )
        })
        .join('') +
      '<div class="typing" style="position:absolute;left:0;top:186px;width:236px;height:24px;border-color:var(--color-muted);border-style:solid;border-width:1px">' +
      '<div class="d" data-d="0" style="position:absolute;top:9px;width:4px;height:4px;background:var(--color-accent)"></div>' +
      '<div class="d" data-d="1" style="position:absolute;top:9px;width:4px;height:4px;background:var(--color-accent)"></div>' +
      '<div class="d" data-d="2" style="position:absolute;top:9px;width:4px;height:4px;background:var(--color-accent)"></div>' +
      '</div>' +
      '</div>'
  },

  drawAt(ctx) {
    const f = ctx.frameIndex
    const bubbles = ctx.el.querySelectorAll('.bubble')
    for (let i = 0; i < bubbles.length; i++) bubbles[i].style.opacity = f >= i * 2 ? '1' : '0.12'
    // 打字指示：三个点的水平位置由帧号推进（相邻帧必然不同）
    const dots = ctx.el.querySelectorAll('.d')
    for (let i = 0; i < dots.length; i++) dots[i].style.left = 8 + ((f * 6 + i * 10) % 36) + 'px'
  }
}
