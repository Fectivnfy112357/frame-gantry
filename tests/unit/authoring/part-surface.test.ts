import assert from 'node:assert/strict'
import test from 'node:test'
import { solvePartSurface } from '../../../packages/engine/authoring/src/geometry/part-surface.ts'
import { projectedOutlineCache } from '../../../packages/engine/authoring/src/geometry/projected-outline.ts'
import { compositeMaterials, compositeTiled, inspectMaterials } from '../../../packages/engine/raster/src/material.ts'

const viewport = { width: 100, height: 100, seed: 71 }
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, a + ' != ' + b)

test('carrier and attached families follow the same curved projection and inverse without rotating the light', () => {
  const slots = {
    support: 'ellipse',
    supportRadius: 0.3,
    surfaceCrown: 0.48,
    surfaceGroups: [
      { id: 'inside', count: 1, startAngle: 85, radius: 0.12, lift: 0.015, finish: 'relief' },
      { id: 'outside', count: 1, startAngle: -90, radius: 0.37, lift: 0, finish: 'relief' }
    ]
  }
  const poses = [0, 35, -35].map((t) => solvePartSurface({ ...slots, surfaceTilt: t }, viewport))
  for (const [idx, result] of poses.entries()) {
    const angle = ([0, 35, -35][idx]! * Math.PI) / 180
    const expected = [
      [0, 7.2],
      [12 * Math.sin((85 * Math.PI) / 180), (0.48 * (30 - 144 / 30)) / 2 + 1.5],
      [-37, 0.48 * (30 - 37)]
    ]
    assert.deepEqual(
      result.map(({ id }) => id),
      ['support', 'inside/part-0', 'outside/part-0']
    )
    for (const [j, part] of result.entries()) {
      const [y, z] = expected[j]!
      close(part.root.x, j === 1 ? 50 + 12 * Math.cos((85 * Math.PI) / 180) : 50)
      close(part.root.y, 50 + y! * Math.cos(angle) - z! * Math.sin(angle))
      const sample = part.projection(part.root.x, part.root.y)
      close(sample.point[1], 50 + y!)
      close(sample.depth, y! * Math.sin(angle) + z! * Math.cos(angle))
      if (j) assert.deepEqual(part.relief?.light, [-115, 40])
      for (const p of part.contours[0]!.points) {
        const sample = part.projection(...p)
        assert.ok(sample.point.every(Number.isFinite))
      }
    }
  }
  assert.notDeepEqual(poses[1]![0]!.contours[0]!.points, poses[0]![0]!.contours[0]!.points)
  assert.notDeepEqual(poses[1]![1]!.angle, poses[0]![1]!.angle)
})

test('at one screen sample the nearer colored fragment changes with inclination, regardless of declaration order', () => {
  const sameShape = {
    count: 1,
    radius: 0.24,
    startAngle: -90,
    orientation: 'fixed',
    partTurn: 180,
    length: 0.45,
    width: 0.2,
    band: 0,
    profile: [0.72, 0.72]
  }
  const groups = [
    { id: 'red', lift: 0.0664, rise: 0.14, ...sameShape },
    { id: 'blue', lift: 0.1336, rise: -0.14, ...sameShape }
  ]
  const scene = (tilt: number, reversed: boolean) => ({
    width: 100,
    height: 100,
    subsamples: 1 as const,
    layers: solvePartSurface(
      { surfaceGroups: reversed ? [...groups].reverse() : groups, surfaceTilt: tilt },
      viewport
    ).map((p) => ({
      id: p.id,
      contour: p.contours[0]!.points,
      colors: [p.id.startsWith('red') ? '#ff0000' : '#0000ff'],
      projection: p.projection
    }))
  })
  const pixel = 50 * 100 + 50
  for (const [tilt, winner] of [
    [30, 'red'],
    [-30, 'blue']
  ] as const) {
    const result = scene(tilt, false)
    // Verify both parts would paint this pixel when isolated, then test actual visible contribution.
    for (const layer of result.layers)
      assert.equal(inspectMaterials({ ...result, layers: [layer] }, layer.id).contribution[pixel], 1)
    assert.equal(inspectMaterials(result, winner + '/part-0').contribution[pixel], 1)
    const loser = winner === 'red' ? 'blue' : 'red'
    assert.equal(inspectMaterials(result, loser + '/part-0').contribution[pixel], 0)
    assert.deepEqual(compositeMaterials(result), compositeTiled(result, true).image)
    assert.deepEqual(compositeMaterials(result), compositeMaterials(scene(tilt, true)))
    assert.deepEqual(
      compositeMaterials(result),
      compositeMaterials({ ...result, layers: [...result.layers].reverse() })
    )
  }
})

