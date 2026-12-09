// hud.readout-rail：读数栏。每行「键|值」，逐帧高亮一行；行内容来自槽位。
function ink(el, ctx, name) {
  if (ctx && typeof ctx.style === 'function') ctx.style(name)
  const v = getComputedStyle(el)
    .getPropertyValue('--' + name.replace(/[^A-Za-z0-9_-]/g, '-'))
    .trim()
  return v || 'transparent'
}

// 画布按矩形裁剪并平移到原点：1080p 下一层全帧画布就是 8.3MB，逐拍叠层会把内存吃光。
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
    const s = ctx.slots || {}
    const x = q.x
    const y = q.y
    const w = q.w
    const h = q.h
    const px = Math.max(9, Math.round(Math.min(h * 0.09, w * 0.026)))
    g.font = px + 'px ' + q.fam
    g.textBaseline = 'top'
    let top = y
    if (s.title) {
      g.fillStyle = q.c.accent
      g.textAlign = 'left'
      g.fillText(String(s.title).toUpperCase(), x, top)
      top += px * 2.1
    }
    const rows = Array.isArray(s.rows) ? s.rows : []
    const rowH = Math.max(px * 1.7, (y + h - top) / Math.max(1, rows.length))
    const hot = (ctx.frameIndex + OFS) % Math.max(1, rows.length)
    for (let i = 0; i < rows.length; i++) {
      const ry = top + i * rowH
      if (i === hot) {
        g.fillStyle = q.c.accent
        g.globalAlpha = 0.14
        g.fillRect(x, ry - rowH * 0.16, w, rowH * 0.92)
        g.globalAlpha = 1
      }
      const parts = String(rows[i]).split('|')
      g.fillStyle = i === hot ? q.c.text : q.c.muted
      g.textAlign = 'left'
      g.fillText(parts[0] || '', x, ry)
      if (parts[1]) {
        g.textAlign = 'right'
        g.fillStyle = i === hot ? q.c.accent : q.c.muted
        g.fillText(parts[1], x + w, ry)
      }
    }
  }
}
