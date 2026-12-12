// EXT-09 的生产消费夹具（自定义根，不进生产索引）：元素沿 path.at 的**归一化弧长**移动。
// 弧长参数化与相位都来自 authoring 的页侧 L1 查询通道（ctx.authoring.query.path）：
// 组件不自己算弧长、不自己算时钟（相位由引擎的唯一时钟 motionPhase 给出）。
const PATH = [
  { x: 0, y: 0 },
  { x: 120, y: 0 },
  { x: 120, y: 80 }
]

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('shot.pathrunner requires the dom channel')
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        // abs: true = 绝对定位：bg 是 inset 的定位层，会盖住流式子元素，
        // 所以运动标记必须自己声明绝对定位（x/y 为 0 时也不能靠流式）。
        { id: 'marker', abs: true, style: { x: 0, y: 0, w: 16, h: 16, background: 'color.accent' } }
      ]
    })
  },
  drawAt(ctx) {
    const q = ctx.authoring && ctx.authoring.query
    if (!q || typeof q.path !== 'function')
      throw new Error('E_AUTHORING_PATH_QUERY: ctx.authoring.query.path is required')
    // 唯一时钟：fps 来自计划，frames 是实例帧数；holdSeconds=0 → 相位逐帧等距。
    const clock = { fps: ctx.fps, frames: ctx.frames, holdSeconds: 0 }
    const at = q.path({ points: PATH }, clock, ctx.frameIndex)
    const marker = ctx.dom.get('marker')
    if (marker) marker.set({ x: at.position.x, y: at.position.y })
  }
}
