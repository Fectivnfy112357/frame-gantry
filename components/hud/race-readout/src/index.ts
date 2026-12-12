// hud.race-readout：竞速读数（速度 / 赛道进度 / 氮气）——批五「竞速读数」那一档。
// 三条读数都由帧号算出（速度是纯函数、进度条按帧伸长、氮气按帧消耗），没有跨帧状态。
export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('hud.race-readout requires the dom channel')
    const s = (opts && opts.slots) || {}
    const unit = String(s.unit || 'km/h')
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'panel',
          style: { x: 12, y: 14, w: 240, font: 'type.family.body' },
          children: [
            {
              id: 'speed',
              text: '0',
              style: { x: 0, y: 0, color: 'color.text', transform: 'scale(2.6)', transformOrigin: 'left top' }
            },
            { id: 'unit', text: unit, style: { x: 96, y: 22, color: 'color.muted' } },
            { id: 'track', style: { x: 0, y: 56, w: 240, h: 6, background: 'color.muted', opacity: 0.3 } },
            { id: 'prog', style: { x: 0, y: 56, w: 0, h: 6, background: 'color.accent' } },
            { id: 'lap', text: '', style: { x: 0, y: 70, color: 'color.muted' } },
            { id: 'nitro', style: { x: 0, y: 96, w: 120, h: 8, background: 'color.accent' } },
            { id: 'ntag', text: 'nitro', style: { x: 128, y: 92, color: 'color.text' } }
          ]
        }
      ]
    })
  },

  drawAt(ctx) {
    const dom = ctx.dom
    if (!dom) return
    const f = ctx.frameIndex
    const speed = 62 + ((f * 7) % 88)
    const lap = (f % 48) / 48
    const nitro = 100 - ((f * 3) % 100)
    const sp = dom.get('speed')
    if (sp) sp.set({ text: String(speed) })
    const prog = dom.get('prog')
    if (prog) prog.set({ w: Math.round(lap * 240) })
    const lapEl = dom.get('lap')
    if (lapEl) lapEl.set({ text: 'lap ' + (1 + (f % 3)) + ' - sector ' + (1 + Math.floor(lap * 3)) })
    const n = dom.get('nitro')
    if (n) n.set({ w: Math.round((nitro / 100) * 120) })
  }
}