test('共享波面绕过起点与终点同相的长边陷阱，投影误差受细分约束', () => {
  const sheet = { id: 'sheet', count: 1, radius: 0, length: 0.32, width: 0.2, profile: [0.5, 0.5], band: 0 }
  const slope = Math.PI / 6
  const [part] = solvePartSurface(
    { surfaceTilt: 30, surfaceWaves: [{ angle: 0, period: 0.04, height: 0.03 }], surfaceGroups: [sheet] },
    viewport
  )
  const points = part!.contours[0]!.points
  let peak = 0
  for (const [i, [x, y]] of points.entries()) {
    const [bx, by] = points[(i + 1) % points.length]!
    if (x === bx) continue
    const mid = (bx + x) / 2,
      projected = (y + by) / 2
    const shift = -1.5 * Math.sin((2 * Math.PI * (mid - 50)) / 4)
    peak = Math.max(peak, Math.abs(shift))
    assert.ok(Math.abs(projected - (50 + Math.sign(projected - 50) * 10 * Math.cos(slope) + shift)) <= 0.12500001)
  }
  assert.ok(peak > 1.3)
})

test('surface parts reject unknown geometry, unsupported overrides and overfull layouts including disabled groups', () => {
  for (const [slots, path] of [
    [{ surfaceGroups: [{ id: 'a', contour: [] }] }, 'surfaceGroups/0/contour'],
    [{ surfaceGroups: [{ id: 'a' }, { id: 'a' }] }, 'surfaceGroups/1/id'],
    [{ surfaceGroups: [{ id: 'a', count: 1.5 }] }, 'surfaceGroups/0/count'],
    [{ surfaceGroups: [{ id: 'a', rise: 0.15 }] }, 'surfaceGroups/0/rise'],
    [{ surfaceGroups: [{ id: 'a', visible: 1 }] }, 'surfaceGroups/0/visible'],
    [{ surfaceGroups: [{ id: 'a' }], layoutAspect: 0.7 }, 'layoutAspect'],
    [{ surfaceGroups: ['a', 'b', 'c', 'd'].map((id) => ({ id, visible: false, count: 384 })) }, 'surfaceGroups']
  ] as const)
    assert.throws(() => solvePartSurface(slots, viewport), { code: 'E_AUTHORING_PART_PATTERN', path: '/slots/' + path })
  const base = {
    support: 'ellipse',
    surfaceTilt: 40,
    surfaceGroups: [
      { id: 'x', variation: 0.4 },
      { id: 'y', variation: 0.2 }
    ]
  }
  const full = solvePartSurface(base, viewport)
  const isolated = solvePartSurface(
    { ...base, surfaceGroups: [{ ...base.surfaceGroups[0], visible: false }, base.surfaceGroups[1]] },
    viewport
  )
  assert.deepEqual(
    full.filter((part) => !part.id.startsWith('x/')).map(({ projection: _, ...part }) => part),
    isolated.map(({ projection: _, ...part }) => part)
  )
})

