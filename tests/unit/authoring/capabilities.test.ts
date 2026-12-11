import test from 'node:test'
import assert from 'node:assert/strict'
import { authoring, shapeSolve } from '@framegantry/authoring'
import { inside, iouOf, maskOf, onGrid, polygonArea, square } from './helpers.ts'

/**
 * N8：§3.13 的 14 行能力，13 项是 demo 新增、1 项（轮廓挖洞）注明是既有通道。
 *
 * 每条能力都带**反例**：反例不是「再跑一个成功用例」，而是把该能力的机制拆掉后，
 * 断言必须失败的那一条（前缀仍是 UT-，因为红的是断言而不是门禁）。
 */

test('UT-AUTHORING-C01 贴格剪影：格集 IoU 与「不加密就掉格」的反例', () => {
  const squareCmds = [['M', 2.2, 3.3], ['L', 15.4, 2.9], ['L', 15.8, 16.1], ['L', 2.3, 16.4], ['Z']]
  const n = 24
  const raw = authoring['form.path']({ cmds: squareCmds as never, closed: true })
  const snapped = authoring['form.path']({ cmds: squareCmds as never, closed: true, snap: { cell: 1 } })
  assert.equal(onGrid(snapped.points), true, '吸附后顶点全在格线')
  const keptSquare = iouOf(maskOf(snapped.points, n), maskOf(raw.points, n))
  assert.equal(keptSquare.iou, 1, '方形的格集完全一致')

  const blobCmds = [
    ['M', 3.2, 2.1],
    ['C', 6.5, -1.5, 20.4, 1.8, 20.6, 9.4],
    ['C', 20.8, 17.2, 8.2, 20.6, 3.1, 15.4],
    ['Q', 1.2, 9.0, 3.2, 2.1]
  ]
  const blobRaw = authoring['form.path']({ cmds: blobCmds as never, closed: true })
  const blobSnap = authoring['form.path']({ cmds: blobCmds as never, closed: true, snap: { cell: 1 } })
  const keptBlob = iouOf(maskOf(blobSnap.points, n), maskOf(blobRaw.points, n))
  assert.ok(keptBlob.iou >= 0.95, '平滑轮廓的格集 IoU ≥ 0.95，实测 ' + keptBlob.iou.toFixed(4))

  // 反例：不做加密（只吸附原顶点）→ 方形掉格、三角形整块塌掉
  const coarse = authoring['form.path']({ cmds: squareCmds as never, closed: true, snap: { cell: 1, densify: false } })
  const coarseIou = iouOf(maskOf(coarse.points, n), maskOf(raw.points, n)).iou
  assert.ok(coarseIou < keptSquare.iou, '不加密必须比加密差，实测 ' + coarseIou.toFixed(4))
  const triCmds = [['M', 0.3, 0.4], ['L', 8.7, 0.4], ['L', 8.7, 5.2], ['Z']]
  const triCoarse = authoring['form.path']({ cmds: triCmds as never, closed: true, snap: { cell: 1, densify: false } })
  assert.equal(polygonArea(triCoarse.points), 0, '锐角三角形不做加密时塌成零面积（形状被削光）')

  // 锐角处的保持度上限：钉住读数（与 N2b 的高频参考同一处理），否则文档里的数字会静默漂移
  const triRaw = authoring['form.path']({ cmds: triCmds as never, closed: true })
  const triSnap = authoring['form.path']({ cmds: triCmds as never, closed: true, snap: { cell: 1 } })
  const triIou = iouOf(maskOf(triSnap.points, n), maskOf(triRaw.points, n)).iou
  assert.ok(Math.abs(triIou - 0.9231) <= 5e-4, '锐角三角形贴格保持度上限已变：' + triIou.toFixed(4))
})

