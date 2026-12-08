// G3b 的真实构造：manifest 只声明 color.surface，绘制时却读了未声明的 color.accent。
export default {
  mount(el) { el.innerHTML = '<div class="bg" style="position:absolute;inset:0"></div>' },
  drawAt(ctx) {
    ctx.fill('color.accent')          // 越权读：不在 consumes 里
    const bg = ctx.el.querySelector('.bg')
    if (bg) bg.style.opacity = String(0.2 + (ctx.frameIndex % 5) * 0.1)
  },
}
