// layout.file-card：文件卡（文件图标 + 名称 + 体积 + 传输进度）——清单/交付物类界面的通用物料。
// 进度条宽度、掠光线位置、图标折角高亮都由帧号算出。
// 采样区在右上角 60x40：卡片宽度 236、居左 12，右边界 248 < 260。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const name = String(s.name || 'untitled.txt')
    const size = String(s.size || '0 kB')
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="card" style="position:absolute;left:12px;top:46px;width:236px;height:118px;font-family:var(--type-family-body);' +
      'border-color:var(--color-muted);border-style:solid;border-width:1px">' +
      '<svg class="icon" width="34" height="42" style="position:absolute;left:12px;top:14px">' +
      '<path d="M2 2 h20 l10 10 v28 h-30 z" style="fill:var(--color-muted);opacity:0.25"></path>' +
      '<path d="M22 2 l10 10 h-10 z" style="fill:var(--color-accent)"></path>' +
      '</svg>' +
      '<div class="name" style="position:absolute;left:58px;top:16px;width:164px;color:var(--color-text);overflow:hidden">' +
      name +
      '</div>' +
      '<div class="size" style="position:absolute;left:58px;top:38px;color:var(--color-muted)">' +
      size +
      '</div>' +
      '<div class="track" style="position:absolute;left:58px;top:62px;width:164px;height:5px;background:var(--color-muted);opacity:0.3"></div>' +
      '<div class="prog" style="position:absolute;left:58px;top:62px;height:5px;background:var(--color-accent)"></div>' +
      '<div class="shine" style="position:absolute;left:12px;top:0;width:2px;height:42px;background:var(--color-accent);opacity:0.5"></div>' +
      '</div>'
  },

  drawAt(ctx) {
    const f = ctx.frameIndex
    const prog = ctx.el.querySelector('.prog')
    if (prog) prog.style.width = ((f % 30) + 1) * 5 + 'px'
    const shine = ctx.el.querySelector('.shine')
    if (shine) shine.style.left = 14 + (f % 30) * 5 + 'px'
    const name = ctx.el.querySelector('.name')
    if (name) name.style.opacity = f % 12 < 9 ? '1' : '0.7'
  }
}