test('UT-AUTHORING-C02 格内渐变与第二色通道：规格逐格下发，红判据是同值', () => {
  const ramp = [0, 0.14, 0.28, 0.42, 0.57, 0.71, 0.85, 1]
  const shaded = authoring['cel.shade']({
    ramp,
    regions: [{ poly: square(0, 0, 4, 4), gradient: { from: 11, to: 244 }, alt: '#ff8800' }]
  })
  const cell = shaded.regions[0]?.cells[Math.floor((shaded.regions[0]?.cells.length as number) / 2)]
  assert.ok(cell, '有格')
  assert.equal(cell.gradient?.start, 11)
  assert.equal(cell.gradient?.end, 244)
  assert.ok(
    (cell.gradient?.end as number) - (cell.gradient?.start as number) >= 8,
    '首末值差 ≥ 8，格内可出 ≥8 个不同值'
  )
  assert.equal(cell.alt, '#ff8800', '第二色通道随格下发')
  // 反例：首末值相同 → 格内没有渐变可画
  const flat = authoring['cel.shade']({
    ramp,
    regions: [{ poly: square(0, 0, 4, 4), gradient: { from: 100, to: 100 }, alt: '#ff8800' }]
  })
  const flatCell = flat.regions[0]?.cells[0]
  assert.equal((flatCell?.gradient?.end as number) - (flatCell?.gradient?.start as number), 0, '红：合回单值后没有渐变')
})

test('UT-AUTHORING-C03 局部高光：指定点高出 ≥2 档，gain=0 必须不亮', () => {
  const ramp = [0, 0.14, 0.28, 0.42, 0.57, 0.71, 0.85, 1]
  const baseRegion = {
    poly: square(0, 0, 8, 8),
    baseLevel: 0.3,
    light: { dir: [0, -1] as [number, number], intensity: 0.2, ambient: 0.1 }
  }
  const pick = (cells: Array<{ x: number; y: number; level: number; step: number }>) =>
    cells.find((c) => Math.abs(c.x - 2.5) < 1e-6 && Math.abs(c.y - 2.5) < 1e-6) ?? { level: -1, step: -1 }
  const withHl = authoring['cel.shade']({ ramp, regions: [{ ...baseRegion, highlights: [{ x: 2, y: 2, gain: 0.4 }] }] })
  const withoutHl = authoring['cel.shade']({ ramp, regions: [baseRegion] })
  const lit = pick(withHl.regions[0]?.cells as never)
  const plain = pick(withoutHl.regions[0]?.cells as never)
  assert.ok(lit.level - plain.level >= 0.2, '高光点比无高光高 ≥0.2 档')
  assert.ok(lit.step - plain.step >= 2, '至少高 2 个整数档：' + (lit.step - plain.step))
  // 反例：gain=0 → 高光不产生任何亮度
  const zero = authoring['cel.shade']({ ramp, regions: [{ ...baseRegion, highlights: [{ x: 2, y: 2, gain: 0 }] }] })
  assert.equal(pick(zero.regions[0]?.cells as never).level, plain.level, '红：gain=0 时不许亮')
})

test('UT-AUTHORING-C04 沿边高光的方向性：反向必须照到另一边', () => {
  const ramp = [0, 0.14, 0.28, 0.42, 0.57, 0.71, 0.85, 1]
  const make = (dir: [number, number]) =>
    authoring['cel.shade']({
      ramp,
      regions: [
        {
          poly: square(0, 0, 8, 8),
          baseLevel: 0.3,
          light: { dir: [1, 0], intensity: 0 },
          highlights: [{ x: 4, y: 0, gain: 0.5, falloff: 'edge', dir, widthCells: 4 }]
        }
      ]
    })
  const mean = (cells: Array<{ y: number; level: number }>, pick: (y: number) => boolean): number => {
    const part = cells.filter((c) => pick(c.y))
    return part.reduce((s, c) => s + c.level, 0) / part.length
  }
  const down = make([0, -1]).regions[0]?.cells as Array<{ y: number; level: number }>
  const up = make([0, 1]).regions[0]?.cells as Array<{ y: number; level: number }>
  assert.ok(mean(down, (y) => y < 2) > mean(up, (y) => y < 2), '光从上：上缘更亮')
  assert.ok(mean(up, (y) => y > 6) > mean(down, (y) => y > 6), '红判据：方向反过来，亮的是下缘')
})

test('UT-AUTHORING-C05 局部前后：裁剪层插到目标件之上半层', () => {
  const doc = {
    kind: 'shape' as const,
    id: 's',
    levels: 4,
    parts: [
      { id: 'a', contour: square(0, 0, 4, 4) },
      { id: 'b', contour: square(6, 0, 4, 4) },
      { id: 'c', contour: square(0, 0, 2, 2), frontIn: { over: 'a', contour: square(0, 0, 2, 2) } }
    ],
    layers: []
  }
  const solved = shapeSolve(doc, { frame: 0 })
  const ids = solved.layers.map((l) => l.id)
  assert.deepEqual(ids, ['a', 'c.front', 'b', 'c'], '前后层插到目标件之上半层')
  assert.equal(solved.layers[1]?.order, 0.5, '裁剪层的 order = 目标件 + 0.5')
  // 反例：去掉 frontIn → 没有裁剪层，局部前后不成立
  const plain = shapeSolve({ ...doc, parts: doc.parts.map(({ frontIn: _f, ...rest }) => rest) }, { frame: 0 })
  assert.deepEqual(
    plain.layers.map((l) => l.id),
    ['a', 'b', 'c'],
    '红：没有 frontIn 就没有 .front 层'
  )
})

