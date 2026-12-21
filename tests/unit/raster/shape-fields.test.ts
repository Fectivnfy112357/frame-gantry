import test from 'node:test'
import assert from 'node:assert/strict'
import { shapeFields as f, pixelAt } from '@framegantry/raster/browser'
import { pointInPoly } from '../../../packages/engine/authoring/src/geometry/geom.ts'
import { shapeTools } from '../../../packages/engine/authoring/src/geometry/shape-tools.ts'
import { signedArea } from '../../../packages/engine/authoring/src/types.ts'

const mask = (rows: string[]) => ({
  width: rows[0]!.length,
  height: rows.length,
  samples: Uint8Array.from(
    rows
      .join('')
      .split('')
      .map((x) => (x === '#' ? 255 : x === '.' ? 0 : 128))
  )
})

test('半透明边界在镜像、转置和覆盖增大时按修正后的最短距离取值', () => {
  const distance = (samples: number[], width = 3) =>
    f.distance({ width, height: samples.length / width, samples: Uint8Array.from(samples) }).values
  for (const width of [1, 3]) {
    let prev = Infinity
    for (let alpha = 0; alpha < 256; alpha++) {
      const a = distance([alpha, 0, 255], width)[1]!,
        b = distance([255, 0, alpha], width)[1]!
      assert.equal(a, b)
      assert.equal(a, 0.5)
      const d = distance([alpha, 0, 128], width)[1]!
      assert.ok(d <= prev)
      prev = d
    }
  }
  const samples = [255, 0, 0, 64, 0, 128, 0, 215, 0, 0, 180, 0]
  const input = distance(samples, 4),
    swap = distance(
      samples.map((_, i) => samples[(i % 3) * 4 + Math.floor(i / 3)]!),
      3
    )
  for (let i = 0; i < samples.length; i++) {
    const x = i % 4,
      y = Math.floor(i / 4)
    const nearest = (flip: boolean) =>
      Math.min(
        ...samples.map((v, j) => {
          const a = flip ? 255 - v : v
          return !a ? Infinity : Math.max(0, Math.hypot(x - (j % 4), y - Math.floor(j / 4)) + 0.5 - a / 255)
        })
      )
    const expected = nearest(false) - Math.min(nearest(true), x + 0.5, 3.5 - x, y + 0.5, 2.5 - y)
    assert.ok(Math.abs(input[i]! - expected) < 1e-12)
    assert.equal(input[i], swap[x * 3 + y])
  }
})

test('半透明候选分块筛选与逐点枚举一致，覆盖密集、等距环、单行和单列', () => {
  function check(width: number, height: number, alpha: (x: number, y: number) => number) {
    const samples = Uint8Array.from({ length: width * height }, (_, i) => alpha(i % width, Math.floor(i / width)))
    const { values } = f.distance({ width, height, samples })
    for (let i = 0; i < samples.length; i++) {
      const x = i % width,
        y = Math.floor(i / width)
      let inside = Infinity,
        outside = Math.min(x + 0.5, y + 0.5, width - x - 0.5, height - y - 0.5)
      for (let j = 0; j < samples.length; j++) {
        const d = Math.hypot(x - (j % width), y - Math.floor(j / width))
        const a = samples[j]!
        if (a) inside = Math.min(inside, Math.max(0, d + 0.5 - a / 255))
        if (a !== 255) outside = Math.min(outside, Math.max(0, d + 0.5 - (255 - a) / 255))
      }
      assert.ok(Math.abs(values[i]! - (inside - outside)) < 1e-12)
    }
  }
  const mixed = (x: number, y: number) => [0, 1, 254, 255, 23, 128, 213][(x * 9 + y * 3) % 7]!
  check(1, 257, mixed)
  check(257, 1, mixed)
  check(17, 19, mixed)
  check(19, 17, (x, y) => 1 + ((x * 19 + y) % 254))
  for (const base of [0, 255])
    check(25, 25, (x, y) => (Math.round(Math.hypot(x - 12, y - 12)) === 10 ? 1 + ((x * 17 + y * 19) % 254) : base))
})

