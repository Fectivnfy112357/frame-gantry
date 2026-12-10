// atom.crt：CRT：亮底 + 扫描线网格，线宽与对比取 raster.crt.*
// 本版把「扫描线压暗」交给 raster 包（原来靠 pixi-filters 的 CRTFilter）。
// 面板不再自持（旧实现是 PANEL={320,180,320,180}）：rect > slots.panel > 整帧。
// 曲率（raster.crt.curvature）本版只作为参数登记，不做几何扭曲——见回复里的缺口登记。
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
  const panel = R.panel(opts.rect, opts.slots, opts.composition)
  const w = Math.max(1, Math.round(panel.w))
  const h = Math.max(1, Math.round(panel.h))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const g2d = canvas.getContext('2d')
  if (!g2d) throw new Error('E_RASTER_CANVAS: 2d context unavailable for ' + name)
  const PIXI = px.PIXI
  const texture = PIXI.Texture.from(canvas)
  // 整数倍像素呈现：插值会把「块」糊成渐变，等于把像素化的判据自己抹掉
  texture.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST
  const sprite = new PIXI.Sprite(texture)
  sprite.position.set(panel.x, panel.y)
  sprite.width = w
  sprite.height = h
  px.stage.addChild(sprite)
  return {
    px: px,
    R: R,
    panel: panel,
    canvas: canvas,
    g2d: g2d,
    texture: texture,
    sprite: sprite,
    w: w,
    h: h,
    inkHex: px.color('raster.palette.ink'),
    paperHex: px.color('raster.palette.paper')
  }
}
function commit(st, image) {
  st.g2d.putImageData(new ImageData(image.data, image.width, image.height), 0, 0)
  st.texture.baseTexture.update()
}

const CELLS = 6

export default {
  mount(el, opts) {
    const st = setup(el, opts, 'atom.crt')
    st.lineWidth = numSlot(opts.slots, 'lineWidth', tokenNum(st.px, 'raster.crt.line.width'))
    st.lineContrast = tokenNum(st.px, 'raster.crt.line.contrast')
    st.curvature = tokenNum(st.px, 'raster.crt.curvature')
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
  return R.scanlines(base, {
    period: 4,
    width: st.lineWidth,
    contrast: st.lineContrast,
    phase: frame % 4,
    rect: { x: 0, y: 0, w: st.w, h: st.h }
  })
}