test('longitudinal arch keeps root and tip fixed while moving actual contour and depth, not just light', () => {
  const part = {
    id: 'strip',
    finish: 'relief',
    orientation: 'fixed',
    count: 1,
    radius: 0,
    length: 0.3,
    width: 0.1,
    profile: [0.6, 0.6, 0.6]
  }
  const doc = { surfaceTilt: 32, centerX: 0.3, centerY: 0.5 }
  const flat = solvePartSurface({ ...doc, surfaceGroups: [part] }, viewport)[0]!
  const flex = solvePartSurface({ ...doc, surfaceGroups: [{ ...part, surfaceFlex: 0.7 }] }, viewport)[0]!
  assert.deepEqual(flex.root, flat.root)
  const a = flat.contours[0]!.points,
    b = flex.contours[0]!.points
  for (const [i, point] of a.entries()) {
    const bend = ((0.7 * 30) / (2 * Math.PI)) * (1 - Math.cos((2 * Math.PI * (point[0] - 30)) / 30))
    assert.ok(Math.abs(b[i]![1] - point[1] + Math.sin((32 * Math.PI) / 180) * bend) < 1e-8)
  }
  assert.ok(b.findIndex(([x, y], i) => x > 40 && x < 49 && Math.abs(y - a[i]![1]) > 2) >= 0)
  const aMid = flat.projection(45, 50)
  const mid = flex.projection(45, 50 - ((0.7 * 30) / Math.PI) * Math.sin((32 * Math.PI) / 180))
  assert.ok(Math.abs(mid.point[1] - aMid.point[1]) < 1e-8)
  assert.ok(mid.depth - aMid.depth > 5)
  assert.throws(
    () =>
      solvePartSurface(
        { surfaceTilt: 50, surfaceCrown: 0.6, surfaceGroups: [{ ...part, surfaceFlex: 0.8 }] },
        viewport
      ),
    { path: '/slots/surfaceGroups/0/surfaceFlex' }
  )
})

test('cross-section twist lifts opposite sides and leaves the middle line and ends fixed', () => {
  const part = {
    id: 'strip',
    finish: 'relief',
    orientation: 'fixed',
    count: 1,
    radius: 0,
    length: 0.3,
    width: 0.1,
    profile: [0.6, 0.6, 0.6]
  }
  const doc = { surfaceTilt: 32, centerX: 0.3, centerY: 0.5 }
  const partAt = (surfaceTwist: number) =>
    solvePartSurface({ ...doc, surfaceGroups: [{ ...part, surfaceTwist }] }, viewport)[0]!
  const flat = partAt(0),
    twist = partAt(0.6)
  assert.deepEqual(twist.root, flat.root)
  const center = flat.projection(45, 50),
    twisted = twist.projection(45, 50)
  assert.deepEqual(twisted.point, center.point)
  assert.equal(twisted.depth, center.depth)
  assert.notDeepEqual(twisted.normal, center.normal)
  assert.notDeepEqual(twisted.inverseY, center.inverseY)
  close(twisted.inverseY[1], 1 / (Math.cos((32 * Math.PI) / 180) - 0.6 * Math.sin((32 * Math.PI) / 180)))
  const a = flat.contours[0]!.points,
    b = twist.contours[0]!.points
  for (const [i, [x, y]] of a.entries()) {
    const diff = b[i]![1] - y
    if (x === 30 || x === 60) assert.ok(Math.abs(diff) < 1e-8)
    if (x > 42 && x < 47) assert.ok((y - 50) * diff < 0)
  }
  assert.throws(
    () =>
      solvePartSurface(
        { surfaceTilt: 50, surfaceCrown: 0.6, surfaceGroups: [{ ...part, surfaceTwist: 0.65 }] },
        viewport
      ),
    { path: '/slots/surfaceGroups' }
  )
})

test('radial material shares a single physical interval across different parts and rejects inversion', () => {
  const spec = { surfaceGroups: [{ id: 'a', count: 2, radialMaterial: { to: 'positive', inner: 0.1, outer: 0.3 } }] }
  const parts = solvePartSurface(spec, viewport)
  assert.deepEqual(parts[0]!.materialEllipse, { center: [50, 50], innerRadius: 10, radius: 30 })
  assert.deepEqual(parts[0]!.materialEllipse, parts[1]!.materialEllipse)
  assert.equal(parts[1]!.rim, 'positive')
  assert.throws(
    () =>
      solvePartSurface(
        { surfaceGroups: [{ ...spec.surfaceGroups[0], radialMaterial: { to: 'positive', inner: 0.3, outer: 0.1 } }] },
        viewport
      ),
    { path: '/slots/surfaceGroups/0/radialMaterial/outer' }
  )
})