test('空源在宽过渡与平滑组合时不产生覆盖，也不吞掉网格外图元的软边', () => {
  const g = mask(['.']),
    empty = f.distance(g),
    disk = f.circle(g, 1.6, 0.5, 1)
  assert.ok(disk.values[0]! > 0)
  assert.ok(f.paint(disk).data[3]! > 0)
  assert.equal(f.paint(empty, '#fff', 10).data[3], 0)
  for (const op of ['union', 'intersect', 'subtract', 'smooth'] as const) {
    const result = f.combine(empty, empty, op, 5)
    assert.equal(f.paint(result).data[3], 0)
    assert.equal(f.paint(result, '#fff', 100).data[3], 0)
  }
  for (const op of ['union', 'smooth'] as const)
    for (const [a, b] of [
      [disk, empty],
      [empty, disk]
    ] as const)
      assert.deepEqual(f.combine(a, b, op, 1e200).values, disk.values)
  assert.equal(f.paint(f.combine(disk, empty, 'intersect'), '#fff', 100).data[3], 0)
  assert.equal(f.paint(f.combine(empty, disk, 'subtract'), '#fff', 100).data[3], 0)
  assert.deepEqual(f.combine(disk, empty, 'subtract').values, disk.values)
})

test('网格必须能表示半格边界和中心，保留正常大坐标与可分辨步长', () => {
  for (const origin of [
    [2 ** 52, 0],
    [0, -(2 ** 52) - 4]
  ] as const) {
    const input = { ...mask(['###', '###', '###']), origin }
    assert.throws(() => f.contours(input), /GRID/)
    assert.throws(() => f.circle(input, 0, 0, 1), /GRID/)
    assert.equal(f.contours({ ...input, step: 2 }).rings.length, 1)
  }
  assert.equal(f.contours({ ...mask(['#']), origin: [1e9, -1e9] }).rings.length, 1)
  const single = mask(['...', '.+.', '...'])
  const options = { smooth: true, threshold: 128 - 1e-7 }
  assert.equal(f.contours(single, options).rings.length, 1)
  assert.throws(() => f.contours({ ...single, origin: [1e9, 1e9] }, options), { code: 'E_RASTER_CONTOUR' })
})

test('横纵轴首尾可表示时也要拒绝中间格碰边，完整可辨的步长保留', () => {
  const o = 2 ** 52
  for (const horizontal of [true, false]) {
    const origin = horizontal ? ([o, 0] as const) : ([0, o] as const)
    const input = { ...mask(horizontal ? ['####'] : ['#', '#', '#', '#']), origin }
    assert.equal(o + 1.5, o + 2.25)
    assert.equal(o + 3.75, o + 4.5)
    assert.throws(() => f.contours({ ...input, step: 1.5 }), { code: 'E_RASTER_GRID' })
    assert.throws(() => f.circle({ ...input, step: 1.5 }, 0, 0, 1), { code: 'E_RASTER_GRID' })
    for (const step of [2, 2.5]) {
      assert.equal(f.contours({ ...input, step }).rings.length, 1)
      assert.equal(f.distance({ ...input, step }).values.length, 4)
    }
  }
})

test('可表示的中心读回本格，紧邻的非中心坐标保留双线性权重', () => {
  const o = 2 ** 52
  for (const step of [2, 2.5]) {
    const grid = { width: 4, height: 4, origin: [o, o] as const, step }
    const field = f.circle(grid, o, o, 1)
    const sample = f.prepareSampler(field)
    for (let y = 0; y < 4; y++)
      for (let x = 0; x < 4; x++)
        assert.equal(sample(o + (x + 0.5) * step, o + (y + 0.5) * step), field.values[y * 4 + x])
  }
  const field = f.circle({ width: 4, height: 4, origin: [o, o], step: 2.5 }, o, o, 1)
  const sample = f.prepareSampler(field)
  const [a, b, c, d] = [field.values[4]!, field.values[5]!, field.values[8]!, field.values[9]!]
  assert.equal(sample(o + 3, o + 4), a * (1 - 0.7) + b * 0.7)
  assert.equal(sample(o + 3, o + 5), (a * (1 - 0.7) + b * 0.7) * 0.5 + (c * (1 - 0.7) + d * 0.7) * 0.5)
})

test('灰度形态学保持覆盖率，阈值成员与边界策略独立', () => {
  const input = mask(['.....', '.....', '..+..', '.....', '.....'])
  const src = input.samples.slice()
  assert.deepEqual(
    f.morphology(input, 'dilate', 1).samples,
    mask(['.....', '.+++.', '.+++.', '.+++.', '.....']).samples
  )
  assert.deepEqual(
    f.morphology(input, 'dilate', 1, { threshold: 128 }).samples,
    mask(['.....', '.###.', '.###.', '.###.', '.....']).samples
  )
  assert.ok(f.morphology(input, 'open', 1).samples.every((x) => !x))
  assert.deepEqual(f.morphology(input, 'close', 1).samples, src)
  const full = mask(['###', '###', '###'])
  assert.deepEqual(f.morphology(full, 'erode', 1).samples, mask(['...', '.#.', '...']).samples)
  assert.deepEqual(f.morphology(full, 'erode', 1, { border: 'clamp' }).samples, full.samples)
  assert.deepEqual(input.samples, src)
  assert.throws(() => f.morphology(input, 'open', -1), /MORPHOLOGY/)
  assert.throws(() => f.clean({ ...input, samples: new Uint8Array(2) }), /MASK/)
})

