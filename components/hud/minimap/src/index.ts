// hud.minimap：小地图（赛道线 + 本车点 + 对手点）——批五「小地图」那一档。
// 本车沿赛道走一圈：位置由 getPointAtLength(进度) 给出，进度只取帧号；
// 对手点落后固定相位，同样是帧号的纯函数。
const CYCLE = 60
const TRACK =
  'M24 108 L 84 108 C 110 108, 116 66, 96 52 L 52 40 C 28 34, 26 66, 44 74 L 148 96 C 176 104, 186 62, 158 48'

export default {
  mount(el, c) {
    const s = (c && c.slots) || {}
    const label = String(s.label || 'track')
    el.innerHTML =
      '<div class="bg" style="position:absolute;inset:0;background:var(--color-surface)"></div>' +
      '<svg class="map" width="200" height="130" style="position:absolute;left:14px;top:40px">' +
      '<path class="track" d="' +
      TRACK +
      '" fill="none" stroke-width="5" style="stroke:var(--color-muted);opacity:0.45"></path>' +
      '<path class="drawn" d="' +
      TRACK +
      '" fill="none" stroke-width="5" stroke-dasharray="600 600" style="stroke:var(--color-accent)"></path>' +
      '<circle class="me" cx="24" cy="108" r="4" style="fill:var(--color-text)"></circle>' +
      '<circle class="rival" cx="24" cy="108" r="3" style="fill:var(--color-accent)"></circle>' +
      '</svg>' +
      '<div class="t" style="position:absolute;left:16px;top:16px;color:var(--color-text);font-family:var(--type-family-body)">' +
      label +
      '</div>'
  },

  drawAt(ctx) {
    const f = ctx.frameIndex
    const track = ctx.el.querySelector('.track')
    const drawn = ctx.el.querySelector('.drawn')
    const me = ctx.el.querySelector('.me')
    const rival = ctx.el.querySelector('.rival')
    if (!track || typeof track.getTotalLength !== 'function') return
    const len = track.getTotalLength()
    const progress = (f % CYCLE) / CYCLE
    if (drawn) {
      drawn.setAttribute('stroke-dasharray', String(len) + ' ' + String(len))
      drawn.setAttribute('stroke-dashoffset', String(len * (1 - progress)))
    }
    if (typeof track.getPointAtLength === 'function') {
      const p = track.getPointAtLength(len * progress)
      if (me) {
        me.setAttribute('cx', String(p.x))
        me.setAttribute('cy', String(p.y))
      }
      const q = track.getPointAtLength(len * Math.max(0, progress - 0.08))
      if (rival) {
        rival.setAttribute('cx', String(q.x))
        rival.setAttribute('cy', String(q.y))
      }
    }
  }
}
