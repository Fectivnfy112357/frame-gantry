// hud.type-line：逐字打出的一行（可带副标题）。可见字数只由 frameIndex 与 speed 决定。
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
    begin(el, c, [Math.round(F.w * 0.06), Math.round(F.h * 0.4), Math.round(F.w * 0.88), Math.round(F.h * 0.2)])
  },
  drawAt(ctx) {
    const OFS = Number((ctx.slots || {}).offset || 0)
    const F = frame(ctx.el)
    const q = begin(ctx.el, ctx, [
      Math.round(F.w * 0.06),
      Math.round(F.h * 0.4),
      Math.round(F.w * 0.88),
      Math.round(F.h * 0.2)
    ])
    const g = q.g
    const s = ctx.slots || {}
    const x = q.x
    const y = q.y
    const maxW = q.w
    const size = Number(s.size ?? Math.round(q.h * 0.5))
    const align = s.align === 'center' ? 'center' : s.align === 'right' ? 'right' : 'left'
    const tone =
      s.tone === 'accent' ? q.c.accent : s.tone === 'muted' ? q.c.muted : s.tone === 'surface' ? q.c.surface : q.c.text
    const chars = Array.from(String(s.text || ''))
    const speed = Number(s.speed ?? 1) > 0 ? Number(s.speed ?? 1) : 1
    const shown = Math.min(chars.length, Math.floor((ctx.frameIndex + OFS) * speed))
    g.font = size + 'px ' + q.fam
    g.textBaseline = 'top'
    const ax = align === 'center' ? x + maxW / 2 : align === 'right' ? x + maxW : x
    g.textAlign = align
    const visible = chars.slice(0, shown).join('')
    g.fillStyle = tone
    g.fillText(visible, ax, y)
    if ((ctx.frameIndex + OFS) % 8 < 5 && shown <= chars.length) {
      const measured = g.measureText(visible).width
      const cx = align === 'center' ? ax + measured / 2 : align === 'right' ? ax - measured : ax + measured
      g.fillStyle = q.c.accent
      g.fillRect(cx + 2, y, Math.max(2, Math.round(size * 0.42)), size)
    }
    if (s.sub) {
      const subSize = Math.max(10, Math.round(size * 0.42))
      g.font = subSize + 'px ' + q.fam
      g.fillStyle = q.c.muted
      g.fillText(String(s.sub), ax, y + size * 1.45)
    }
  }
}