test('shared radial band raises only the attached annulus and welds its edges back to the carrier', () => {
  const group = (id: string, radius: number) => ({ id, count: 1, radius, orientation: 'fixed' })
  const doc = {
    surfaceCrown: 0.2,
    support: 'ellipse',
    supportRadius: 0.4,
    surfaceGroups: [group('inner', 0.1), group('band', 0.28), group('seam', 0.36)]
  }
  const flat = solvePartSurface(doc, viewport)
  const raised = solvePartSurface({ ...doc, surfaceRings: [{ at: 0.7, span: 0.2, height: 0.1 }] }, viewport)
  for (const [i, p] of raised.entries()) {
    assert.deepEqual(p.root, flat[i]!.root)
    const z = p.projection(p.root.x, p.root.y).depth - flat[i]!.projection(p.root.x, p.root.y).depth
    if (p.id.startsWith('band')) assert.ok(Math.abs(z - 4) < 1e-8)
    else assert.ok(Math.abs(z) < 1e-8)
  }
  assert.throws(
    () =>
      solvePartSurface(
        {
          ...doc,
          surfaceRings: [
            { at: 0.7, span: 0.2 },
            { at: 0.6, span: 0.2 }
          ]
        },
        viewport
      ),
    { path: '/slots/surfaceRings' }
  )
})

test('centerline bulge produces symmetric true depth taper across the body without shifting ends', () => {
  const part = {
    id: 'body',
    finish: 'relief',
    orientation: 'fixed',
    count: 1,
    radius: 0,
    length: 0.3,
    width: 0.12,
    profile: [0.8, 0.8, 0.8]
  }
  const doc = { centerX: 0.3, centerY: 0.5 }
  const base = solvePartSurface({ ...doc, surfaceGroups: [part] }, viewport)[0]!
  const rounded = solvePartSurface({ ...doc, surfaceGroups: [{ ...part, surfaceBulge: 0.7 }] }, viewport)[0]!
  const at = (x: number, y: number) => rounded.projection(x, y).depth - base.projection(x, y).depth
  assert.ok(Math.abs(at(45, 50) - 0.7 * 6) < 1e-9)
  assert.ok(at(45, 56) > 0 && at(45, 56) < at(45, 50))
  assert.ok(Math.abs(at(45, 44) - at(45, 56)) < 1e-9)
  assert.equal(at(30, 50), 0)
  assert.equal(at(60, 50), 0)
  assert.throws(() => solvePartSurface({ ...doc, surfaceGroups: [{ ...part, surfaceBulge: 1 }] }, viewport), {
    path: '/slots/surfaceGroups/0/surfaceBulge'
  })
})

test('局部弧段保留缺口，一组的连续长度与偏转变化不影响另一组', () => {
  const scale = {
    id: 'scale',
    count: 3,
    startAngle: 0,
    sweepAngle: 180,
    radius: 0.2,
    length: 0.1,
    finish: 'relief',
    progression: [
      { length: 0.5, turn: 15 },
      { length: 1.5, turn: -15 }
    ]
  }
  const pin = { id: 'hub', count: 1, radius: 0 }
  const solve = (group: Record<string, unknown>) => solvePartSurface({ surfaceGroups: [group, pin] }, viewport)
  const [hub, first, mid, last] = solve(scale)
  close(first!.root.x, 50 + 10 * Math.sqrt(3))
  close(first!.root.y, 60)
  close(mid!.root.x, 50)
  close(mid!.root.y, 70)
  close(last!.root.y, 60)
  close(first!.angle, Math.PI / 4)
  close(last!.angle, (3 * Math.PI) / 4)
  close(first!.relief!.length, 5)
  close(mid!.relief!.length, 10)
  close(last!.relief!.length, 15)
  assert.deepEqual(hub!.contours, solve({ ...scale, sweepAngle: 360 })[0]!.contours)
  assert.throws(() => solve({ ...scale, distribution: 'spiral' }), /sweepAngle/)
  assert.throws(() => solve({ ...scale, progression: [{}, { width: -1 }] }), /progression\/1\/width/)
  assert.throws(() => solve({ ...scale, progression: [{}, { pixel: 1 }] }), /progression/)
})