test('两轴极值与直接枚举方形窗口一致，设计空间膨胀半径不随像素密度变化', () => {
  const width = 7,
    height = 5
  const input = { width, height, samples: Uint8Array.from({ length: width * height }, (_, i) => (i * 73) % 256) }
  for (const radius of [0, 1, 2, 4, 9])
    for (const op of ['erode', 'dilate'] as const)
      for (const border of ['empty', 'clamp'] as const) {
        const got = f.morphology(input, op, radius, { border })
        for (let y = 0; y < height; y++)
          for (let x = 0; x < width; x++) {
            const values = []
            for (let j = y - radius; j <= y + radius; j++)
              for (let i = x - radius; i <= x + radius; i++) {
                const u = Math.max(0, Math.min(width - 1, i)),
                  v = Math.max(0, Math.min(height - 1, j))
                values.push(border === 'empty' && (u !== i || v !== j) ? 0 : input.samples[v * width + u]!)
              }
            assert.equal(got.samples[y * width + x], op === 'erode' ? Math.min(...values) : Math.max(...values))
          }
      }
  for (const scale of [1, 2, 4]) {
    const row = '..##..'
      .split('')
      .map((x) => x.repeat(scale))
      .join('')
    const grown = f.morphology({ ...mask([row]), step: 1 / scale }, 'dilate', 1)
    assert.equal(grown.samples.filter((x) => x === 255).length / scale, 4)
  }
})

test('单像素等值线为半格面积，两条对角连接均保留独立四连通域', () => {
  const one = f.contours(mask(['#']))
  assert.equal(signedArea(one.rings[0]!), 0.5)
  for (const src of [mask(['#.', '.#']), mask(['.#', '#.'])]) {
    assert.equal(f.contours(src).polygons.length, 2)
    assert.ok(f.clean(src, { minPixels: 2 }).samples.every((x) => !x))
  }
  const partial = mask(['...', '.+.', '...'])
  assert.equal(f.contours(partial, { threshold: 128 }).rings.length, 1)
  assert.equal(f.contours(partial, { threshold: 129 }).rings.length, 0)
  assert.throws(() => f.contours(partial, { threshold: 128, smooth: true }), /CONTOUR/)
  assert.equal(f.contours(mask(['...'])).rings.length, 0)
  assert.throws(() => f.contours(partial, { threshold: 256 }), /THRESHOLD/)
  assert.throws(() => f.contours({ ...partial, step: 0 }), /GRID/)
})

test('贴边双孔剪影回填还原原始样本，孔与背景分开，线性插值使用像素中心', () => {
  const input = { ...mask(['#######', '#..#..#', '#..#..#', '#######']), origin: [10, 5] as const, step: 2 }
  const { polygons, rings } = f.contours(input)
  assert.equal(polygons.length, 1)
  assert.deepEqual(
    rings.map((p) => Math.sign(signedArea(p))),
    [1, -1, -1]
  )
  assert.deepEqual(shapeTools.fitContours(rings, { maxError: 0 }).holesPerComponent, [2])
  for (let i = 0; i < input.samples.length; i++) {
    const p = { x: 11 + 2 * (i % 7), y: 6 + 2 * Math.floor(i / 7) }
    assert.equal(rings.filter((r) => pointInPoly(p, r)).length % 2, input.samples[i]! / 255)
  }
  assert.ok(f.clean(input, { fillHoles: true }).samples.every((x) => x === 255))
  const open = mask(['.##', '#.#', '###'])
  assert.deepEqual(f.clean(open, { fillHoles: true }).samples, open.samples)
  const smooth = f.contours(mask(['.#']), { threshold: 63.75, smooth: true })
  assert.ok(smooth.rings[0]!.some(({ x, y }) => x === 0.75 && y === 0.5))
})

