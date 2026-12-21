import type { Vec3 } from '@framegantry/schema'
import { area, checkSection, distance, refuseSolid, roundSection, type XY, type Fillet } from './section.ts'

type Revolve = {
  kind: 'revolve'
  radiusHeight: XY[]
  axis: Vec3
  divisions: number
  profile: 'open' | 'closed'
  caps: 'none' | 'start' | 'end' | 'both'
  hardVertices: number[]
  bands: string[]
  fillets: Fillet[]
}
type Extrude = {
  kind: 'extrude'
  section: { outer: XY[]; holes: XY[][] }
  totalDepth: number
  edge?: { lateral: number; axial: number; steps: number }
}
export type ProfileInput = Revolve | Extrude
export type Band = { start: number; count: number; slot: string; source: string }
export function solidAxis(T: any, axis: Vec3) {
  if (
    axis.length !== 3 ||
    !axis.every(Number.isFinite) ||
    !Math.hypot(...axis) ||
    !Number.isFinite(Math.hypot(...axis))
  )
    refuseSolid('invalid axis')
  return new T.Vector3(...axis).normalize()
}
function revolve(T: any, input: Revolve) {
  const { radiusHeight, axis, divisions, profile, caps, hardVertices, bands, fillets } = input
  const spin = solidAxis(T, axis)
  const closed = profile === 'closed'
  if (
    !['closed', 'open'].includes(profile) ||
    !['start', 'end', 'none', 'both'].includes(caps) ||
    (closed && caps !== 'none') ||
    !Number.isSafeInteger(divisions) ||
    divisions < 3 ||
    radiusHeight.some(([r], i) => r < 0 || (r === 0 && (closed || (i !== 0 && i !== radiusHeight.length - 1)))) ||
    (closed && area(radiusHeight) <= 0) ||
    bands.length !== radiusHeight.length - (closed ? 0 : 1) ||
    bands.some((s) => !s.trim()) ||
    hardVertices.some((i) => !Number.isSafeInteger(i) || i < 0 || i >= radiusHeight.length) ||
    new Set(hardVertices).size !== hardVertices.length
  )
    refuseSolid('invalid revolve parameters')
  const { rows, sources, vertices } = roundSection(radiusHeight, closed, fillets)
  if (closed) rows.push(rows[0]!)
  if (rows.some(([r]) => r < 0)) refuseSolid('fillet crosses axis')
  const hard = new Set(hardVertices.map((i) => vertices[i]!))
  if ((caps === 'start' || caps === 'both') && rows[0]![0]) {
    rows.unshift([0, rows[0]![1]])
    sources.unshift({ edge: -1, slot: 'start' })
    const indices = [...hard]
    hard.clear()
    for (const index of indices) hard.add(index + 1)
    hard.add(1)
  }
  if ((caps === 'end' || caps === 'both') && rows.at(-1)![0]) {
    hard.add(rows.length - 1)
    rows.push([0, rows.at(-1)![1]])
    sources.push({ edge: -2, slot: 'end' })
  }
  if (!closed) checkSection([rows], false)
  const n = rows.length
  if (!Number.isSafeInteger(6 * divisions * (n - 1))) refuseSolid('unsupported index count')
  const lengths = [0]
  const normals = sources.map((_, i) => {
    const a = rows[i]!,
      b = rows[i + 1]!
    if (a[0] === 0 && b[0] === 0) refuseSolid('degenerate axial strip')
    lengths.push(lengths[i]! + distance(a, b))
    return new T.Vector2(b[1] - a[1], a[0] - b[0]).normalize()
  })
  const lathe = new T.LatheGeometry(
    rows.map((p) => new T.Vector2(...p)),
    divisions
  )
  const positions: number[] = [],
    uv: number[] = [],
    normal: number[] = [],
    groups: Band[] = []
  try {
    for (const [i, source] of sources.entries()) {
      const start = positions.length / 3
      const append = (offset: number) => {
        const index = lathe.index.getX(offset)
        const row = index % n,
          step = Math.floor(index / n)
        const k = step === divisions ? row : index
        const vertex = new T.Vector3().fromBufferAttribute(lathe.attributes.position, k)
        const next = row === i ? i - 1 : i + 1
        const adjacent = closed ? normals[(next + normals.length) % normals.length] : normals[next]
        const v = normals[i]!.clone()
        if (adjacent && !hard.has(closed && row === n - 1 ? 0 : row)) v.add(adjacent).normalize()
        const angle = step === divisions ? 0 : (step / divisions) * 2 * Math.PI
        positions.push(...vertex.toArray())
        uv.push(step / divisions, lengths[row]! / lengths[n - 1]!)
        normal.push(v.x * Math.sin(angle), v.y, v.x * Math.cos(angle))
      }
      for (let j = 0; j < divisions; j++) {
        const offset = (j * (n - 1) + i) * 6
        if (rows[i]![0] > 0) for (let k = 0; k < 3; k++) append(offset + k)
        if (rows[i + 1]![0] > 0) for (let k = 3; k < 6; k++) append(offset + k)
      }
      groups.push({
        start,
        count: positions.length / 3 - start,
        source: 'profile/' + source.edge,
        slot: source.slot ?? bands[source.edge]!
      })
    }
  } finally {
    lathe.dispose()
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normal, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), spin))
  return { geometry, groups }
}