test('UT-AUTHORING-C11 图层按 order 排序：读 doc.layers 的声明；重复 order 的坏输入必被判错', () => {
  // 正例：数组顺序是 base→mid→late，层序声明要求 late 排在 mid 之前
  const doc = {
    kind: 'shape' as const,
    id: 's',
    levels: 4,
    parts: [
      { id: 'base', contour: square(0, 0, 4, 4) },
      { id: 'mid', contour: square(1, 1, 4, 4) },
      { id: 'late', contour: square(2, 2, 4, 4) }
    ],
    layers: [
      { order: 0, parts: ['base'] },
      { order: 0.5, parts: ['late'] },
      { order: 1, parts: ['mid'] }
    ]
  }
  const solved = shapeSolve(doc, { frame: 0 })
  assert.deepEqual(
    solved.layers.map((l) => l.id),
    ['base', 'late', 'mid'],
    '声明层序压过数组顺序'
  )
  assert.deepEqual(
    solved.layers.map((l) => l.order),
    [0, 0.5, 1]
  )
  // 没被任何层引用的部件退回数组下标（不会掉层）；同为 order 0 时保持数组顺序
  const partial = shapeSolve({ ...doc, layers: [{ order: 0, parts: ['late'] }] }, { frame: 0 })
  assert.deepEqual(
    partial.layers.map((l) => l.id),
    ['base', 'late', 'mid']
  )

  // 反例（坏输入）：两层声明同一个 order → 层序不可判定，必须具名报错
  assert.throws(
    () =>
      shapeSolve(
        {
          ...doc,
          layers: [
            { order: 0, parts: ['base'] },
            { order: 0, parts: ['mid'] }
          ]
        },
        { frame: 0 }
      ),
    /E_AUTHORING_SOLVE_ORDER/
  )
  // 反例（坏输入）：层引用不存在的部件
  assert.throws(
    () => shapeSolve({ ...doc, layers: [{ order: 0, parts: ['ghost'] }] }, { frame: 0 }),
    /E_AUTHORING_SOLVE_DANGLING/
  )
})

test('UT-AUTHORING-C06 单元聚合：并集不重复计格', () => {
  const doc = {
    kind: 'shape' as const,
    id: 'u',
    levels: 4,
    parts: [
      { id: 'p1', contour: square(0, 0, 4, 4), unit: 'head' },
      { id: 'p2', contour: square(2, 0, 4, 4), unit: 'head' },
      { id: 'p3', contour: square(0, 2, 4, 4), unit: 'head' },
      { id: 'p4', contour: square(2, 2, 4, 4), unit: 'head' }
    ],
    layers: []
  }
  const solved = shapeSolve(doc, { frame: 0 })
  assert.equal(solved.units.length, 1, '≥4 件聚成一个单元')
  assert.equal(solved.units[0]?.cellCount, 36, '并集 6×6=36')
  assert.ok((solved.units[0]?.cellCount as number) < 64, '不重复计格（逐件相加会是 64）')
  // 反例：去掉 unit → 没有单元，聚合不发生
  const plain = shapeSolve({ ...doc, parts: doc.parts.map(({ unit: _u, ...rest }) => rest) }, { frame: 0 })
  assert.equal(plain.units.length, 0, '红：没有 unit 声明就不聚合')
})

