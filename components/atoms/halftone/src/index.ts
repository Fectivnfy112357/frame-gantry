// atom.halftone：半调网点：亮底 + 暗色竖条，网点间距与角度取 raster.dot.*
// 本版把「音调 → 网点」整条链路交给 raster 包（AM 屏在输出分辨率上算，§4.3 C4）。
// 面板不再自持（旧实现是 PANEL={0,0,256,180}）：rect > slots.panel > 整帧。
// 角度经台阶表归一（N4）：实际落盘角打进日志，台阶值本身仍是待裁值。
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
function mix(a, b, t) {
  const k = t < 0 ? 0 : t > 1 ? 1 : t
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, 255]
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

const BARS = 6

export default {
  mount(el, opts) {
    const st = setup(el, opts, 'atom.halftone')
    st.pitch = Math.max(2, Math.round(numSlot(opts.slots, 'pitch', tokenNum(st.px, 'raster.dot.size') * 2)))
    st.angle = numSlot(opts.slots, 'angle', tokenNum(st.px, 'raster.dot.angle'))
    st.ink = rgbaOf(st.R, st.inkHex, 'raster.palette.ink')
    st.paper = rgbaOf(st.R, st.paperHex, 'raster.palette.paper')
    // 角度台阶只算一次：探针图 2×2，只为拿到归一后的落盘角（不参与出画）
    const probe = st.R.halftone(st.R.create(2, 2, [255, 255, 255, 255]), {
      pitch: st.pitch,
      angle: st.angle,
      radius: { min: 0.08, max: 0.5 },
      polarity: 'inverse',
      ink: st.inkHex,
      paper: st.paperHex
    })
    st.angleUsed = probe.observations.angle
    // N4 的「实际角度落盘」：请求角与落盘角都可读（判据形态仍是 needs-threshold，不冒充 pass）
    console.info(
      '__renderSdk:raster-screen ' +
        JSON.stringify({
          atom: 'atom.halftone',
          pitch: st.pitch,
          requested: st.angleUsed.requested,
          degrees: st.angleUsed.degrees,
          stepped: st.angleUsed.stepped
        })
    )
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
  const tone = R.create(st.w, st.h)
  for (let y = 0; y < st.h; y++) {
    for (let x = 0; x < st.w; x++) {
      // 竖条音调 + 每帧平移：网点相位随帧走，相邻帧因此不同（G18）
      const t = ((x / st.w) * BARS + frame * 0.12) % 1
      const c = mix(st.paper, st.ink, t)
      R.setPixel(tone, x, y, [c[0], c[1], c[2], 255])
    }
  }
  const res = R.halftone(tone, {
    pitch: st.pitch,
    angle: st.angle,
    radius: { min: 0.08, max: 0.5 },
    // 极性：音调图里暗 = 墨多，所以点径要按 1−明度 给（screen 律的暗处大点）
    polarity: 'inverse',
    mapping: 'area',
    dotShape: 'round',
    ink: st.inkHex,
    paper: st.paperHex,
    phase: [frame % st.pitch, 0],
    rect: { x: 0, y: 0, w: st.w, h: st.h }
  })
  return res.image
}
