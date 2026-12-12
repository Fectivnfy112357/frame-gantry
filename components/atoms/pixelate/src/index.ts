// atom.pixelate：像素化：亮底 + 棋盘块，像素尺度取 raster.pixel.scale（可由 slots.scale 覆盖）
// 设计 §8.2：组件不自建应用、只从 ctx.pixi 拿舞台；本版进一步把「图案几何 + 像素呈现」交给 raster 包。
// 面板不再自持（旧实现是 PANEL={256,0,192,180}）：rect > slots.panel > 整帧。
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

export default {
  mount(el, opts) {
    const st = setup(el, opts, 'atom.pixelate')
    const tokenScale = tokenNum(st.px, 'raster.pixel.scale')
    st.cell = Math.max(2, Math.round(numSlot(opts.slots, 'scale', tokenScale)))
    st.ink = rgbaOf(st.R, st.inkHex, 'raster.palette.ink')
    st.paper = rgbaOf(st.R, st.paperHex, 'raster.palette.paper')
    el.__rasterAtom = st
    // 首帧即出画：mount 后到第一个 drawAt 之间宿主也可能截一张图（G20 的「至少一帧非黑」）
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
  // 多建一格再裁：位移靠「裁窗偏移」实现，图案本身不重画（重画会改变整块的相位）
  const cols = Math.max(1, Math.ceil(st.w / st.cell)) + 2
  const rows = Math.max(1, Math.ceil(st.h / st.cell)) + 1
  const cells = R.create(cols, rows)
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      R.setPixel(cells, i, j, (i + j) % 2 === 0 ? st.ink : st.paper)
    }
  }
  // 平移 1px/帧：相邻帧像素必然不同（G18），而整块相位不变、变化只落在一条边界列上（G19）
  return R.crop(R.upscale(cells, st.cell), { x: frame % 2, y: 0, w: st.w, h: st.h })
}