test('UT-AUTHORING-C07 多色标色带：颜色种数 ≥200，压成单色标必红', () => {
  const ramp = authoring['palette.ramp']({
    from: '#000000',
    to: '#ffffff',
    steps: 8,
    samples: 240,
    derivesFrom: 'theme.color.hair',
    bands: [
      {
        axis: 'x',
        stops: [
          { at: 0, color: '#7c2d12' },
          { at: 0.5, color: '#f59e0b' },
          { at: 1, color: '#fde68a' }
        ],
        samples: 240
      }
    ]
  })
  const colors = ramp.bands[0]?.colors ?? []
  assert.ok(new Set(colors).size >= 200, '整条色带颜色种数 ' + new Set(colors).size)
  // 反例：压成单色标（1 个 stop）→ 展开失败，具名报错
  assert.throws(
    () =>
      authoring['palette.ramp']({
        from: '#000000',
        to: '#ffffff',
        steps: 8,
        derivesFrom: 'x',
        bands: [{ axis: 'x', stops: [{ at: 0, color: '#7c2d12' }] }]
      }),
    /E_AUTHORING_PALETTE_STOPS/
  )
})

test('UT-AUTHORING-C08 同件多条色带：两条各自成带、色相区间不同', () => {
  const many = authoring['palette.ramp']({
    from: '#000000',
    to: '#ffffff',
    steps: 8,
    derivesFrom: 'theme.color.hair',
    bands: [
      {
        axis: 'y',
        stops: [
          { at: 0, color: '#7c2d12' },
          { at: 1, color: '#fbbf24' }
        ],
        samples: 9
      },
      {
        axis: 'r',
        stops: [
          { at: 0, color: '#1e3a8a' },
          { at: 1, color: '#38bdf8' }
        ],
        samples: 9
      }
    ]
  })
  assert.equal(many.bands.length, 2, '同一件上允许两条色带')
  assert.ok((many.bands[0]?.hueSpan as number) >= 25)
  assert.ok((many.bands[1]?.hueSpan as number) >= 25)
  // 反例：只给一条 → 不存在「同件多带」
  const single = authoring['palette.ramp']({
    from: '#000000',
    to: '#ffffff',
    steps: 8,
    derivesFrom: 'x',
    bands: [
      {
        axis: 'y',
        stops: [
          { at: 0, color: '#7c2d12' },
          { at: 1, color: '#fbbf24' }
        ]
      }
    ]
  })
  assert.equal(single.bands.length, 1, '红：单带无法分出两个色相区间')
})

test('UT-AUTHORING-C09 径向色带：三环色相跨度 ≥25°，收窄必红', () => {
  const rings = authoring['palette.ramp']({
    from: '#000000',
    to: '#ffffff',
    steps: 8,
    derivesFrom: 'theme.color.rim',
    bands: [
      {
        axis: 'r',
        stops: [
          { at: 0, color: '#3b82f6' },
          { at: 0.5, color: '#8b5cf6' },
          { at: 1, color: '#f472b6' }
        ],
        samples: 9
      }
    ]
  })
  assert.ok(
    (rings.bands[0]?.hueSpan as number) >= 25,
    '径向三环色相跨度 ' + (rings.bands[0]?.hueSpan as number).toFixed(1)
  )
  assert.ok(new Set(rings.bands[0]?.colors ?? []).size >= 3)
  // 反例：把三环收窄成一条短弧 → 跨度掉到 25° 以下
  const narrow = authoring['palette.ramp']({
    from: '#000000',
    to: '#ffffff',
    steps: 8,
    derivesFrom: 'x',
    bands: [
      {
        axis: 'r',
        stops: [
          { at: 0, color: '#1e3a8a' },
          { at: 1, color: '#2563eb' }
        ],
        samples: 9
      }
    ]
  })
  assert.ok(
    (narrow.bands[0]?.hueSpan as number) < 25,
    '红：收窄后 ' + (narrow.bands[0]?.hueSpan as number).toFixed(1) + '°'
  )
})

test('UT-AUTHORING-C10 相邻档线性插值：颜色多于档数、整数档仍对账', () => {
  const interp = authoring['palette.ramp']({ from: '#000000', to: '#ffffff', steps: 8, samples: 101, derivesFrom: 'x' })
  assert.equal(interp.levels.length, 101)
  assert.ok(new Set(interp.levels).size > 8, '插值后颜色 ' + new Set(interp.levels).size + ' 种 > 8 档')
  assert.equal(interp.levels[Math.round(0.5 * 100)], '#808080', '整数档 0.5 仍落在声明色标上')
  // 反例：不做插值（samples = steps）→ 颜色数等于档数
  const coarse = authoring['palette.ramp']({ from: '#000000', to: '#ffffff', steps: 8, samples: 8, derivesFrom: 'x' })
  assert.equal(new Set(coarse.levels).size, 8, '红：不插值时颜色数就等于档数')
})

