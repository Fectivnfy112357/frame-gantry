/**
 * `anchor.route`：通用锚点路由。
 *
 * 用途：组件声明「元素 A 的东端口 ↔ 元素 B 的西端口」，引擎解出一条正交直角折线；
 * 折线随**容器 rect 变化**而变化——不退化成左上角固定位置。
 *
 * 三条边界：
 *  - 只认**显式世界盒/容器 rect**：容器由调用方按名字给出，引擎不推断布局；
 *  - 正交直角接线，不作全场景避障；端口必须朝向所选走廊，否则显式拒绝；
 *  - 纯函数：不吃墙钟、不攒跨帧状态（成员等级 L1，可逐帧查）。
 */
import { fail } from '../errors.ts'
import { arr, num, obj, spec, str } from '../spec.ts'
import type { MemberSpec } from '../spec.ts'

type Point = readonly [number, number]
type Box = readonly [number, number, number, number]
type Edge = 'east' | 'west' | 'north' | 'south'
export type Anchor = Readonly<{ panel: string; edge: Edge; t: number }>

function locate(panels: Readonly<Record<string, Box>>, anchor: Anchor) {
  const box = Object.hasOwn(panels, anchor.panel) ? panels[anchor.panel] : undefined
  if (!box || !box.every(Number.isFinite) || !(box[2]! > 0 && box[3]! > 0))
    fail('E_AUTHORING_ANCHOR_PANEL', '/panels/' + anchor.panel, 'missing or invalid panel')
  const [x, y, w, h] = box
  const { t, edge } = anchor
  if (!(t >= 0 && t <= 1)) fail('E_AUTHORING_ANCHOR_FRACTION', '/t', 'expected [0,1]')
  switch (edge) {
    case 'east':
      return { point: [x + w, y + h * t] as Point, axis: 0, sign: 1 }
    case 'west':
      return { point: [x, y + h * t] as Point, axis: 0, sign: -1 }
    case 'south':
      return { point: [x + w * t, y + h] as Point, axis: 1, sign: 1 }
    case 'north':
      return { point: [x + w * t, y] as Point, axis: 1, sign: -1 }
    default:
      fail('E_AUTHORING_ANCHOR_EDGE', '/edge', 'unsupported edge')
  }
}

/** 正交直角接线；不作全场景避障。端口必须朝向所选走廊。 */
export function routeAnchors(panels: Readonly<Record<string, Box>>, from: Anchor, to: Anchor): readonly Point[] {
  const a = locate(panels, from),
    b = locate(panels, to)
  const [x, y] = a.point,
    [u, v] = b.point
  const delta = [u - x, v - y]
  if (!(delta[a.axis]! * a.sign > 0 && delta[b.axis]! * b.sign < 0))
    fail('E_AUTHORING_ANCHOR_ROUTE', '/ports', 'ports face away from the corridor')
  let route: Point[]
  if (a.axis !== b.axis) route = [a.point, a.axis === 0 ? [u, y] : [x, v], b.point]
  else if (a.axis === 0) route = [a.point, [x + (u - x) / 2, y], [x + (u - x) / 2, v], b.point]
  else route = [a.point, [x, y + (v - y) / 2], [u, y + (v - y) / 2], b.point]
  if (!route.every((p) => p.every(Number.isFinite))) fail('E_AUTHORING_ANCHOR_ROUTE', '/route', 'non-finite route')
  return route.filter((p, i) => i === 0 || p[0] !== route[i - 1]![0] || p[1] !== route[i - 1]![1])
}

export interface AnchorPanel {
  name: string
  x: number
  y: number
  w: number
  h: number
}

export interface AnchorRouteInput {
  panels: AnchorPanel[]
  from: Anchor
  to: Anchor
}

export interface AnchorRouteResult {
  points: readonly Point[]
}

const anchorSchema = () =>
  obj({ panel: str(), edge: str(['east', 'west', 'north', 'south']), t: num({ minimum: 0, maximum: 1 }) }, [
    'panel',
    'edge',
    't'
  ])

/**
 * 成员入口：把「容器 rect 列表 + 两个端口声明」解成折线点列。
 * 容器按名字索引；同名容器重复声明直接拒绝（不静默取最后一个）。
 */
export function anchorRoute(input: AnchorRouteInput): AnchorRouteResult {
  if (typeof input !== 'object' || input === null) fail('E_AUTHORING_ANCHOR_ROUTE', '/', 'expected an object')
  if (!Array.isArray(input.panels) || input.panels.length < 2)
    fail('E_AUTHORING_ANCHOR_ROUTE', '/panels', 'expected at least two panels')
  const panels: Record<string, Box> = Object.create(null)
  for (const panel of input.panels) {
    if (typeof panel?.name !== 'string' || panel.name.length === 0)
      fail('E_AUTHORING_ANCHOR_PANEL', '/panels', 'panel name is required')
    if (Object.hasOwn(panels, panel.name))
      fail('E_AUTHORING_ANCHOR_PANEL', '/panels/' + panel.name, 'duplicate panel name')
    const box: Box = [panel.x, panel.y, panel.w, panel.h]
    if (!box.every(Number.isFinite) || !(box[2]! > 0 && box[3]! > 0))
      fail('E_AUTHORING_ANCHOR_PANEL', '/panels/' + panel.name, 'invalid panel rect')
    panels[panel.name] = box
  }
  return { points: routeAnchors(panels, input.from, input.to) }
}

export const ANCHOR_ROUTE_SPEC: MemberSpec = spec({
  name: 'anchor.route',
  dir: 'geometry',
  summary: '容器 rect + 两个端口锚点 → 正交直角折线（多容器锚定，不退化成固定位置）',
  level: 'L1',
  params: obj(
    {
      panels: arr(obj({ name: str(), x: num(), y: num(), w: num(), h: num() }, ['name', 'x', 'y', 'w', 'h']), {
        minItems: 2
      }),
      from: anchorSchema(),
      to: anchorSchema()
    },
    ['panels', 'from', 'to']
  ),
  defaults: {},
  errors: [
    'E_AUTHORING_ANCHOR_PANEL',
    'E_AUTHORING_ANCHOR_FRACTION',
    'E_AUTHORING_ANCHOR_EDGE',
    'E_AUTHORING_ANCHOR_ROUTE'
  ],
  since: '0.1.0'
})
