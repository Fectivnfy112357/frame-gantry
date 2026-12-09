// atom.crt：CRT：亮底 + 扫描线网格，曲率与线宽取 raster.crt.*
// 设计 §8.2：组件不自建画布、不 new 应用；只从 ctx.pixi 拿舞台、受控滤镜与色值。
// 滤镜参数全部来自 raster.* 令牌（适配器在编译期解析成实例配置），色彩只写令牌名。
// 面板位置与逐帧位移都只由常量与 ctx.frameIndex 算出（DET-008），乱序 seek 与顺序渲染同帧同画面。
const CELLS = 6

// 面板：原子是「可叠加的一段栅格内容」，默认占据自己的区域；画布其余部分保持透明，
// 因此多个原子同帧叠加时互不遮挡（设计 §8.3 的中层叠放）。
const PANEL = { x: 320, y: 180, w: 320, h: 180 }

export default {
  mount(el, opts) {
    const px = opts && opts.pixi
    if (!px) throw new Error('atom.crt requires ctx.pixi (modality pixi)')
    const PIXI = px.PIXI
    const ink = px.color('raster.palette.ink')
    const paper = px.color('raster.palette.paper')
    const w = PANEL.w
    const h = PANEL.h

    const layer = new PIXI.Container()
    layer.x = PANEL.x
    layer.y = PANEL.y
    const base = new PIXI.Graphics()
    base.beginFill(paper)
    base.drawRect(0, 0, w, h)
    base.endFill()

    const pattern = new PIXI.Graphics()
    pattern.beginFill(ink)
    for (let i = 1; i < CELLS; i++) pattern.drawRect(0, i * (h / CELLS), w, h / (CELLS * 4))
    for (let i = 1; i < CELLS; i++) pattern.drawRect(i * (w / CELLS), 0, w / (CELLS * 4), h)
    pattern.endFill()

    layer.addChild(base, pattern)
    layer.filters = [px.filter('crt')]
    px.stage.addChild(layer)
    el.__pixiLayer = layer
    el.__pixiPattern = pattern
  },

  drawAt(ctx) {
    const pattern = ctx.el && ctx.el.__pixiPattern
    if (!pattern) return
    // 图案在面板内平移 1px/帧：相邻帧像素必然不同（G18），位移远低于切点阈值（G19）；
    // 底衬不动，所以面板边缘不会因为位移露出黑边。
    pattern.x = ctx.frameIndex % 4
  }
}