function extrusion(T: any, { section, totalDepth, edge }: Extrude) {
  const { lateral = 0, axial = 0, steps = 1 } = edge ?? {}
  const bevel = lateral > 0
  const depth = totalDepth - 2 * axial
  if (
    ![totalDepth, lateral, axial].every(Number.isFinite) ||
    lateral < 0 ||
    axial < 0 ||
    depth <= 0 ||
    bevel !== axial > 0 ||
    !Number.isSafeInteger(steps) ||
    steps < 1
  )
    refuseSolid('invalid bevel or depth')
  const rings = [section.outer, ...section.holes].map((r) => r.map(([x, y]): XY => [Math.fround(x), Math.fround(y)]))
  checkSection(rings)
  // Three 将外轮廓排为顺时针、孔排为逆时针。提前固定方向，才能按实际生成顺序追溯每条边。
  if (rings.some((r, i) => (i ? area(r) <= 0 : area(r) >= 0)))
    refuseSolid('outer must be clockwise, holes counterclockwise')
  const toVectors = (ring: XY[]) => ring.map((p) => new T.Vector2(...p))
  const shape = new T.Shape(toVectors(rings[0]!))
  shape.holes = rings.slice(1).map((r) => new T.Path(toVectors(r)))
  const segments = bevel ? steps : 0
  const geometry = new T.ExtrudeGeometry(shape, {
    steps: 1,
    depth,
    bevelEnabled: bevel,
    bevelSegments: segments,
    bevelSize: lateral,
    bevelThickness: axial
  })
  try {
    geometry.translate(0, 0, axial)
    const { position, uv } = geometry.attributes
    const cap = geometry.groups[0].count / 2
    if (!Number.isSafeInteger(cap) || !cap || cap % 3) refuseSolid('incomplete cap')
    const groups: Band[] = [
      { start: 0, count: cap, slot: 'back', source: 'cap/back' },
      { start: cap, count: cap, slot: 'front', source: 'cap/front' }
    ]
    for (let i = 0; i < 2 * cap; i++) uv.setXY(i, position.getX(i), position.getY(i))
    const layers = 1 + 2 * segments
    const sections = Array.from({ length: layers + 1 }, () => rings.map(() => [] as XY[]))
    let offset = 2 * cap
    const xy = (i: number): XY => [position.getX(i), position.getY(i)]
    for (const [index, ring] of rings.entries()) {
      const label = index ? 'hole/' + (index - 1) : 'outer'
      let arc = 0
      for (let j = ring.length - 1; j >= 0; j--) {
        const k = (j + ring.length - 1) % ring.length
        const length = distance(ring[j]!, ring[k]!)
        if (distance(xy(offset), ring[j]!) || distance(xy(offset + 1), ring[k]!)) refuseSolid('untraceable ring')
        for (let s = 0; s < layers; s++) {
          const lower = xy(offset),
            upper = xy(offset + 5)
          const next = xy(offset + 1)
          if (
            (next[0] - lower[0]) * (ring[k]![0] - ring[j]![0]) + (next[1] - lower[1]) * (ring[k]![1] - ring[j]![1]) <=
            0
          )
            refuseSolid('collapsed bevel')
          sections[s]![index]![j] = lower
          if (s === layers - 1) sections[s + 1]![index]![j] = upper
          const slot = s === segments ? label : label + (s < segments ? '/back' : '/front')
          groups.push({ start: offset, count: 6, source: label + '/edge/' + j + '/layer/' + s, slot })
          for (let i = 0; i < 6; i++)
            uv.setXY(offset + i, arc + ([1, 3, 4].includes(i) ? length : 0), position.getZ(offset + i))
          offset += 6
        }
        arc += length
      }
    }
    if (offset !== position.count) refuseSolid('unassigned wall')
    for (const rings of sections) {
      checkSection(rings)
      if (rings.some((ring, i) => (i ? area(ring) <= 0 : area(ring) >= 0))) refuseSolid('collapsed section')
    }
    return { geometry, groups }
  } catch (error) {
    geometry.dispose()
    throw error
  }
}
export function profileGeometry(T: any, input: ProfileInput) {
  const { geometry, groups } =
    input.kind === 'extrude'
      ? extrusion(T, input)
      : input.kind === 'revolve'
        ? revolve(T, input)
        : refuseSolid('unknown profile')
  geometry.clearGroups()
  for (const [i, g] of groups.entries()) geometry.addGroup(g.start, g.count, i)
  const { position, normal, uv } = geometry.attributes
  if (
    ![position, normal, uv].every((a) => a.array.every(Number.isFinite)) ||
    !groups.every((g) => g.count > 0 && g.count % 3 === 0)
  ) {
    geometry.dispose()
    refuseSolid('unrepresentable geometry')
  }
  return { geometry, groups }
}
