import { rngStream } from '@framegantry/det'
import { Brush, oval, type Point } from '../geometry/brush.ts'
import { clearOf, perspective } from '../geometry/perspective.ts'
import type { Design, Colors } from './design.ts'

type Region = { center: Point; radius: number }
function block(q: Brush, x: number, y: number, w: number, h: number, color: string | string[], alpha = 1) {
  q.fill(
    color,
    [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h]
    ],
    alpha
  )
}

/** 两种布景共用地面投影、纵深阵列与装饰避让。建筑尺寸用相机所在的世界单位。 */
export function corridor(b: Brush, d: Design, p: Colors, center: number, protectedAreas: Region[]) {
  const { width: w, height: h } = d
  const arches = d.setting === 'arcade'
  const horizon = h * 0.58
  const camera = perspective([center, horizon], h, 1.55)
  const { project } = camera
  const light = arches ? '#ffdf98' : p.iris
  const stone = arches ? ['#272338', '#7c6571', '#45384e'] : ['#16142a', '#393057', '#1c2c47']
  const shade = arches ? '#312336' : '#0e122b'
  block(b, 0, 0, w, h, arches ? ['#42395d', '#fda881', '#ffebba'] : ['#090b26', '#6b4896', '#f69abc'])
  b.glow(light, [center, horizon - h * 0.18], w * 0.57, h * 0.65, 0.85)
  block(b, 0, horizon, w, h - horizon, arches ? ['#d89977', '#553849', '#30243c'] : ['#553b78', '#181a39', '#121526'])
  for (let i = -14; i <= 14; i++) b.line(light, [project(i, 0, 2), project(i, 0, 55)], 0.0014 * h, 0.27)
  for (let i = 1; i < 23; i++) {
    const y = project(0, 0, 3.2 + 1.3 * i)[1]
    b.line(
      light,
      [
        [0, y],
        [w, y]
      ],
      h * 0.001,
      0.21
    )
  }
  const windows = rngStream(d.seed, 'facade/windows')
  for (const { depth: z, origin, scale } of camera.rows(10, 3.2, 2.1)) {
    const row = b.local(origin, 0, scale)
    const span = 2.05
    for (const side of [-1, 1]) {
      const pillar = row.local([0, 0], 0, side, 1)
      if (arches) {
        const arch = pillar.path([0, -5.3], [0.65, -4.95, 1.91, -4.4, span, -3.1])
        pillar.fill(stone, [...arch, [span + 0.28, -3.1], [span + 0.28, -8], [0, -8]])
        pillar.stroke(light, arch, [0.018, 0.044, 0.016], 0.74)
        block(pillar, span - 0.23, -3.1, 0.46, 3.1, stone)
        for (let i = 0; i < 4; i++) block(pillar, span - 0.21 + i * 0.1, -3.08, 0.016, 3, light, i === 0 ? 0.64 : 0.19)
        for (const y of [-3.18, -3.03, -0.28, -0.15]) block(pillar, span - 0.32, y, 0.64, 0.12, [light, ...stone])
      } else {
        const top = 3.5 + windows.at(Math.round(z * 10)) * 4
        block(pillar, span, -top, 1.8, top, stone)
        for (let i = 0; i < 24; i++) {
          const y = -0.4 - i * 0.23
          if (y < -top) break
          const lit = windows.at(Math.round(z * 100) + i + side * 31)
          block(pillar, span + 0.13, y, 0.57, 0.1, lit < 0.45 ? shade : light, 0.8)
          block(pillar, span + 0.84, y, 0.44, 0.1, p.accent, lit * 0.75)
        }
        block(pillar, span - 0.05, -top, 0.046, top, light, 0.9)
      }
      const lamp = project(side * (span - 0.32), 1.82, z)
      if (clearOf(lamp, 0.16 * scale, protectedAreas)) {
        block(pillar, span - 0.34, -1.85, 0.35, 0.03, shade)
        block(pillar, span - 0.38, -1.98, 0.12, 0.28, ['#ffffff', light])
        pillar.glow(light, [span - 0.32, -1.82], 0.63, 0.71, 0.84)
        pillar.glow(light, [span - 0.32, 0.14], 0.21, 0.59, 0.34)
      }
    }
  }
  // 粒子按实例取数，剔除一个遮挡对象不会移动后面的粒子。
  const dust = rngStream(d.seed, 'air/particles')
  for (let i = 0; i < 80 + 240 * d.detail; i++) {
    const center: Point = [dust.at(i * 3) * w, dust.at(i * 3 + 1) * h]
    const radius = (0.0005 + 0.002 * dust.at(i * 3 + 2)) * h
    if (!clearOf(center, radius * (arches ? 1 : 13), protectedAreas)) continue
    if (arches) b.fill('#fff6c9', oval(...center, radius, radius), 0.56)
    else b.stroke('#cceaff', [center, [center[0] + radius * 3, center[1] + radius * 12]], [0, radius * 0.77, 0], 0.5)
  }
}