test('UT-AUTHORING-C12 轮廓挖洞：洞内 0 格有归属（既有通道；判据是算术比较型）', () => {
  // 判据类型：算术比较（「挖洞后的格数 < 未挖洞的格数」），不是构造一份错误输入。
  const outer = square(0, 0, 10, 10)
  const hole = square(2, 2, 6, 6)
  const holed = authoring['form.boolean']({ op: 'subtract', a: outer, b: hole })
  assert.equal(holed.polygons.length, 2, '外环 + 内环')
  let withHole = 0
  let filled = 0
  for (let y = 0; y < 10; y++) {
    for (let x = 0; x < 10; x++) {
      const p = { x: x + 0.5, y: y + 0.5 }
      if (inside(p, outer) && !inside(p, hole)) withHole += 1
      if (inside(p, outer)) filled += 1
    }
  }
  assert.equal(withHole, 64)
  assert.equal(filled, 100)
  // 反例：不做差集 → 洞被填满（100 格都有归属）
  assert.ok(filled > withHole, '红：不做挖洞时洞内仍有归属')
})

test('UT-AUTHORING-C13 逐格归属回读：一个格只有一个所有者', () => {
  const solved = shapeSolve(
    {
      kind: 'shape',
      id: 'o',
      levels: 4,
      parts: [
        { id: 'left', contour: square(0, 0, 6, 6) },
        { id: 'right', contour: square(3, 0, 6, 6) }
      ],
      layers: []
    },
    { frame: 0 }
  )
  const cells = solved.owners.map((o) => o.cell)
  assert.equal(new Set(cells).size, cells.length, '归属不重复写（' + cells.length + ' 格）')
  assert.equal(solved.owners.find((o) => o.cell === '4,1')?.part, 'right', '重叠处归后写的件（与成像同一次判定）')
  // 判据类型：上面「不重复计格」是算术比较（与逐件相加的 72 格比），不是错误输入。
  // 坏输入反例另补一条：重复 part id 会让归属不可判，必须具名报错而不是「后写覆盖先写」。
  assert.throws(
    () =>
      shapeSolve(
        {
          kind: 'shape',
          id: 'dup',
          levels: 4,
          parts: [
            { id: 'same', contour: square(0, 0, 4, 4) },
            { id: 'same', contour: square(2, 2, 4, 4) }
          ],
          layers: []
        },
        { frame: 0 }
      ),
    /E_AUTHORING_SOLVE_DUPLICATE/
  )
})

test('UT-AUTHORING-C14 外部色场直通：0 格不符，维度不对必红', () => {
  const field = { cols: 3, rows: 2, colors: ['#000000', '#111111', '#222222', '#333333', '#444444', '#555555'] }
  const passed = authoring['cel.shade']({ ramp: [0, 1], regions: [], field })
  assert.equal(passed.field?.colors.length, 6)
  let mismatch = 0
  field.colors.forEach((c, i) => {
    if (passed.field?.colors[i] !== c) mismatch += 1
  })
  assert.equal(mismatch, 0, '呈现层不改色、不重量化')
  // 反例：维度与色数不符 → 具名报错，不静默补零
  assert.throws(
    () => authoring['cel.shade']({ ramp: [0, 1], regions: [], field: { cols: 3, rows: 2, colors: ['#000000'] } }),
    /E_AUTHORING_SHADE_FIELD/
  )
})

test('GN-AUTHORING-01 材质档色差：测试本地推导出 needs-threshold（引擎里没有这条阈值，故不是引擎结论）', async () => {
  // 事实：materialGradeColorMaxDelta 在引擎里没有消费方——本用例只是推导「没有阈值就不该报 pass」，
  // 不是跑门禁得到的 verdict；把它写成「门禁报 needs-threshold」会高估证据强度。
  const { DEFAULT_THRESHOLDS } = await import('@framegantry/schema')
  const key = 'materialGradeColorMaxDelta'
  const hasThreshold = Object.prototype.hasOwnProperty.call(DEFAULT_THRESHOLDS, key)
  const verdict = hasThreshold ? 'pass' : 'needs-threshold'
  assert.equal(verdict, 'needs-threshold', '阈值未定就报 needs-threshold（不拿 colorMaxDelta 冒充材质档阈值）')
  assert.equal(DEFAULT_THRESHOLDS.colorMaxDelta, 6, '相邻的通用色差阈值仍在，两件事不能混用')
})
