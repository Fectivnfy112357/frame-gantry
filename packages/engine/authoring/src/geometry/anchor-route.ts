type Point = readonly [number, number]
type Box = readonly [number, number, number, number]
type Edge = 'east' | 'west' | 'north' | 'south'
export type Anchor = Readonly<{ panel: string; edge: Edge; t: number }>

function locate(panels: Readonly<Record<string, Box>>, anchor: Anchor) {
  const box = Object.hasOwn(panels, anchor.panel) ? panels[anchor.panel] : undefined
  if (!box || !box.every(Number.isFinite) || !(box[2] > 0 && box[3] > 0))
    throw new Error('E_ANCHOR_PANEL: missing or invalid panel ' + anchor.panel)
  const [x, y, w, h] = box
  const { t, edge } = anchor
  if (!(t >= 0 && t <= 1)) throw new Error('E_ANCHOR_FRACTION: expected [0,1]')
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
      throw new Error('E_ANCHOR_EDGE: unsupported edge')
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
    throw new Error('E_ANCHOR_ROUTE: ports face away from the corridor')
  let route: Point[]
  if (a.axis !== b.axis) route = [a.point, a.axis === 0 ? [u, y] : [x, v], b.point]
  else if (a.axis === 0) route = [a.point, [x + (u - x) / 2, y], [x + (u - x) / 2, v], b.point]
  else route = [a.point, [x, y + (v - y) / 2], [u, y + (v - y) / 2], b.point]
  if (!route.every((p) => p.every(Number.isFinite))) throw new Error('E_ANCHOR_ROUTE: non-finite route')
  return route.filter((p, i) => i === 0 || p[0] !== route[i - 1]![0] || p[1] !== route[i - 1]![1])
}
