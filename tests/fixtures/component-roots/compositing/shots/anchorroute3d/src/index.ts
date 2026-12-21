// 三维侧生产消费夹具（自定义根，不进生产索引）：同一条锚点路由在 three 模态出帧。
// 路由来自 authoring 的 anchor.route 成员（挂载期在 solve 通道取一次，纯函数）；
// 几何走受控的模型描述通道（ctx.scene3d.build → ModelDoc 的 tube 节点）——组件不 new 几何。
// 像素容器坐标 → 世界坐标的映射由夹具显式声明（1 px = 0.01 m，画面中心为原点）。
const LEFT = { name: 'left', x: 20, y: 20, w: 80, h: 50 }
const RIGHT = { name: 'right', x: 0, y: 90, w: 80, h: 50 }
const SCALE = 0.02
const CENTER = { x: 160, y: 90 }

function panelsFor(gap) {
  return [LEFT, { ...RIGHT, x: LEFT.x + gap }]
}

// 像素容器坐标 → 世界坐标：路由躺在面向相机的 XY 平面上（z=0），
// 这样折线的两个正交段都投影成可见的水平/竖直线段。
function toWorld(points) {
  return points.map((p) => [(p[0] - CENTER.x) * SCALE, -(p[1] - CENTER.y) * SCALE, 0])
}

export default {
  mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    if (!three || !scene || !camera) throw new Error('shot.anchorroute3d requires the three channel')
    if (!opts.scene3d || typeof opts.scene3d.build !== 'function')
      throw new Error('shot.anchorroute3d requires ctx.scene3d (vendor/scene3d.min.js)')
    if (!opts.authoring || !opts.authoring.solve || typeof opts.authoring.solve.anchor !== 'function')
      throw new Error('shot.anchorroute3d requires ctx.authoring.solve.anchor')

    opts.light('key').position.set(3, 4, 5)
    opts.light('fill').position.set(-4, 2, -3)
    opts.light('ambient')

    const gap = Number((opts.slots || {}).gap)
    if (!Number.isFinite(gap)) throw new Error('E_AUTHORING_ANCHOR_QUERY: slot gap must be a number')
    const route = opts.authoring.solve.anchor({
      panels: panelsFor(gap),
      from: { panel: 'left', edge: 'east', t: 0.5 },
      to: { panel: 'right', edge: 'west', t: 0.5 }
    })
    const doc = {
      units: 'm',
      materials: {
        route: { base: 'color.accent', roughness: 0.35, metalness: 0.1 }
      },
      nodes: [
        {
          id: 'route-tube',
          type: 'tube',
          points: toWorld(route.points),
          radius: 0.06,
          tubularSegments: 48,
          radialSegments: 10,
          material: 'route'
        }
      ]
    }
    const built = opts.scene3d.build(doc)
    scene.add(built.root)
    console.info('__renderSdk:anchor-route3d ' + JSON.stringify({ points: route.points, degraded: built.degraded }))
  }
}