test('区域内纹带从作者输入传递到投影后的真实像素，禁用组也校验局部坐标', () => {
  const g = {
    id: 'rail',
    count: 1,
    radius: 0,
    length: 0.4,
    width: 0.16,
    profile: [0.5, 0.5],
    finish: 'relief',
    reliefStrength: 0
  }
  const m = { start: 0.1, end: 0.9, from: 0, to: 0, width: 0.4, gain: 0.5 }
  const run = (group: Record<string, unknown>) =>
    solvePartSurface({ surfaceTilt: 10, surfaceGroups: [group] }, viewport)[0]!
  const draw = (group: Record<string, unknown>) => {
    const p = run(group)
    return compositeTiled({
      width: 100,
      height: 100,
      layers: [{ colors: ['#888888'], contour: p.contours[0]!.points, projection: p.projection, relief: p.relief }]
    }).image
  }
  const marked = { ...g, marks: [m] }
  assert.notDeepEqual(draw(marked).data, draw(g).data)
  assert.deepEqual(run(marked).contours, run(g).contours)
  assert.throws(() => run({ ...g, visible: false, marks: [{ ...m, end: 0 }] }), {
    path: '/slots/surfaceGroups/0/marks/0/end'
  })
  assert.throws(() => run({ ...marked, finish: 'flat' }), /relief/)
})

test('附着组逐个跟随父件截面和曲面深度，父件隐藏时不漂移', () => {
  const rails = {
    id: 'rails',
    count: 2,
    radius: 0.1,
    length: 0.3,
    width: 0.1,
    profile: [0.5, 0.5],
    rise: 0.1,
    surfaceFlex: 0.22,
    finish: 'relief'
  }
  const tabs = {
    id: 'tabs',
    attach: { group: 'rails', at: 0.5, across: 1 },
    length: 0.1,
    width: 0.02,
    partTurn: 90,
    finish: 'relief'
  }
  const solve = (parent: Record<string, unknown>, child: Record<string, unknown> = tabs) =>
    solvePartSurface({ surfaceTilt: 24, surfaceCrown: 0.12, surfaceGroups: [parent, child] }, viewport)
  const parts = solve(rails)
  assert.deepEqual(
    parts.map((p) => p.id),
    ['rails/part-0', 'rails/part-1', 'tabs/part-0', 'tabs/part-1']
  )
  for (let i = 0; i < 2; i++) {
    const p = parts[i]!,
      q = parts[i + 2]!
    const [x, y] = p.contours[0]!.points[16]!
    close(q.root.x, x)
    close(q.root.y, y)
    close(q.projection(x, y).depth, p.projection(x, y).depth)
    close(q.relief!.direction[1], i === 0 ? 1 : -1)
  }
  const [child] = solve({ ...rails, visible: false })
  assert.deepEqual(child!.contours, parts[2]!.contours)
  close(solve({ ...rails, length: 0.4 })[2]!.root.x, 80)
  close(solve({ ...rails, startAngle: 90 })[2]!.root.x, 45)
  assert.throws(() => solve(rails, { ...tabs, count: 2 }), /count/)
  assert.throws(() => solve(rails, { ...tabs, attach: { group: 'tabs', at: 0.5 } }), /attach/)
  assert.throws(() => solve(rails, { ...tabs, attach: { group: 'rails', at: 1.1 } }), /attach/)
})

