// hud.title-slab：大字板。字号在 canvas 里按槽位给的像素高度画（CSS font-size 被 G29 禁写）。
// glitch > 0 时错位叠两层做分离效果，错位量由帧号推。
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
    const size = Number(s.size ?? Math.round(q.h * 0.3))
    const align = s.align === 'left' ? 'left' : s.align === 'right' ? 'right' : 'center'
    const tone =
      s.tone === 'accent' ? q.c.accent : s.tone === 'muted' ? q.c.muted : s.tone === 'surface' ? q.c.surface : q.c.text
    const ax = align === 'left' ? x : align === 'right' ? x + w : x + w / 2
    const baseline = y + size * 0.62
    g.textAlign = align
    g.textBaseline = 'middle'
    g.font = size + 'px ' + q.fam
    const glitch = Number(s.glitch ?? 0)
    if (glitch > 0) {
      const off = Math.round(Math.sin((ctx.frameIndex + OFS) * 0.9) * glitch)
      g.globalAlpha = 0.55
      g.fillStyle = q.c.accent
      g.fillText(String(s.text || ''), ax + off, baseline)
      g.globalAlpha = 0.35
      g.fillStyle = q.c.muted
      g.fillText(String(s.text || ''), ax - off, baseline)
      g.globalAlpha = 1
    }
    g.fillStyle = tone
    g.fillText(String(s.text || ''), ax, baseline)
    if (s.sub) {
      g.font = Math.max(10, Math.round(size * 0.24)) + 'px ' + q.fam
      g.fillStyle = q.c.muted
      g.fillText(String(s.sub), ax, baseline + size * 0.78)
    }
  }
}
