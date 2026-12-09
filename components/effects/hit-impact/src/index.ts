// effect.hit-impact：打击特效（冲击环 + 放射火花 + 画面抖动）——批五「打击特效」那一档。
// 环半径、火花长度、抖动位移全是帧号的纯函数；抖动只作用于内容层，铺底不动。
const CYCLE = 16
const RAYS = 10

export default {
  mount(el) {
    let rays = ''
    for (let i = 0; i < RAYS; i++) {
      const a = (i / RAYS) * Math.PI * 2
      const x2 = 150 + Math.cos(a) * 60
      const y2 = 110 + Math.sin(a) * 60
      rays +=
        '<line class="ray" data-r="' +
        i +
        '" x1="150" y1="110" x2="' +
        x2 +
        '" y2="' +
        y2 +
        '"' +
        ' stroke-width="2" style="stroke:var(--color-accent)"></line>'
    }
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<svg class="hit" width="320" height="240" style="position:absolute;left:0;top:0">' +
      '<circle class="ring" data-r="0" cx="150" cy="110" r="8" fill="none" stroke-width="3" style="stroke:var(--color-accent)"></circle>' +
      '<circle class="ring" data-r="1" cx="150" cy="110" r="8" fill="none" stroke-width="2" style="stroke:var(--color-text)"></circle>' +
      rays +
      '</svg>'
  },

  drawAt(ctx) {
    const f = ctx.frameIndex
    const p = (f % CYCLE) / CYCLE
    const rings = ctx.el.querySelectorAll('.ring')
    for (let i = 0; i < rings.length; i++) {
      const phase = (p + i * 0.18) % 1
      rings[i].setAttribute('r', String(8 + phase * 84))
      rings[i].style.opacity = String(Math.max(0.08, 1 - phase))
    }
    const rays = ctx.el.querySelectorAll('.ray')
    for (let i = 0; i < rays.length; i++) {
      const a = (i / RAYS) * Math.PI * 2
      const reach = 26 + Math.abs(Math.sin(p * Math.PI * 2 + i * 0.6)) * 70
      rays[i].setAttribute('x2', String(150 + Math.cos(a) * reach))
      rays[i].setAttribute('y2', String(110 + Math.sin(a) * reach))
      rays[i].style.opacity = String(Math.max(0.1, 1 - p))
    }
    // 抖动：只动内容层（-3..3px），铺底与采样区不动
    const svg = ctx.el.querySelector('.hit')
    if (svg) svg.style.transform = 'translate(' + ((f % 5) - 2) + 'px,' + ((f % 3) - 1) + 'px)'
  }
}