test('带孔覆盖的距离与所有相反成员逐一枚举一致，保留亚像素与空满输入', () => {
  const input = mask(['#####', '#...#', '#.#.#', '#...#', '#####'])
  const field = f.distance(input)
  for (let i = 0; i < 25; i++) {
    const inside = input.samples[i] !== 0
    const x = i % 5,
      y = Math.floor(i / 5)
    let expected = inside ? Math.min(x + 0.5, y + 0.5, 4.5 - x, 4.5 - y) : Infinity
    for (let j = 0; j < 25; j++)
      if (input.samples[j] !== input.samples[i])
        expected = Math.min(expected, Math.hypot(x - (j % 5), y - Math.floor(j / 5)) - 0.5)
    assert.ok(Math.abs(field.values[i]! - (inside ? -expected : expected)) < 1e-12)
  }
  assert.equal(f.distance(mask(['###', '###', '###'])).values[4], -1.5)
  assert.ok(f.distance(mask(['...'])).values.every((v) => Number.isFinite(v) && v > 0))
  const soft = f.distance({ width: 3, height: 1, samples: Uint8Array.from([64, 128, 192]) })
  assert.ok(Math.abs(soft.values[0]! - (0.5 - 64 / 255)) < 1e-12)
  assert.deepEqual([...f.paint(soft).data.filter((_, i) => i % 4 === 3)], [64, 128, 192])
  assert.notDeepEqual(f.distance({ ...input, step: 2 }).values, field.values)
})

test('解析场的零线、梯度和尺寸独立于采样密度，准备后读取不跟随外部写入', () => {
  for (const scale of [1, 3]) {
    const g = { width: 9 * scale, height: 9 * scale, step: 1 / scale }
    const circle = f.circle(g, 4.5, 4.5, 2)
    const box = f.box(g, 4.5, 4.5, 2, 1)
    const sample = f.prepareSampler(circle)
    assert.equal(sample(4.5, 4.5), -2)
    assert.equal(sample(6.5, 4.5), 0)
    assert.equal(f.prepareSampler(box)(7.5, 6.5), Math.SQRT2)
    const grad = f.gradient(circle)
    const center = (g.width * g.height - 1) / 2
    assert.ok(Math.abs(grad.x[center + 2 * scale]! - 1) < 1e-12)
    assert.ok(Math.abs(grad.y[center]!) < 1e-12)
    assert.equal(pixelAt(f.paint(circle, '#123456'), (g.width - 1) / 2 + 2 * scale, (g.height - 1) / 2)[3], 128)
    circle.values.fill(7)
    assert.equal(sample(4.5, 4.5), -2)
  }
})

test('隐式融合连续连桥再分开，极小与极大平滑宽度不溢出', () => {
  const g = { width: 11, height: 7 }
  const bridge = [4, 3, 2, 1, 2, 3, 4].map((d) => {
    const a = f.circle(g, 5.5 - d, 3.5, 1.8),
      b = f.circle(g, 5.5 + d, 3.5, 1.8)
    const union = f.combine(a, b, 'smooth', 0.5)
    assert.equal(union.kind, 'implicit')
    assert.ok(f.gradient(union).x.every(Number.isFinite))
    return pixelAt(f.paint(union), 5, 3)[3]
  })
  assert.deepEqual(bridge, [0, 0, 165, 255, 165, 0, 0])
  const disk = f.circle(g, 5.5, 3.5, 2)
  for (const radius of [1e-300, 1e300]) assert.ok(f.combine(disk, disk, 'smooth', radius).values.every(Number.isFinite))
  const box = f.box(g, 5.5, 3.5, 1, 1)
  assert.equal(f.combine(disk, box, 'union').values[38], -2)
  assert.equal(f.combine(disk, box, 'intersect').values[38], -1)
  assert.equal(f.combine(disk, box, 'subtract').values[38], 1)
  assert.throws(() => f.combine(disk, { ...box, step: 2 }, 'union'), /DISTANCE/)
  assert.throws(() => f.combine(disk, box, 'smooth', 0), /DISTANCE/)
})

test('色号先查表再放大，同色分区在日夜过渡后独立变化，透明索引不变', () => {
  const input = { width: 3, height: 1, indices: Uint8Array.from([1, 2, 0]), transparent: 0 }
  const day = ['#fff', '#000', '#000'],
    night = ['#000', '#f00', '#0f0']
  const a = f.palette(input, day),
    b = f.palette(input, day, { to: night, mix: 0.25, scale: 3 })
  assert.deepEqual(pixelAt(a, 0, 0), pixelAt(a, 1, 0))
  assert.deepEqual(pixelAt(b, 2, 2), [64, 0, 0, 255])
  assert.deepEqual(pixelAt(b, 3, 1), [0, 64, 0, 255])
  assert.deepEqual(pixelAt(b, 8, 2), [0, 0, 0, 0])
  assert.deepEqual(input.indices, Uint8Array.from([1, 2, 0]))
  assert.throws(() => f.palette(input, day.slice(0, 2)), /PALETTE/)
  assert.throws(() => f.palette(input, day, { scale: 1.5 }), /SCALE/)
  assert.throws(() => f.palette(input, day, { mix: 2 }), /PALETTE/)
})
