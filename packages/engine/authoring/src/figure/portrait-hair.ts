import { cubicAt } from '../geometry/geom.ts'
import { oval, type Contour, type Point, type ProjectPoint } from './face-geometry.ts'

const CAP = [-0.017, -0.061, 0.515, 0.475] as const

export function portraitCap() {
  return oval(...CAP)
}

/** 发根阴影沿头盖的切向延伸，共享同一椭圆，向发顶渐隐。 */
export function portraitCapShadow(project: ProjectPoint, side: number): Contour {
  const [x, y, rx, ry] = CAP
  const rim = (inset: number) =>
    Array.from({ length: 22 }, (_, index) => {
      const t = index / 21
      const angle = -1.31 + t * 1.98
      const depth = inset * Math.sin(t * Math.PI) ** 0.73
      return project(x + side * (rx - depth) * Math.cos(angle), y + (ry - depth) * Math.sin(angle))
    })
  return [...rim(0.006), ...rim(0.104).reverse()]
}

interface StrandSurface {
  project: ProjectPoint
  hair: (tone: number) => string
  glow: string
  sheen: number
}

export function portraitStrand(
  { project, hair, glow, sheen }: StrandSurface,
  id: string,
  spine: readonly [Point, Point, Point, Point],
  breadth: number,
  tone: number,
  clipTo?: string
) {
  function band(start: number, end: number, offset: number, thickness: number): Contour {
    const sections = Array.from({ length: 25 }, (_, i) => {
      const t = start + ((end - start) * i) / 24
      const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = spine
      const at = cubicAt({ x: x0, y: y0 }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x: x3, y: y3 }, t)
      const u = 1 - t
      const dx = u * u * (x1 - x0) + 2 * u * t * (x2 - x1) + t * t * (x3 - x2)
      const dy = u * u * (y1 - y0) + 2 * u * t * (y2 - y1) + t * t * (y3 - y2)
      const stretch = Math.hypot(dx, dy) || 1
      const profile = Math.sin(Math.PI * t) ** 0.64
      const radius = breadth * Math.max(0.008, profile * (1.41 - t * 0.74))
      const lateral = (s: number) => project(at.x - (dy / stretch) * radius * s, at.y + (dx / stretch) * radius * s)
      return { inner: lateral(offset - thickness), outer: lateral(offset + thickness) }
    })
    return [...sections.map((section) => section.inner), ...sections.reverse().map((section) => section.outer)]
  }
  return [
    {
      id,
      contour: band(0, 1, 0, 1),
      colors: [hair(0.03 + tone), hair(0.4 + tone), hair(-0.37)],
      direction: [0.62, 1] as const,
      clipTo
    },
    {
      id: id + '-shadow',
      contour: band(0.09, 0.94, 0.71, 0.23),
      colors: [hair(-0.72 + tone * 1.6), hair(-0.21 + tone * 1.6)],
      opacity: 0.57 - Math.max(0, tone) * 0.6,
      clipTo
    },
    {
      id: id + '-sheen',
      contour: band(0.06, 0.82, -0.38, 0.35),
      colors: [hair(0.48), hair(0.75), hair(0.24)],
      opacity: sheen,
      clipTo
    },
    {
      id: id + '-glint',
      contour: band(0.19, 0.52, -0.65, 0.08),
      colors: [glow],
      opacity: sheen * 0.65,
      clipTo
    }
  ]
}
