import test from 'node:test'
import assert from 'node:assert/strict'
import { stageDocSchema } from '@framegantry/schema'
import { authoring, stageAssemble } from '@framegantry/authoring'
import { polygonArea, square } from './helpers.ts'
import { signedArea } from '../../../packages/engine/authoring/src/types.ts'

/**
 * geometry/ 的 10 个求解成员。
 * 每条都验三件事：正常结果、默认值生效、越界输入抛**具名**错误。
 */

test('UT-AUTHORING-001 form.path：命令采样、bezier 分支、闭合与弧长对账', () => {
  const squarePath = authoring['form.path']({
    cmds: [['M', 0, 0], ['L', 4, 0], ['L', 4, 4], ['Z']]
  })
  assert.equal(squarePath.closed, true)
  assert.equal(squarePath.points.length, 3)
  assert.ok(Math.abs(squarePath.arcLength - (8 + Math.hypot(4, 4))) < 1e-9, '闭合后周长含回边')

  const curve = authoring['form.path']({
    bezier: {
      points: [
        { x: 0, y: 0 },
        { x: 3, y: 6 },
        { x: 6, y: -6 },
        { x: 9, y: 0 }
      ],
      segments: 8
    }
  })
  assert.equal(curve.points.length, 9)
  assert.equal(curve.closed, false)

  const cubic = authoring['form.path']({
    cmds: [['M', 0, 0], ['C', 2, 4, 6, 4, 8, 0], ['Z']],
    tolerance: 0.05
  })
  assert.ok(cubic.points.length > 6, 'adaptive subdivision adds points')

  assert.throws(() => authoring['form.path']({ cmds: [] }), /E_AUTHORING_PATH_EMPTY/)
  assert.throws(
    () =>
      authoring['form.path']({
        cmds: [['M', 0, 0]],
        bezier: {
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
            { x: 2, y: 0 },
            { x: 3, y: 1 }
          ]
        }
      }),
    /E_AUTHORING_PATH_INPUT/
  )
  assert.throws(
    () =>
      authoring['form.path']({
        cmds: [
          ['M', 0, 0],
          ['L', 1, 1]
        ],
        tolerance: 0
      }),
    /E_AUTHORING_PATH_TOLERANCE/
  )
  assert.throws(
    () =>
      authoring['form.path']({
        cmds: [
          ['M', 0, 0],
          ['X', 1, 1]
        ] as never
      }),
    /E_AUTHORING_PATH_CMD/
  )
})

test('UT-AUTHORING-002 form.offset：外扩/内缩、stroke 环、ribbon 面积闭式', () => {
  const box = square(0, 0, 4, 4)
  const grow = authoring['form.offset']({ path: box, delta: 1 })
  assert.equal(grow.mode, 'offset')
  assert.ok(grow.meta.area > 16)
  const shrink = authoring['form.offset']({ path: box, delta: -0.5 })
  assert.ok(shrink.meta.area < 16)

  const stroke = authoring['form.offset']({ path: box, width: 1, role: 'shadow' })
  assert.equal(stroke.mode, 'stroke')
  assert.equal(stroke.polygons.length, 2, 'outer ring + inner ring')
  assert.equal(stroke.meta.role, 'shadow')

  // 形状侧的闭式对账：直脊线 L=40、半宽 3→0.6 时面积 = (w0+w1)·L
  const centerline = []
  const widths = []
  for (let i = 0; i <= 20; i++) {
    centerline.push({ x: i * 2, y: 0 })
    widths.push(3 - (2.4 * i) / 20)
  }
  const ribbon = authoring['form.offset']({ path: centerline, widths })
  assert.equal(ribbon.mode, 'ribbon')
  assert.equal(ribbon.meta.area.toFixed(6), (3.6 * 40).toFixed(6))
  assert.equal(ribbon.meta.widths?.length, 21)

  assert.throws(() => authoring['form.offset']({ path: box }), /E_AUTHORING_OFFSET_INPUT/)
  assert.throws(() => authoring['form.offset']({ path: box, delta: 0 }), /E_AUTHORING_OFFSET_DELTA/)
  assert.throws(() => authoring['form.offset']({ path: box, widths: [1, 2] }), /E_AUTHORING_OFFSET_PROFILE/)
  assert.throws(() => authoring['form.offset']({ path: box, width: 1 }), /E_AUTHORING_OFFSET_ROLE/)
})

