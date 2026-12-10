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
