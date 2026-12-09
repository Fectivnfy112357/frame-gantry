// hud.beat-slate：拍点标记。底部一条细带，线宽随拍内进度推进。
// 它同时承担两件事：① 在时间线上声明「这一拍从哪一帧硬切」；② 保证每一拍都有逐帧变化的元素。
function ink(el, ctx, name) {
  if (ctx && typeof ctx.style === 'function') ctx.style(name)
  const v = getComputedStyle(el)
    .getPropertyValue('--' + name.replace(/[^A-Za-z0-9_-]/g, '-'))
    .trim()
  return v || 'transparent'
}

// 画布按矩形裁剪并平移到原点：1080p 下一层全帧画布就是 8.3MB，逐拍叠层会把内存吃光。
// 矩形由槽位给，组件只画自己那格；点在矩形外的东西一律不落像素。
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
    begin(el, c, [0, F.h - 24, F.w, 24])
  },
  drawAt(ctx) {
    const OFS = Number((ctx.slots || {}).offset || 0)
    const F = frame(ctx.el)
    const s = ctx.slots || {}
    const bandH = s.title ? 96 : 24
    const q = begin(ctx.el, ctx, [0, F.h - bandH, F.w, bandH])
    const g = q.g
    const beats = Number(s.beats) > 0 ? Number(s.beats) : 0
    const span = beats > 0 ? Math.max(1, Math.round(ctx.fps * 4)) : Math.max(1, ctx.frameIndex + OFS + 1)
    const p = Math.min(1, (ctx.frameIndex + OFS + 1) / span)
    g.fillStyle = q.c.accent
    g.globalAlpha = 0.75
    g.fillRect(q.x, q.y + q.h - 2, Math.round(q.w * p), 1)
    g.globalAlpha = 1
    if (s.title) {
      g.fillStyle = q.c.accent
      g.font = Math.round(q.h * 0.34) + 'px ' + q.fam
      g.textAlign = 'left'
      g.textBaseline = 'middle'
      g.fillText(String(s.title), q.x + 40, q.y + q.h * 0.42)
    }
    if (s.label) {
      g.fillStyle = q.c.muted
      g.font = Math.max(9, Math.round(q.h * (s.title ? 0.16 : 0.5))) + 'px ' + q.fam
      g.textAlign = 'right'
      g.textBaseline = 'middle'
      g.fillText(String(s.label), q.x + q.w - 16, q.y + q.h * (s.title ? 0.42 : 0.45))
    }
  }
}