test('凹口横跨另一环的边时，四个顶点均在内部也不能判定为包含', () => {
  const outer = [
    [0, 0],
    [6, 0],
    [6, 6],
    [4, 6],
    [4, 2],
    [2, 2],
    [2, 6],
    [0, 6]
  ] as const
  for (const offset of [0, 1e9]) {
    const a = outer.map(([x, y]) => ({ x: x + offset, y: y + offset }))
    const b = square(1 + offset, 3 + offset, 4, 1)
    const original = structuredClone([a, b])
    // 横条封住凹口，孔面积 2，外环面积 32。交集则是两个不相连的方块。
    for (const [op, areas] of [
      ['union', [32, -2]],
      ['intersect', [1, 1]],
      ['subtract', [26]]
    ] as const) {
      const { polygons } = authoring['form.boolean']({ op, a, b })
      assert.deepEqual(
        polygons.map((p) => signedArea(p.map(({ x, y }) => ({ x: x - offset, y: y - offset })))),
        areas
      )
      assert.deepEqual(authoring['form.boolean']({ op, a: [...a].reverse(), b: [...b].reverse() }).polygons, polygons)
      for (const p of polygons) assert.notDeepEqual(p[0], p.at(-1))
    }
    assert.deepEqual([a, b], original)
  }
})

test('布尔运算拒绝含非有限坐标的轮廓并定位输入点', () => {
  const a = square(0, 0, 2, 2)
  const b = square(1, 1, 2, 2)
  b[2]!.x = NaN
  assert.throws(() => authoring['form.boolean']({ op: 'union', a, b }), {
    code: 'E_AUTHORING_BOOL_INPUT',
    path: '/b/2'
  })
})

test('UT-AUTHORING-003 form.boolean：并/差/交、包含挖洞、失败具名', () => {
  const a = square(0, 0, 4, 4)
  const b = square(2, 2, 4, 4)
  const union = authoring['form.boolean']({ op: 'union', a, b })
  const unionArea = union.polygons.reduce((sum, p) => sum + polygonArea(p), 0)
  assert.ok(Math.abs(unionArea - 28) < 1e-6, 'union area 16+16-4')
  const inter = authoring['form.boolean']({ op: 'intersect', a, b })
  assert.ok(Math.abs(inter.polygons.reduce((sum, p) => sum + polygonArea(p), 0) - 4) < 1e-6)
  const diff = authoring['form.boolean']({ op: 'subtract', a, b })
  assert.ok(Math.abs(diff.polygons.reduce((sum, p) => sum + polygonArea(p), 0) - 12) < 1e-6)

  // 包含：差集 = 外环 + 内环（挖洞）；并集 = 外环；交集 = 内环
  const outer = square(0, 0, 10, 10)
  const hole = square(2, 2, 6, 6)
  const holed = authoring['form.boolean']({ op: 'subtract', a: outer, b: hole })
  assert.equal(holed.polygons.length, 2)
  assert.ok(Math.abs(polygonArea(holed.polygons[0] as never) - 100) < 1e-6)
  assert.ok(Math.abs(polygonArea(holed.polygons[1] as never) - 36) < 1e-6)
  assert.equal(authoring['form.boolean']({ op: 'union', a: outer, b: hole }).polygons.length, 1)
  assert.equal(authoring['form.boolean']({ op: 'intersect', a: outer, b: hole }).polygons.length, 1)
  // 相离
  assert.equal(
    authoring['form.boolean']({ op: 'union', a: square(0, 0, 2, 2), b: square(10, 10, 2, 2) }).polygons.length,
    2
  )
  assert.equal(
    authoring['form.boolean']({ op: 'intersect', a: square(0, 0, 2, 2), b: square(10, 10, 2, 2) }).polygons.length,
    0
  )

  assert.throws(() => authoring['form.boolean']({ op: 'xor' as never, a, b }), /E_AUTHORING_BOOL_OP/)
  assert.throws(
    () =>
      authoring['form.boolean']({
        op: 'union',
        a: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
          { x: 2, y: 2 }
        ],
        b
      }),
    /E_AUTHORING_BOOL_DEGENERATE/
  )
})

