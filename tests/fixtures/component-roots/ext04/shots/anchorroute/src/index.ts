// EXT-08 的生产消费夹具（自定义根，不进生产索引）：容器锚点路由的真实消费。
// 组件声明两个容器（rect），经 ctx.authoring.query.anchor 解出正交直角折线，
// 再用引擎受控的 SVG 路径闭集（ctx.dom.tree 的 svg/path 元素）画出来。
// 组件不自己算路由、不自建画布、不拿宿主元素；路由随容器 rect 变化而变化。
const LEFT = { name: 'left', x: 20, y: 20, w: 80, h: 50 }
const RIGHT = { name: 'right', x: 0, y: 90, w: 80, h: 50 }

function panelsFor(gap) {
  return [LEFT, { ...RIGHT, x: LEFT.x + gap }]
}

function pathData(points) {
  return 'M ' + points.map((p) => p[0] + ' ' + p[1]).join(' L ')
}

export default {
  mount(el, opts) {
    const dom = opts && opts.dom
    if (!dom) throw new Error('shot.anchorroute requires the dom channel')
    dom.tree({
      children: [
        { id: 'bg', style: { inset: true, background: 'color.surface' } },
        {
          id: 'panel-left',
          abs: true,
          style: { x: LEFT.x, y: LEFT.y, w: LEFT.w, h: LEFT.h, border: true, borderWidth: 1, borderColor: 'color.muted' }
        },
        {
          id: 'panel-right',
          abs: true,
          style: { x: LEFT.x, y: RIGHT.y, w: RIGHT.w, h: RIGHT.h, border: true, borderWidth: 1, borderColor: 'color.muted' }
        },
        {
          id: 'route-layer',
          tag: 'svg',
          abs: true,
          style: { x: 0, y: 0, w: 320, h: 180 },
          attrs: { viewBox: '0 0 320 180' },
          children: [
            {
              id: 'route',
              tag: 'path',
              attrs: { d: 'M 0 0', fill: 'none', stroke: 'color.accent', strokeWidth: 2 }
            }
          ]
        }
      ]
    })
  },
  drawAt(ctx) {
    const q = ctx.authoring && ctx.authoring.query
    if (!q || typeof q.anchor !== 'function')
      throw new Error('E_AUTHORING_ANCHOR_QUERY: ctx.authoring.query.anchor is required')
    const gap = Number((ctx.slots || {}).gap)
    if (!Number.isFinite(gap)) throw new Error('E_AUTHORING_ANCHOR_QUERY: slot gap must be a number')
    const panels = panelsFor(gap)
    const route = q.anchor({
      panels,
      from: { panel: 'left', edge: 'east', t: 0.5 },
      to: { panel: 'right', edge: 'west', t: 0.5 }
    })
    const right = ctx.dom.get('panel-right')
    if (right) right.set({ x: panels[1].x })
    const path = ctx.dom.get('route')
    if (path) path.set({ attrs: { d: pathData(route.points) } })
  }
}
