import { formPath, type PathCmd } from '../geometry/path.ts'

export type Point = readonly [number, number]
export type Contour = readonly Point[]
export type ProjectPoint = (x: number, y: number) => Point

export function projectPath(commands: PathCmd[], project: ProjectPoint, tolerance: number): Contour {
  // 在输出空间细分曲线，重排尺寸时不会沿用旧画幅的采样密度。
  const cmds = commands.map((command): PathCmd => {
    switch (command[0]) {
      case 'M':
      case 'L':
        return [command[0], ...project(command[1], command[2])]
      case 'Q':
        return ['Q', ...project(command[1], command[2]), ...project(command[3], command[4])]
      case 'C':
        return [
          'C',
          ...project(command[1], command[2]),
          ...project(command[3], command[4]),
          ...project(command[5], command[6])
        ]
      case 'Z':
        return command
    }
  })
  return formPath({ cmds, tolerance }).points.map(({ x, y }) => [x, y])
}

export function oval(x: number, y: number, rx: number, ry: number): PathCmd[] {
  const dx = rx * 0.5523
  const dy = ry * 0.5523
  return [
    ['M', x, y - ry],
    ['C', x + dx, y - ry, x + rx, y - dy, x + rx, y],
    ['C', x + rx, y + dy, x + dx, y + ry, x, y + ry],
    ['C', x - dx, y + ry, x - rx, y + dy, x - rx, y],
    ['C', x - rx, y - dy, x - dx, y - ry, x, y - ry],
    ['Z']
  ]
}

interface HairPath {
  id: string
  path: PathCmd[]
  direction: readonly [number, number]
}

export function sideHairPaths({
  yaw,
  chin,
  reach,
  sweep,
  separation
}: {
  yaw: number
  chin: number
  reach: number
  sweep: number
  separation: number
}): HairPath[] {
  const paths: HairPath[] = []
  for (const side of [-1, 1]) {
    const near = side * yaw
    const edge = 0.45 + near * 0.035
    const curl = sweep * 0.14
    const endY = 0.79 + reach * (0.19 + near * 0.12)
    const endX = side * (edge - 0.06 + curl) + chin * 0.3
    const id = 'jaw-hair-' + side
    paths.push({
      id,
      path: [
        ['M', side * (edge - 0.07), 0.38],
        ['C', side * (edge - 0.093), 0.62, side * (edge - 0.047), endY - 0.14, endX, endY],
        ['C', side * (edge + 0.09 + curl), endY - 0.06, side * (edge + 0.085), 0.61, side * (edge + 0.02), 0.38],
        ['Z']
      ],
      direction: [side * 0.87, 0.45]
    })
    if (separation > 0) {
      const bow = 0.08 + 0.23 * separation
      const wispX = side * (edge + curl + bow * 0.29)
      const wispY = endY + separation * 0.13
      paths.push({
        id: id + '-wisp',
        path: [
          ['M', side * (edge + 0.012), 0.54],
          ['C', side * (edge + bow), 0.7, side * (edge + bow * 1.22), wispY - 0.09, wispX, wispY],
          [
            'C',
            side * (edge + bow * 1.35),
            wispY - 0.003,
            side * (edge + bow * 1.13),
            0.66,
            side * (edge + 0.05),
            0.54
          ],
          ['Z']
        ],
        direction: [side, 0.6]
      })
    }
  }
  return paths
}