test('UT-AUTHORING-004 form.mirror：轴、份数、步长', () => {
  const tri = [
    { x: 1, y: 0 },
    { x: 2, y: 0 },
    { x: 2, y: 1 }
  ]
  const mirrored = authoring['form.mirror']({ path: tri, axis: 'y', at: 0, count: 2 })
  assert.equal(mirrored.polygons.length, 2)
  assert.deepEqual(mirrored.polygons[0], tri)
  assert.deepEqual(mirrored.polygons[1], [
    { x: -1, y: 0 },
    { x: -2, y: 0 },
    { x: -2, y: 1 }
  ])
  const stepped = authoring['form.mirror']({ path: tri, axis: 'x', count: 3, step: [4, 0] })
  assert.equal(stepped.polygons.length, 3)
  assert.deepEqual(stepped.polygons[1], [
    { x: 5, y: 0 },
    { x: 6, y: 0 },
    { x: 6, y: -1 }
  ])
  assert.throws(() => authoring['form.mirror']({ path: tri, axis: 'z' as never }), /E_AUTHORING_MIRROR_AXIS/)
  assert.throws(() => authoring['form.mirror']({ path: tri, axis: 'x', count: 0 }), /E_AUTHORING_MIRROR_COUNT/)
})

test('UT-AUTHORING-005 form.measure：面积/周长/包围盒/质心', () => {
  const m = authoring['form.measure']({ path: square(0, 0, 2, 2) })
  assert.equal(m.area, 4)
  assert.equal(m.perimeter, 8)
  assert.deepEqual(m.bbox, { x: 0, y: 0, w: 2, h: 2 })
  assert.equal(m.centroid.x.toFixed(6), '1.000000')
  assert.equal(m.centroid.y.toFixed(6), '1.000000')
  assert.throws(
    () =>
      authoring['form.measure']({
        path: [
          { x: 0, y: 0 },
          { x: 1, y: 1 }
        ]
      }),
    /E_AUTHORING_MEASURE_INPUT/
  )
  assert.throws(
    () =>
      authoring['form.measure']({
        path: [
          { x: 0, y: 0 },
          { x: 1, y: 1 },
          { x: 2, y: 2 }
        ]
      }),
    /E_AUTHORING_MEASURE_DEGENERATE/
  )
})

test('UT-AUTHORING-006 path.spline：锚点采样与锚点预算', () => {
  const line = authoring['path.spline']({
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 }
    ]
  })
  assert.ok(Math.abs(line.arcLength - 10) < 1e-6)
  assert.equal(line.snapped, false)

  const contour: Array<{ x: number; y: number }> = []
  for (let i = 0; i < 64; i++) {
    const t = (i / 64) * Math.PI * 2
    contour.push({ x: 20 + 10 * Math.cos(t), y: 20 + 10 * Math.sin(t) })
  }
  const fit = authoring['path.spline']({ fit: { contour, maxAnchors: 16 } })
  assert.ok(fit.anchors.length <= 16, 'anchors within budget: ' + fit.anchors.length)
  assert.equal(fit.snapped, true, 'fit 默认贴格')

  assert.throws(() => authoring['path.spline']({}), /E_AUTHORING_SPLINE_INPUT/)
  assert.throws(() => authoring['path.spline']({ fit: { contour, maxAnchors: 2 } }), /E_AUTHORING_SPLINE_ANCHORS/)
  assert.throws(
    () =>
      authoring['path.spline']({
        points: [
          { x: 0, y: 0 },
          { x: 1, y: 1 }
        ],
        tension: 2
      }),
    /E_AUTHORING_SPLINE_TENSION/
  )
})