test('沿主轴重复附着可串联，渐变在每个父件重启，隐藏实例仍受预算保护', () => {
  const rail = { id: 'frame', count: 2, radius: 0, length: 0.4, profile: [0.1, 0.1], band: 0 }
  const row = {
    id: 'row',
    attach: { group: 'frame', at: 0.25, until: 0.75, repeat: 3 },
    length: 0.1,
    finish: 'relief',
    progression: [{ length: 1 }, { length: 0.5 }],
    partTurn: 90
  }
  const tip = { id: 'tip', attach: { group: 'row', at: 1 }, length: 0.01, band: 0 }
  const rows = solvePartSurface({ surfaceGroups: [rail, row, tip] }, viewport)
  assert.equal(rows.length, 14)
  for (let i = 0; i < 6; i++) {
    const branch = rows[i + 2]!,
      end = rows[i + 8]!
    close(branch.root.x, [60, 70, 80, 40, 30, 20][i]!)
    close(branch.root.y, 50)
    close(end.root.x, branch.root.x)
    close(end.root.y, [60, 57.5, 55, 40, 42.5, 45][i]!)
  }
  for (const change of [{ repeat: 0 }, { repeat: 1.5 }, { until: 0 }, { repeat: 300 }]) {
    assert.throws(
      () =>
        solvePartSurface(
          { surfaceGroups: [rail, { ...row, visible: false, attach: { ...row.attach, ...change } }] },
          viewport
        ),
      /attach/
    )
  }
  assert.throws(
    () => solvePartSurface({ surfaceGroups: [rail, { ...row, attach: { group: 'frame' } }] }, viewport),
    /progression/
  )
})

test('区域在零度两侧按角距共同变形，重叠有界，域外和未选组保持原位', () => {
  const surfaceGroups = ['a', 'b', 'c'].map((id, i) => ({
    id,
    count: 4,
    length: 0.2,
    startAngle: [350, 10, 0][i],
    finish: 'relief'
  }))
  const region = { groups: ['a', 'b'], center: 0, halfSpan: 20, length: 1.4, width: 0.6, turn: 30 }
  const before = solvePartSurface({ surfaceGroups }, viewport)
  const after = solvePartSurface({ surfaceGroups, regions: [region] }, viewport)
  for (const [i, p] of after.entries()) {
    const base = before[i]!
    assert.deepEqual(p.root, base.root)
    if (i === 0 || i === 4) {
      close(p.relief!.length, 24)
      close(p.relief!.width, base.relief!.width * 0.8)
      close(p.angle - base.angle, Math.PI / 12)
    } else assert.deepEqual(p.contours, base.contours)
  }
  const peak = { ...region, center: -10 }
  close(solvePartSurface({ surfaceGroups, regions: [peak, peak] }, viewport)[0]!.relief!.length, 28)
  for (const bad of [
    { groups: ['missing'] },
    { groups: ['a', 'a'] },
    { halfSpan: 0 },
    { turn: 100 },
    { center: NaN },
    { typo: 1 }
  ])
    assert.throws(
      () => solvePartSurface({ surfaceGroups, regions: [{ ...region, ...bad }] }, viewport),
      /E_AUTHORING_PART_PATTERN/
    )
})

test('隐藏的弯轴把区域缩放传给附着位置，子组不能再声明区域', () => {
  const axis = { id: 'axis', visible: false, count: 1, radius: 0, length: 0.3, spine: [0, 0.2, 0], profile: [0.2, 0.2] }
  const node = { id: 'node', attach: { group: 'axis', at: 0.5 }, length: 0.02 }
  const surfaceGroups = [axis, node]
  const region = { groups: ['axis'], center: 0, halfSpan: 50, length: 1.5, width: 0.5 }
  const [child] = solvePartSurface({ surfaceGroups, regions: [region] }, viewport)
  close(child!.root.x, 72.5)
  close(child!.root.y, 53)
  assert.throws(
    () => solvePartSurface({ surfaceGroups, regions: [{ ...region, groups: ['node'] }] }, viewport),
    /regions/
  )
  assert.throws(
    () =>
      solvePartSurface(
        { surfaceGroups: [{ ...axis, finish: 'relief', coats: [{ material: 'primary', opacity: 2 }] }] },
        viewport
      ),
    /coats/
  )
})

