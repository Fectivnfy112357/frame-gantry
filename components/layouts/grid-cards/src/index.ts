// layout.grid-cards：2x2 卡片网格；高亮格逐帧切换。
export default {
  mount(el) {
    const cells = []
    for (let i = 0; i < 4; i++) {
      const x = (i % 2) * 50,
        y = Math.floor(i / 2) * 50
      cells.push(
        '<div class="c" data-i="' +
          i +
          '" style="position:absolute;left:' +
          x +
          '%;top:' +
          y +
          '%;width:50%;height:50%;box-sizing:border-box;border:1px solid var(--color-text);background:var(--color-surface)"></div>'
      )
    }
    el.innerHTML = cells.join('')
  },
  drawAt(ctx) {
    ctx.fill('color.surface')
    const cells = ctx.el.querySelectorAll('.c')
    for (let i = 0; i < cells.length; i++) {
      cells[i].style.opacity = i === ctx.frameIndex % 4 ? '0.85' : '0.55'
    }
  }
}