test('UT-AUTHORING-007 path.at：弧长参数、等速、乱序 seek 与顺序一致', () => {
  const points = [
    { x: 0, y: 0 },
    { x: 10, y: 0 }
  ]
  assert.deepEqual(authoring['path.at']({ points, s: 0.5 }).position, { x: 5, y: 0 })
  assert.deepEqual(authoring['path.at']({ points, s: 0.5 }).tangent, { x: 1, y: 0 })
  assert.deepEqual(authoring['path.at']({ points, s: 1 }).position, { x: 10, y: 0 })
  assert.deepEqual(authoring['path.at']({ points, s: 0 }).position, { x: 0, y: 0 })

  const lshape = [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 10, y: 10 }
  ]
  const a = authoring['path.at']({ points: lshape, s: 0.75 })
  const b = authoring['path.at']({ points: lshape, s: 0.75 })
  assert.deepEqual(a, b, '乱序 seek 与顺序一致（纯查询）')
  assert.ok(Math.abs(a.position.x - 10) < 1e-6 && Math.abs(a.position.y - 5) < 1e-6)

  assert.throws(() => authoring['path.at']({ points, s: 1.2 }), /E_AUTHORING_PATH_S/)
})

test('path.at preserves location, length and geometric tangent across scales', () => {
  for (const a of [1, 1e-13, 1e-150, 1e150]) {
    const points = [
      { x: 0, y: 0 },
      { x: 0, y: 3 * a },
      { x: 4 * a, y: 3 * a }
    ]
    const at = (s: number) => authoring['path.at']({ points, s })
    for (const [s, x, y] of [
      [1, 4, 3],
      [0.5, 0.5, 3],
      [0, 0, 0],
      [0.25, 0, 1.75],
      [0.5, 0.5, 3]
    ] as const) {
      const result = at(s)
      assert.ok(Math.abs(result.position.x / a - x) < 1e-12, `scale ${a}, s ${s}, x ${result.position.x / a}`)
      assert.ok(Math.abs(result.position.y / a - y) < 1e-12, `scale ${a}, s ${s}, y ${result.position.y / a}`)
      assert.ok(Math.abs(result.arcLength / a - 7) < 1e-12)
    }
    assert.deepEqual(at(0).tangent, { x: 0, y: 1 })
  }
})

test('path.at selects real incoming tangents through repeated points and the closed seam', () => {
  const a = { x: 0, y: 0 }
  const b = { x: 0, y: 3 }
  const c = { x: 4, y: 3 }
  const points = [a, a, b, b, b, c, c]
  const at = (s: number) => authoring['path.at']({ points, s })
  const seam = 3 / 7
  assert.deepEqual(at(0).tangent, { x: 0, y: 1 })
  assert.deepEqual(at(seam - 1e-14).tangent, { x: 0, y: 1 })
  assert.deepEqual(at(seam), { position: b, tangent: { x: 0, y: 1 }, s: seam, arcLength: 7 })
  assert.deepEqual(at(seam + 1e-14).tangent, { x: 1, y: 0 })
  assert.deepEqual(at(1).tangent, { x: 1, y: 0 })
  const closed = (s: number) => authoring['path.at']({ spline: { points, closed: true }, s })
  assert.deepEqual(closed(0), { position: a, tangent: { x: 0, y: 1 }, s: 0, arcLength: 12 })
  assert.deepEqual(closed(1), { position: a, tangent: { x: -0.8, y: -0.6 }, s: 1, arcLength: 12 })
  assert.deepEqual(authoring['path.at']({ points: [...points].reverse(), s: 0.5 }).position, { x: 0.5, y: 3 })
  assert.throws(() => authoring['path.at']({ points: [a, a, a], s: 0.5 }), /E_AUTHORING_PATH_DEGENERATE/)
})

test('UT-AUTHORING-008 geo.module：构件盒体、开口是 cutter、网格复制', () => {
  const wall = authoring['geo.module']({ kind: 'wall', params: { w: 10, h: 3, t: 0.2 } })
  assert.equal(wall.boxes.length, 1)
  assert.deepEqual(wall.boxes[0]?.min, [-5, 0, -0.1])
  const withOpening = authoring['geo.module']({
    kind: 'wall',
    params: { w: 10, h: 3, t: 0.2 },
    openings: [{ x: 0, y: 1, w: 2, h: 2 }]
  })
  assert.equal(withOpening.boxes.length, 2)
  assert.equal(withOpening.boxes[1]?.cutter, true)
  const grid = authoring['geo.module']({
    kind: 'column',
    params: { w: 0.5, h: 3 },
    grid: { cols: 3, rows: 1, spacing: [2, 0] }
  })
  assert.equal(grid.boxes.length, 3)
  const stairs = authoring['geo.module']({ kind: 'stair', params: { steps: 4, rise: 0.2, run: 0.3, width: 1 } })
  assert.equal(stairs.boxes.length, 4)

  assert.throws(() => authoring['geo.module']({ kind: 'nope' as never, params: {} }), /E_AUTHORING_MODULE_KIND/)
  assert.throws(() => authoring['geo.module']({ kind: 'wall', params: { w: 10 } }), /E_AUTHORING_MODULE_PARAMS/)
  assert.throws(
    () =>
      authoring['geo.module']({
        kind: 'wall',
        params: { w: 1, h: 1, t: 0.1 },
        grid: { cols: 0, rows: 1, spacing: [1, 1] }
      }),
    /E_AUTHORING_MODULE_GRID/
  )
})

