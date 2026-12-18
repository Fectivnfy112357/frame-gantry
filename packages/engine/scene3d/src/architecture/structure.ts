import { ModelDocError, type Vec3 } from '../model-doc.ts'
import type { AttachPoint } from '@framegantry/schema'

interface Grid {
  id: string
  start: number
  depth: number
  bays: number
  supports: readonly number[]
  profile: readonly (readonly [number, number])[]
  base?: number
  levels?: readonly number[]
  crossBrace?: boolean
}

export function structureGrid({
  id,
  start,
  depth,
  bays,
  supports,
  profile,
  base,
  levels = [],
  crossBrace = false
}: Grid) {
  if (
    !id ||
    !Number.isFinite(start) ||
    !Number.isFinite(depth) ||
    depth <= 0 ||
    !Number.isFinite(start + depth) ||
    start + depth <= start ||
    !Number.isSafeInteger(bays) ||
    bays < 1
  )
    throw new ModelDocError(
      'E_STRUCTURE_GRID',
      '/grid',
      'expected a finite positive axis interval and integer bay count'
    )
  if (
    profile.length < 2 ||
    profile.some((v, i) => v.length !== 2 || !v.every(Number.isFinite) || (i > 0 && v[0] <= profile[i - 1]![0]))
  )
    throw new ModelDocError('E_STRUCTURE_PROFILE', '/profile', 'expected an ordered section')
  if (
    !supports.length ||
    new Set(supports).size !== supports.length ||
    supports.some((x) => !Number.isFinite(x) || x < profile[0]![0] || x > profile.at(-1)![0])
  )
    throw new ModelDocError('E_STRUCTURE_SUPPORT', '/supports', 'support lies outside section or is duplicated')
  const pitch = depth / bays
  if (!pitch || start + pitch === start || start + depth - pitch === start + depth)
    throw new ModelDocError('E_STRUCTURE_GRID', '/grid', 'adjacent bay boundaries are not representable')
  // Supports are declared by their section location. Caller ordering cannot
  // change a connection identity or make an internal post an outside brace.
  const orderedSupports = [...supports].sort((a, b) => a - b)
  const frames = Array.from({ length: bays + 1 }, (_, bay) => {
    const z = bay === bays ? start + depth : start + bay * pitch
    const points = profile.map(([x, y]): Vec3 => [x, y, z])
    const chords = points.slice(0, -1).map((from, i) => ({ from, to: points[i + 1]! }))
    const anchors = orderedSupports.map((x, i): AttachPoint => {
      let j = 0
      while (j < profile.length - 2 && profile[j + 1]![0] <= x) j++
      const [ax, ay] = profile[j]!,
        [bx, by] = profile[j + 1]!
      const y = ay + (by - ay) * ((x - ax) / (bx - ax))
      return {
        objectId: id,
        pointId: 'bay-' + bay + '-support-' + i,
        localPosition: [x, y, z],
        localNormal: [0, 1, 0],
        localForward: [0, 0, 1]
      }
    })
    return { z, chords, anchors }
  })
  if (
    (base !== undefined &&
      (!Number.isFinite(base) || frames[0]!.anchors.some(({ localPosition }) => localPosition[1] <= base))) ||
    ((levels.length > 0 || crossBrace) && base === undefined) ||
    levels.some(
      (y, i) =>
        !Number.isFinite(y) ||
        y <= base! ||
        (i > 0 && y <= levels[i - 1]!) ||
        frames[0]!.anchors.some(({ localPosition }) => localPosition[1] <= y)
    )
  )
    throw new ModelDocError('E_STRUCTURE_LEVEL', '/levels', 'require ordered occupied levels between base and supports')
  type Member = { kind: 'section' | 'post' | 'span' | 'level' | 'brace'; from: Vec3; to: Vec3 }
  const members: Member[] = []
  for (const [i, frame] of frames.entries()) {
    members.push(...frame.chords.map(({ from, to }): Member => ({ kind: 'section', from, to })))
    const previous = frames[i - 1]
    for (const [j, { localPosition: to }] of frame.anchors.entries()) {
      const [x, y, z] = to
      if (base !== undefined) members.push({ kind: 'post', from: [x, base, z], to })
      if (previous) {
        const other = previous.anchors[j]!.localPosition
        members.push({ kind: 'span', from: other, to })
        for (const h of levels) members.push({ kind: 'level', from: [x, h, other[2]], to: [x, h, z] })
        if (crossBrace && base !== undefined && (j === 0 || j === frame.anchors.length - 1))
          members.push(
            { kind: 'brace', from: [x, base, other[2]], to },
            { kind: 'brace', from: [x, base, z], to: [x, y, other[2]] }
          )
      }
    }
    const [left, right] = [frame.anchors[0]!.localPosition, frame.anchors.at(-1)!.localPosition]
    if (left[0] !== right[0])
      for (const y of levels) members.push({ kind: 'level', from: [left[0], y, left[2]], to: [right[0], y, right[2]] })
  }
  return { pitch, frames, members }
}
