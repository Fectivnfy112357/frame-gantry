// hud.panel-frame：素框。1px 边框 + 四角刻线 + 左上标签 + 右上 tag + 沿上边推进的扫描块。
// 只画框，不铺底：铺底由 hud.scene-bg 负责。
function ink(el, ctx, name) {
  if (ctx && typeof ctx.style === 'function') ctx.style(name)
  const v = getComputedStyle(el)
    .getPropertyValue('--' + name.replace(/[^A-Za-z0-9_-]/g, '-'))
    .trim()
  return v || 'transparent'
}

// 画布按矩形裁剪并平移到原点：1080p 下「一层一张全帧画布」是 8.3MB，
// 一拍三四层、几十拍就会把显存/内存吃光。矩形尺寸由槽位给，组件只画自己那格。
function begin(el, ctx, d) {
  const s = (ctx && ctx.slots) || {}
  const x = Math.round(Number(s.x ?? d[0]))
  const y = Math.round(Number(s.y ?? d[1]))
  const w = Math.max(1, Math.round(Number(s.w ?? d[2])))
  const h = Math.max(1, Math.round(Number(s.h ?? d[3])))
  const st = el.__cv || (el.__cv = {})
  if (!st.cv) {
    const cv = document.createElement('canvas')
    cv.style.display = 'block'
    cv.style.position = 'absolute'
    el.appendChild(cv)
    st.cv = cv
    st.g = cv.getContext('2d')
    st.fam = getComputedStyle(el).getPropertyValue('--type-family-body').trim() || 'sans-serif'
  }
  if (st.cv.width !== w || st.cv.height !== h) {
    st.cv.width = w
    st.cv.height = h
    st.cv.style.width = w + 'px'
    st.cv.style.height = h + 'px'
  }
  st.cv.style.left = x + 'px'
  st.cv.style.top = y + 'px'
  st.g.setTransform(1, 0, 0, 1, -x, -y)
  st.g.clearRect(x, y, w, h)
  st.c = {
    surface: ink(el, ctx, 'color.surface'),
    text: ink(el, ctx, 'color.text'),
    accent: ink(el, ctx, 'color.accent'),
    muted: ink(el, ctx, 'color.muted')
  }
  return { g: st.g, x: x, y: y, w: w, h: h, c: st.c, fam: st.fam }
}

function frame(el) {
  return { w: el.clientWidth || 1920, h: el.clientHeight || 1080 }
}

export default {
  mount(el, c) {
    const F = frame(el)
    begin(el, c, [0, 0, F.w, F.h])
  },
  drawAt(ctx) {
    const OFS = Number((ctx.slots || {}).offset || 0)
    const F = frame(ctx.el)
    const q = begin(ctx.el, ctx, [0, 0, F.w, F.h])
    const g = q.g
    const x = q.x
    const y = q.y
    const w = q.w
    const h = q.h
    const s = ctx.slots || {}
    const tone = s.tone === 'accent' ? q.c.accent : s.tone === 'text' ? q.c.text : q.c.muted
    g.strokeStyle = tone
    g.globalAlpha = 0.55
    g.lineWidth = 1
    g.strokeRect(x + 0.5, y + 0.5, w, h)
    g.globalAlpha = 1
    const t = Math.max(8, Math.round(Math.min(w, h) * 0.06))
    g.strokeStyle = q.c.accent
    g.lineWidth = 2
    const corners = [
      [x, y, 1, 1],
      [x + w, y, -1, 1],
      [x, y + h, 1, -1],
      [x + w, y + h, -1, -1]
    ]
    for (const cc of corners) {
      const cx = cc[0]
      const cy = cc[1]
      const sx = cc[2]
      const sy = cc[3]
      g.beginPath()
      g.moveTo(cx + sx * t, cy + 0.5 * sy)
      g.lineTo(cx + 0.5 * sx, cy + 0.5 * sy)
      g.lineTo(cx + 0.5 * sx, cy + sy * t)
      g.stroke()
    }
    const px = Math.max(9, Math.round(Math.min(w * 0.03, 18)))
    g.font = px + 'px ' + q.fam
    g.textBaseline = 'top'
    g.textAlign = 'left'
    if (s.label) {
      g.fillStyle = tone
      g.fillText(String(s.label).toUpperCase(), x + px, y + Math.round(px * 0.7))
    }
    if (s.tag) {
      g.font = Math.max(9, Math.round(Math.min(w * 0.024, 14))) + 'px ' + q.fam
      g.textAlign = 'right'
      g.fillStyle = q.c.muted
      g.fillText(String(s.tag), x + w - px, y + Math.round(px * 0.8))
    }
    if (s.index !== undefined && s.index !== null) {
      g.font = Math.max(9, Math.round(Math.min(w * 0.024, 14))) + 'px ' + q.fam
      g.textAlign = 'left'
      g.textBaseline = 'bottom'
      g.fillStyle = q.c.accent
      g.fillText(String(s.index), x + px, y + h - Math.round(px * 0.6))
    }
    const seg = Math.max(24, Math.round(w * 0.12))
    const pos = x + Math.round(((ctx.frameIndex + OFS) * 9) % Math.max(1, w - seg))
    g.fillStyle = q.c.accent
    g.globalAlpha = 0.9
    g.fillRect(pos, y - 1, seg, 2)
    g.globalAlpha = 1
  }
}