test('UT-AUTHORING-009 geo.array：线性与环形变换列表', () => {
  const linear = authoring['geo.array']({ count: 3, step: [1, 0, 0] })
  assert.equal(linear.transforms.length, 3)
  assert.deepEqual(linear.transforms[2]?.translate, [2, 0, 0])
  const ring = authoring['geo.array']({ count: 4, step: [0, 0, 0], kind: 'ring', radius: 2 })
  assert.equal(ring.transforms.length, 4)
  assert.equal(ring.transforms[0]?.translate[0].toFixed(6), '2.000000')
  assert.ok(Math.abs((ring.transforms[1]?.rotationY as number) - Math.PI / 2) < 1e-9)

  assert.throws(() => authoring['geo.array']({ count: 0, step: [1, 0, 0] }), /E_AUTHORING_ARRAY_COUNT/)
  assert.throws(() => authoring['geo.array']({ count: 2, step: [0, 0] as never }), /E_AUTHORING_ARRAY_STEP/)
  assert.throws(
    () => authoring['geo.array']({ count: 2, step: [0, 0, 0], kind: 'ring' } as never),
    /E_AUTHORING_ARRAY_RADIUS/
  )
})

test('UT-AUTHORING-010 geo.scatter：同 seed 同结果、避开包围球', () => {
  const input = {
    count: 6,
    region: { min: [0, 0, 0] as [number, number, number], max: [10, 10, 10] as [number, number, number] },
    seed: 7
  }
  const a = authoring['geo.scatter'](input)
  const b = authoring['geo.scatter'](input)
  assert.deepEqual(a, b)
  assert.equal(a.points.length, 6)
  const avoided = authoring['geo.scatter']({ ...input, count: 4, avoid: [{ center: [5, 5, 5], radius: 4 }] })
  for (const p of avoided.points) {
    assert.ok(Math.hypot(p[0] - 5, p[1] - 5, p[2] - 5) >= 4, 'point avoids the sphere')
  }
  assert.throws(() => authoring['geo.scatter']({ ...input, count: 0 }), /E_AUTHORING_SCATTER_COUNT/)
  assert.throws(
    () => authoring['geo.scatter']({ ...input, region: { min: [1, 1, 1], max: [0, 0, 0] } }),
    /E_AUTHORING_SCATTER_REGION/
  )
})

test('阵列声明与求解共用输入形态，按分支要求步进或半径', () => {
  const stage = {
    kind: 'stage',
    id: 'gallery',
    schemaVersion: '1.0.0',
    variants: {},
    units: 'm',
    modules: [{ kind: 'beam', params: {} }]
  }
  const instance = { kind: 'ring' as const, count: 4, radius: 2 }
  assert.ok(stageDocSchema.safeParse({ ...stage, instances: [instance] }).success)
  assert.deepEqual(stageAssemble({ instances: [instance] }).instances, authoring['geo.array'](instance).transforms)
  for (const invalid of [
    { count: 2 },
    { kind: 'linear', count: 2 },
    { kind: 'ring', count: 3 },
    { kind: 'ring', count: 2, radius: 0 }
  ]) {
    assert.equal(stageDocSchema.safeParse({ ...stage, instances: [invalid] }).success, false)
    assert.throws(() => authoring['geo.array'](invalid as never), /E_AUTHORING_ARRAY_(STEP|RADIUS)/)
  }
})
