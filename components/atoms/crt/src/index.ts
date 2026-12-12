// atom.crt：CRT：亮底 + 扫描线网格，线宽与对比取 raster.crt.*
// 本版把「扫描线压暗」交给 raster 包（原来靠 pixi-filters 的 CRTFilter）。
// 面板不再自持（旧实现是 PANEL={320,180,320,180}）：rect > slots.panel > 整帧。
// 曲率（raster.crt.curvature）走 raster 包的 crtCurvature：1 = 中性，>1 桶形鼓起（真实几何变形，
// 不只是亮度/线栅）。槽位 curvature 可覆盖，缺省取主题令牌；采样越界按边缘外扩，裁在面板内。
// 面板由实例给（rect > slots.panel > 整帧）；像素算子全部来自注入的 raster 表（§4.3 C4）。
function tokenNum(px, name) {
  const raw = px.color(name)
  const v = raw === null || raw === undefined ? NaN : Number.parseFloat(raw)
  if (!Number.isFinite(v)) throw new Error('E_PIXI_TOKEN_MISSING: ' + name)
  return v
}
function numSlot(slots, name, fallback) {
  const v = slots ? slots[name] : undefined
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}
function rgbaOf(R, hex, token) {
  if (typeof hex !== 'string') throw new Error('E_PIXI_TOKEN_MISSING: ' + token)
  const c = R.parseColor(hex)
  return [c.r, c.g, c.b, 255]
}
function setup(el, opts, name) {
  const px = opts && opts.pixi
  const R = opts && opts.raster
  if (!px) throw new Error(name + ' requires ctx.pixi (modality pixi)')
  if (!R) throw new Error('E_RASTER_API_MISSING: ' + name + ' needs vendor/raster.min.js (raster channel)')
  // 受控纹理源（能力名 pixi.texture-source）：画布、纹理、精灵与整数倍采样都由引擎持有；
  // 组件只给一整帧 rgba 缓冲并 commit：本文件没有任何自建画布，也不取 2D 上下文。
  if (typeof px.texture !== 'function')
    throw new Error('E_PIXI_TEXTURE_SOURCE_MISSING: ' + name + ' needs ctx.pixi.texture (pixi.texture-source)')
  const panel = R.panel(opts.rect, opts.slots, opts.composition)
  const w = Math.max(1, Math.round(panel.w))
  const h = Math.max(1, Math.round(panel.h))
  const tex = px.texture({ width: w, height: h, x: panel.x, y: panel.y })
  return {
    px: px,
    R: R,
    panel: panel,
    tex: tex,
    w: w,
    h: h,
    inkHex: px.color('raster.palette.ink'),
    paperHex: px.color('raster.palette.paper')
  }
}
function commit(st, image) {
  st.tex.commit(image)
}

const CELLS = 6

export default {
  mount(el, opts) {
    const st = setup(el, opts, 'atom.crt')
    st.lineWidth = numSlot(opts.slots, 'lineWidth', tokenNum(st.px, 'raster.crt.line.width'))
    st.lineContrast = tokenNum(st.px, 'raster.crt.line.contrast')
    // 曲率（几何变形）：槽位可覆盖，缺省取主题令牌；1 = 中性、>1 桶形鼓起（见 raster/src/curvature.ts）
    st.curvature = numSlot(opts.slots, 'curvature', tokenNum(st.px, 'raster.crt.curvature'))
    st.ink = rgbaOf(st.R, st.inkHex, 'raster.palette.ink')
    st.paper = rgbaOf(st.R, st.paperHex, 'raster.palette.paper')
    el.__rasterAtom = st
    commit(st, paint(st, 0))
  },
  drawAt(ctx) {
    const st = ctx.el && ctx.el.__rasterAtom
    if (!st) return
    commit(st, paint(st, ctx.frameIndex))
  }
}

function paint(st, frame) {
  const R = st.R
  const base = R.create(st.w, st.h, st.paper)
  // 网格线：横竖各 CELLS 条，给扫描线一层「有内容可压」的输入
  const cellW = st.w / CELLS
  const cellH = st.h / CELLS
  for (let i = 1; i < CELLS; i++) {
    const x = Math.round(i * cellW)
    for (let y = 0; y < st.h; y++) R.setPixel(base, x, y, st.ink)
    const y2 = Math.round(i * cellH)
    for (let x2 = 0; x2 < st.w; x2++) R.setPixel(base, x2, y2, st.ink)
  }
  const lines = R.scanlines(base, {
    period: 4,
    width: st.lineWidth,
    contrast: st.lineContrast,
    phase: frame % 4,
    rect: { x: 0, y: 0, w: st.w, h: st.h }
  })
  // 几何那一层：先把格线与扫描线画完，再一次性做桶形重采样（曲率不参与逐帧，画面只随帧换扫描相位）
  return R.crtCurvature(lines, { curvature: st.curvature, rect: { x: 0, y: 0, w: st.w, h: st.h } })
}
