// hud.bar-set：条形序列。横/竖两种排布；值标签与轴标签来自槽位，高亮条逐帧移动。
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
    const raw = Array.isArray(s.series) ? s.series : [0.4, 0.7, 0.55, 0.9]
    const vals = raw.map((v) => Math.max(0, Number(v) || 0))
    const labels = String(s.labels || '')
      .split(',')
      .map((v) => v.trim())
    const max = Math.max.apply(null, vals.concat([0.0001]))
    const tone = s.tone === 'text' ? q.c.text : s.tone === 'muted' ? q.c.muted : q.c.accent
    const px = Math.max(9, Math.round(Math.min(h * 0.06, w * 0.02)))
    g.font = px + 'px ' + q.fam
    g.textBaseline = 'middle'
    if (s.title) {
      g.textAlign = 'left'
      g.fillStyle = q.c.muted
      g.font = Math.max(10, Math.round(px * 1.1)) + 'px ' + q.fam
      g.fillText(String(s.title), x, y + px * 0.6)
      g.font = px + 'px ' + q.fam
    }
    const top = y + (s.title ? px * 2.2 : 0)
    const availH = h - (top - y)
    if (s.mode === 'vertical') {
      const bw = (w / vals.length) * 0.62
      const gap = w / vals.length
      for (let i = 0; i < vals.length; i++) {
        const bh = Math.max(1, (vals[i] / max) * (availH - px * 2))
        const bx = x + i * gap + (gap - bw) / 2
        const hot = i === (ctx.frameIndex + OFS) % vals.length
        g.globalAlpha = hot ? 1 : 0.62
        g.fillStyle = hot ? q.c.accent : tone
        g.fillRect(bx, y + h - bh, bw, bh)
        g.globalAlpha = 1
        g.fillStyle = q.c.muted
        g.textAlign = 'center'
        g.fillText(labels[i] || String(i + 1), bx + bw / 2, y + h - 4)
      }
    } else {
      const rowH = availH / vals.length
      const barMax = w * 0.66
      for (let i = 0; i < vals.length; i++) {
        const by = top + i * rowH + rowH * 0.18
        const bh = Math.max(2, rowH * 0.46)
        const bw = Math.max(2, (vals[i] / max) * barMax)
        const hot = i === (ctx.frameIndex + OFS) % vals.length
        g.globalAlpha = hot ? 1 : 0.55
        g.fillStyle = hot ? q.c.accent : tone
        g.fillRect(x + barMax * 0.28, by, bw, bh)
        g.globalAlpha = 1
        g.fillStyle = q.c.text
        g.textAlign = 'right'
        g.fillText(labels[i] || String(i + 1), x + barMax * 0.24, by + bh / 2)
        g.fillStyle = hot ? q.c.accent : q.c.muted
        g.textAlign = 'left'
        g.fillText(String(Math.round(vals[i] * 100)), x + barMax * 0.28 + bw + 8, by + bh / 2)
      }
    }
  }
}
