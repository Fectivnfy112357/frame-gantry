// 项目级根的对照夹具（不进生产索引，只由 --components-dir 的项目引用）：
// 同一份几何、同一帧，两条落色路径——
//   1) 走 ctx.supersample（统一渲染段的 4×4 固定采样点，再按下标 4×4 箱式降采样）；
//   2) slots.mode === 'raw' 时直接 1×1 落色（等于开启前那条路）。
// 于是「开启/未开启」的对照落在同一次出片里，不需要改引擎开关，也不需要两次不同输入。
// 它不 import 任何 @framegantry 包：能力全部从注入的 ctx 取。
const DEFAULT_PANEL = { x: 8, y: 8, w: 180, h: 200 }

function panelOf(slots) {
  const p = slots && slots.panel
  if (!p || typeof p !== 'object') return DEFAULT_PANEL
  return { x: p.x, y: p.y, w: p.w, h: p.h }
}

/** 五角星：角度只是 frameIndex 的纯函数（不读墙钟、不随机）。 */
function star(cx, cy, r, rot) {
  const pts = []
  for (let i = 0; i < 10; i++) {
    const a = rot + (i * Math.PI) / 5
    const rr = i % 2 === 0 ? r : r * 0.44
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr])
  }
  return pts
}

function fillPath(g, pts, color) {
  g.fillStyle = color
  g.beginPath()
  g.moveTo(pts[0][0], pts[0][1])
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1])
  g.closePath()
  g.fill()
}

export default {
  mount(el, opts) {
    const panel = panelOf(opts.slots)
    const wrap = document.createElement('div')
    wrap.style.position = 'absolute'
    wrap.style.left = panel.x + 'px'
    wrap.style.top = panel.y + 'px'
    wrap.style.width = panel.w + 'px'
    wrap.style.height = panel.h + 'px'
    const canvas = document.createElement('canvas')
    canvas.width = panel.w
    canvas.height = panel.h
    canvas.style.width = panel.w + 'px'
    canvas.style.height = panel.h + 'px'
    canvas.style.display = 'block'
    wrap.appendChild(canvas)
    el.appendChild(wrap)
    const g = canvas.getContext('2d')
    if (!g) throw new Error('E_AA_PROBE_CANVAS: 2d context unavailable')
    el.__aaProbe = { g, panel, stage: null, mode: (opts.slots && opts.slots.mode) || 'aa', ss: opts.supersample || null }
    if (el.__aaProbe.mode !== 'raw' && el.__aaProbe.ss) el.__aaProbe.stage = el.__aaProbe.ss.create(panel.w, panel.h)
  },
  drawAt(ctx) {
    const st = ctx.el && ctx.el.__aaProbe
    if (!st) return
    const w = st.panel.w
    const h = st.panel.h
    const surface = ctx.theme['color.surface']
    const accent = ctx.theme['color.accent']
    const rot = ((ctx.frameIndex % 8) / 8) * Math.PI
    const pts = star(w / 2, h / 2, Math.min(w, h) * 0.42, rot)
    const backdrop = [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h]
    ]
    if (st.stage) {
      st.stage.clear()
      st.stage.polygon(backdrop, surface)
      st.stage.polygon(pts, accent)
      st.stage.commit(st.g)
      return
    }
    st.g.clearRect(0, 0, w, h)
    fillPath(st.g, backdrop, surface)
    fillPath(st.g, pts, accent)
  }
}