test('附着跨越弯轴的截面时朝向连续，根部仍贴住实际边缘', () => {
  const axis = {
    id: 'axis',
    count: 1,
    radius: 0,
    length: 0.36,
    width: 0.04,
    profile: [0.5, 0.5],
    spine: [0, 0.22, 0],
    startAngle: 179,
    cap: 'round'
  }
  const solve = (at: number) =>
    solvePartSurface(
      {
        surfaceGroups: [axis, { id: 'tab', attach: { group: 'axis', at, across: 1 }, length: 0.08, finish: 'relief' }]
      },
      viewport
    )
  const [parent, child] = solve(0.5)
  const [x, y] = parent!.contours[0]!.points[16]!
  close(child!.root.x, x)
  close(child!.root.y, y)
  const [dx, dy] = child!.relief!.direction
  close(dx, Math.cos((179 * Math.PI) / 180))
  close(dy, Math.sin((179 * Math.PI) / 180))
  for (const t of [0.25, 0.5, 0.75]) {
    const [ax, ay] = solve(t - 1e-7)[1]!.relief!.direction
    const [bx, by] = solve(t + 1e-7)[1]!.relief!.direction
    assert.ok(Math.hypot(ax - bx, ay - by) < 1e-5)
  }
})

test('连续波面统一改变轮廓、法向和附着深度，逆投影还原同一材质点', () => {
  const parent = { id: 'sheet', count: 1, radius: 0, length: 0.4, width: 0.2, profile: [0.5, 0.5], finish: 'relief' }
  const child = { id: 'tab', attach: { group: 'sheet', at: 0.5 }, length: 0.05, finish: 'relief' }
  const spec = { surfaceGroups: [parent, child], surfaceTilt: 30 }
  const wave = { angle: 0, period: 0.8, height: 0.04, phase: 0 }
  const [a, b] = solvePartSurface({ ...spec, surfaceWaves: [wave] }, viewport)
  close(b!.root.x, 70)
  close(b!.root.y, 48)
  const projected = a!.projection(70, 48)
  close(projected.point[1], 50)
  close(projected.depth, 4 * Math.cos(Math.PI / 6))
  close(b!.projection(70, 48).depth, projected.depth)
  close(a!.projection(50, 50).normal[0], -Math.PI / 10)
  const p = a!.projection(56, 48)
  close((a!.projection(56.0001, 48).point[1] - a!.projection(55.9999, 48).point[1]) / 0.0002, p.inverseY[0])
  close((a!.projection(56, 48.0001).point[1] - a!.projection(56, 47.9999).point[1]) / 0.0002, p.inverseY[1])
  const changed = solvePartSurface(
    { ...spec, surfaceWaves: [wave, { ...wave, angle: 90, period: 0.22, height: 0.01 }] },
    viewport
  )[0]!
  assert.ok(changed.contours[0]!.points.length > 66)
  for (const bad of [
    [],
    [{ ...wave, period: 0 }],
    [{ ...wave, angle: 90, period: 0.12, height: 0.08 }],
    [{ ...wave, other: 12 }],
    Array(7).fill(wave)
  ])
    assert.throws(() => solvePartSurface({ ...spec, surfaceWaves: bad }, viewport), /E_AUTHORING_PART_PATTERN/)
  for (const field of [{ along: 0, across: 0 }, { along: NaN }, { along: 1, weight: -1 }, { along: 1, extra: 0 }]) {
    assert.throws(
      () =>
        solvePartSurface(
          { surfaceGroups: [{ ...parent, visible: false, coats: [{ material: 'positive', waves: [field] }] }] },
          viewport
        ),
      /waves/
    )
  }
})

