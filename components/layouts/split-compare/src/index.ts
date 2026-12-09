// layout.split-compare：上下分屏对照。上半纸面色、下半墨色（同帧内反转），
// 每条标题带在最上沿；中缝一条实线 + 沿缝滑动的块。中缝位置由槽位 divider（0–1）给。
function ink(el, ctx, name) {
  if (ctx && typeof ctx.style === 'function') ctx.style(name)
  const v = getComputedStyle(el)
    .getPropertyValue('--' + name.replace(/[^A-Za-z0-9_-]/g, '-'))
    .trim()
  return v || 'transparent'
}

function surface(el, ctx) {
  const st = el.__sc || (el.__sc = {})
  const w = el.clientWidth || 1080
  const h = el.clientHeight || 1214
  if (!st.cv) {
    const cv = document.createElement('canvas')
    cv.style.display = 'block'
    cv.style.width = '100%'
    cv.style.height = '100%'
    el.appendChild(cv)
    st.cv = cv
    st.g = cv.getContext('2d')
    st.fam = getComputedStyle(el).getPropertyValue('--type-family-body').trim() || 'sans-serif'
  }
  if (st.cv.width !== w || st.cv.height !== h) {
    st.cv.width = w
    st.cv.height = h
  }
  st.w = w
  st.h = h
  st.c = {
    surface: ink(el, ctx, 'color.surface'),
    text: ink(el, ctx, 'color.text'),
    accent: ink(el, ctx, 'color.accent'),
    muted: ink(el, ctx, 'color.muted')
  }
  return st
}

// 亮度只用来选前景色：主题给的是具体色值（#rrggbb），对比度要按底色算，不能写死。
function luma(hex) {
  const v = String(hex).replace('#', '')
  const n = v.length === 3 ? v.replace(/(.)/g, '$1$1') : v
  if (n.length !== 6) return 0.5
  const r = parseInt(n.slice(0, 2), 16) / 255
  const gg = parseInt(n.slice(2, 4), 16) / 255
  const b = parseInt(n.slice(4, 6), 16) / 255
  return 0.2126 * r + 0.7152 * gg + 0.0722 * b
}

export default {
  mount(el, c) {
    surface(el, c)
  },
  drawAt(ctx) {
    const OFS = Number((ctx.slots || {}).offset || 0)
    const s = ctx.slots || {}
    const st = surface(ctx.el, ctx)
    const g = st.g
    const w = st.w
    const h = st.h
    const f = ctx.frameIndex + OFS
    const ratio = Number(s.divider ?? 0.5) > 0 ? Number(s.divider ?? 0.5) : 0.5
    const cut = Math.round(h * ratio)
    const toneOf = (name, fallback) =>
      name === 'ink' ? st.c.text : name === 'accent' ? st.c.accent : name === 'surface' ? st.c.surface : fallback
    const topBg = toneOf(s.topTone, st.c.surface)
    const botBg = toneOf(s.bottomTone, st.c.text)
    // 同色系下前景取反：底亮用墨，底暗用纸。
    const topFg = luma(topBg) > 0.5 ? st.c.text : st.c.surface
    const botFg = luma(botBg) > 0.5 ? st.c.text : st.c.surface
    g.clearRect(0, 0, w, h)
    g.fillStyle = topBg
    g.fillRect(0, 0, w, cut)
    g.fillStyle = botBg
    g.fillRect(0, cut, w, h - cut)
    const pad = Math.round(w * 0.028)
    const px = Math.max(10, Math.round(w * 0.0125))
    const axis = Math.round(pad * 1.25)
    g.font = px + 'px ' + st.fam
    g.textBaseline = 'middle'
    const header = (y0, label, tag, sub, fg, subFg) => {
      g.textAlign = 'left'
      g.fillStyle = fg
      g.fillText(String(label || ''), pad, y0)
      g.textAlign = 'right'
      g.fillStyle = st.c.muted
      g.fillText(String(tag || ''), w - pad, y0)
      if (sub) {
        g.textAlign = 'left'
        g.fillStyle = subFg
        g.font = Math.max(9, Math.round(px * 0.82)) + 'px ' + st.fam
        g.fillText(String(sub), pad, y0 + px * 1.6)
        g.font = px + 'px ' + st.fam
      }
      const ruleY = Math.round(y0 + px * (sub ? 2.9 : 2.1))
      g.strokeStyle = st.c.accent
      g.globalAlpha = 0.45
      g.lineWidth = 1
      g.beginPath()
      g.moveTo(pad, ruleY + 0.5)
      g.lineTo(w - pad, ruleY + 0.5)
      g.stroke()
      g.globalAlpha = 1
      return ruleY
    }
    header(axis, s.topLabel, s.topTag, s.topSub, topFg, st.c.muted)
    header(cut + axis, s.bottomLabel, s.bottomTag, s.bottomSub, botFg, st.c.muted)
    g.fillStyle = st.c.accent
    g.fillRect(0, cut - 1, w, 3)
    const bw = Math.round(w * 0.08)
    g.fillRect(Math.round((f * 11) % Math.max(1, w - bw)), cut - 2, bw, 5)
    g.fillStyle = st.c.muted
    g.globalAlpha = 0.55
    for (let i = 0; i < 24; i++) {
      g.fillRect(Math.round((i / 24) * w), cut + 7, 1, i % 4 === 0 ? 10 : 5)
    }
    g.globalAlpha = 1
    // 中缝横幅：横幅本身就是这一拍要回答的提问
    if (s.banner) {
      const bh = Math.round(px * 3.4)
      const by = cut - Math.round(bh / 2)
      g.fillStyle = st.c.accent
      g.fillRect(Math.round(w * 0.12), by, Math.round(w * 0.76), bh)
      g.fillStyle = luma(st.c.accent) > 0.5 ? st.c.text : st.c.surface
      g.font = Math.round(px * 1.25) + 'px ' + st.fam
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText(String(s.banner), w / 2, by + bh * 0.38)
      if (s.bannerSub) {
        g.font = Math.round(px * 0.72) + 'px ' + st.fam
        g.fillStyle = st.c.muted
        g.fillText(String(s.bannerSub), w / 2, by + bh * 0.76)
      }
      g.font = px + 'px ' + st.fam
    }
    // 右侧竖排拍号：只在纸面一侧，随帧微动
    g.save()
    g.translate(w - pad, Math.round(cut * 0.62) + (f % 3))
    g.fillStyle = st.c.muted
    g.font = Math.max(9, Math.round(px * 0.8)) + 'px ' + st.fam
    g.textAlign = 'left'
    g.fillText('//', 0, 0)
    g.restore()
  }
}
