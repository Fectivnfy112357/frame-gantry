// 演示组件：每帧按 frameIndex 移动一条 bar（确定性，无跨帧状态）。
// 文字样式走主题令牌（font-family:var(--type-family-body)），不得写字面量：
// 两套主题的 type.family.body 不同（sans-serif vs serif），写死会让 light-editorial 下 G29 判字面量。
export default {
  mount(el) {
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="bar" style="position:absolute;left:0;top:150px;width:40px;height:24px;background:var(--color-accent)"></div>' +
      '<div class="t" style="position:absolute;left:12px;top:12px;color:var(--color-text);font-family:var(--type-family-body)">open</div>'
  },
  drawAt(ctx) {
    const bar = ctx.el.querySelector('.bar')
    // 取模保证长时间样片里相邻帧始终不同（240 帧样片用）
    if (bar) bar.style.left = (ctx.frameIndex % 80) * 4 + 'px'
  }
}