test('弧长附着按选定边界折线积分，端帽不占区间且不改变默认截面语义', () => {
  const axis = {
    id: 'axis',
    count: 1,
    radius: 0,
    length: 0.38,
    width: 0.08,
    profile: [
      [0.25, 0.6],
      [0.64, 0.25],
      [0.36, 0.5]
    ],
    spine: [0, 0.4, -0.19, 0.35],
    cap: 'round'
  }
  const across = -0.4
  const solve = (spacing?: string) =>
    solvePartSurface(
      {
        surfaceGroups: [
          axis,
          {
            id: 'tabs',
            length: 0.04,
            band: 0,
            attach: { group: 'axis', spacing, across, at: 0, until: 1, repeat: 5 }
          }
        ]
      },
      viewport
    )
  const [parent, ...children] = solve('arc')
  const contour = parent!.contours[0]!.points
  const stations = (contour.length - 15) / 2
  const edge = Array.from({ length: stations }, (_, i) => {
    const a = contour[i]!
    const b = contour.at(-1 - i)!
    return { x: (a[0] * (1 + across) + b[0] * (1 - across)) / 2, y: (a[1] * (1 + across) + b[1] * (1 - across)) / 2 }
  })
  const spans = edge.slice(1).map((p, i) => Math.hypot(p.x - edge[i]!.x, p.y - edge[i]!.y))
  const length = spans.reduce((sum, d) => sum + d, 0)
  function independent(at: number) {
    if (at === 0) return edge[0]!
    if (at === 1) return edge.at(-1)!
    let d = at * length
    for (const [i, span] of spans.entries()) {
      if (d <= span) {
        const a = edge[i]!,
          b = edge[i + 1]!
        return { x: a.x + (b.x - a.x) * (d / span), y: a.y + (b.y - a.y) * (d / span) }
      }
      d -= span
    }
    throw new Error('independent open contour exhausted')
  }
  const fallback = solve()
  const geometryOf = (items: typeof fallback) =>
    items.map(({ id, root, angle, contours }) => ({ id, root, angle, contours }))
  assert.deepEqual(geometryOf(fallback), geometryOf(solve('section')))
  for (const [i, child] of children.entries()) {
    const expected = independent(i / 4)
    close(child.root.x, expected.x)
    close(child.root.y, expected.y)
  }
  assert.ok(Math.abs(children[2]!.root.x - fallback[3]!.root.x) > 0.1, 'arc and section differ on a strongly bent path')
  assert.throws(() => solve('uniform'), /attach.*spacing/)
})

test('截面改动重投影本件和附着件，无关件跳过波面投影且结果等于冷算', () => {
  const rail = { id: 'rail', count: 1, radius: 0, startAngle: 0, width: 0.12, profile: [0.5, 0.5], band: 0 }
  const tab = { id: 'tab', attach: { group: 'rail', at: 0.5, across: 1 }, length: 0.06, width: 0.02, band: 0 }
  const witness = { ...rail, id: 'witness', startAngle: 180, radius: 0.26 }
  const slots = {
    surfaceTilt: 25,
    surfaceWaves: [{ angle: 0, period: 0.16, height: 0.026 }],
    surfaceGroups: [rail, tab, witness]
  }
  const cache = projectedOutlineCache()
  let misses = 0
  const observed: typeof cache = (surface, placement, points, compute) =>
    cache(surface, placement, points, () => {
      misses++
      return compute()
    })
  const cold: typeof cache = (_surface, _placement, _points, compute) => compute()
  const first = solvePartSurface(slots, viewport, observed)
  assert.equal(misses, 3)
  const changed = { ...slots, surfaceGroups: [{ ...rail, profile: [0.9, 0.9] }, tab, witness] }
  const edited = solvePartSurface(changed, viewport, observed)
  assert.equal(misses, 5, '仅父件和沿边附着件重新投影')
  assert.notDeepEqual(edited[1]!.root, first[1]!.root)
  assert.deepEqual(edited[2]!.contours, first[2]!.contours)
  const strip = (parts: ReturnType<typeof solvePartSurface>) => parts.map(({ projection: _, ...part }) => part)
  assert.deepEqual(strip(edited), strip(solvePartSurface(changed, viewport, cold)))
  edited[2]!.contours[0]!.points[0]![0] = 999
  assert.deepEqual(
    strip(solvePartSurface(changed, viewport, observed)),
    strip(solvePartSurface(changed, viewport, cold))
  )
  assert.equal(misses, 5, '返回的轮廓和缓存不能相互污染')
  const tilted = { ...changed, surfaceTilt: -25 }
  assert.deepEqual(strip(solvePartSurface(tilted, viewport, observed)), strip(solvePartSurface(tilted, viewport, cold)))
  assert.equal(misses, 8, '公共投影条件变了，三个部件都要重算')
})
