// hud.race-readout：竞速读数（速度 / 赛道进度 / 氮气）——批五「竞速读数」那一档。
// 三条读数都由帧号算出（速度是纯函数、进度条按帧伸长、氮气按帧消耗），没有跨帧状态。
export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const unit = String(s.unit || 'km/h')
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<div class="panel" style="position:absolute;left:12px;top:14px;width:240px;font-family:var(--type-family-body)">' +
      '<div class="speed" style="position:absolute;left:0;top:0;color:var(--color-text);transform:scale(2.6);transform-origin:left top">0</div>' +
      '<div class="unit" style="position:absolute;left:96px;top:22px;color:var(--color-muted)">' +
      unit +
      '</div>' +
      '<div class="track" style="position:absolute;left:0;top:56px;width:240px;height:6px;background:var(--color-muted);opacity:0.3"></div>' +
      '<div class="prog" style="position:absolute;left:0;top:56px;height:6px;background:var(--color-accent)"></div>' +
      '<div class="lap" style="position:absolute;left:0;top:70px;color:var(--color-muted)"></div>' +
      '<div class="nitro" style="position:absolute;left:0;top:96px;width:120px;height:8px;background:var(--color-accent)"></div>' +
      '<div class="ntag" style="position:absolute;left:128px;top:92px;color:var(--color-text)">nitro</div>' +
      '</div>'
  },

  drawAt(ctx) {
    const f = ctx.frameIndex
    const speed = 62 + ((f * 7) % 88)
    const lap = (f % 48) / 48
    const nitro = 100 - ((f * 3) % 100)
    const sp = ctx.el.querySelector('.speed')
    if (sp) sp.textContent = String(speed)
    const prog = ctx.el.querySelector('.prog')
    if (prog) prog.style.width = Math.round(lap * 240) + 'px'
    const lapEl = ctx.el.querySelector('.lap')
    if (lapEl) lapEl.textContent = 'lap ' + (1 + (f % 3)) + ' - sector ' + (1 + Math.floor(lap * 3))
    const n = ctx.el.querySelector('.nitro')
    if (n) n.style.width = Math.round((nitro / 100) * 120) + 'px'
  }
}
