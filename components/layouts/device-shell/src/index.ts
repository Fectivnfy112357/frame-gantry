// layout.device-shell：设备外壳（机身 + 屏幕内容区 + 状态灯）——界面物料的容器那一类。
// 机位/倾角随帧号变化，全部是 transform 的纯函数；屏幕内容用几何常量排版。
// 采样区在右上角 60x40：机身宽度 128、居左 96，倾角最大 ±7°，右边界稳定在 x<232。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const label = String(s.label || 'device')
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="stage" style="position:absolute;left:96px;top:8px;width:128px;height:224px;perspective:520px">' +
      '<div class="shell" style="position:absolute;inset:0;background:var(--color-muted);opacity:0.85">' +
      '<div class="screen" style="position:absolute;left:5px;top:16px;width:118px;height:196px;background:var(--color-surface)">' +
      '<div class="notch" style="position:absolute;left:44px;top:5px;width:30px;height:5px;background:var(--color-muted)"></div>' +
      '<div class="lamp" style="position:absolute;left:78px;top:3px;width:5px;height:5px;background:var(--color-accent)"></div>' +
      '<div class="t" style="position:absolute;left:8px;top:22px;color:var(--color-text);font-family:var(--type-family-body)">' +
      label +
      '</div>' +
      '<div class="scan" style="position:absolute;left:0;width:118px;height:2px;background:var(--color-accent);opacity:0.45"></div>' +
      '</div>' +
      '<div class="home" style="position:absolute;left:44px;top:214px;width:40px;height:4px;background:var(--color-surface)"></div>' +
      '</div>' +
      '</div>'
  },

  drawAt(ctx) {
    const f = ctx.frameIndex
    const shell = ctx.el.querySelector('.shell')
    if (shell) {
      const tilt = -7 + (f % 14) * 1
      shell.style.transform = 'rotateY(' + tilt + 'deg)'
    }
    const scan = ctx.el.querySelector('.scan')
    if (scan) scan.style.top = 18 + (f % 40) * 4 + 'px'
    const lamp = ctx.el.querySelector('.lamp')
    if (lamp) lamp.style.opacity = f % 2 === 0 ? '1' : '0.25'
  }
}
