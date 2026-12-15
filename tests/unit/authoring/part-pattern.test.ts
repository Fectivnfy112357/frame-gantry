import assert from 'node:assert/strict'
import test from 'node:test'
import { solvePartPattern } from '../../../packages/engine/authoring/src/geometry/part-pattern.ts'

const viewport = { width: 400, height: 300 }

test('重复实例由输入分布求根与朝向，局部轮廓、表面带与身份随附着变换', () => {
  const slots = { count: 4, radius: 0.2, length: 0.2, profile: [0.1, 0.3, 0.1] }
  const ring = solvePartPattern(slots, viewport)
  const rounded = (v: number) => Math.round(v * 1e8) / 1e8
  assert.deepEqual(
    ring.map(({ root: { x, y } }) => [rounded(x), rounded(y)]),
    [
      [260, 150],
      [200, 210],
      [140, 150],
      [200, 90]
    ]
  )
  assert.equal(ring[1]?.angle, Math.PI / 2)
  const wider = solvePartPattern({ ...slots, width: 0.2 }, viewport)
  assert.deepEqual(
    ring.map((x) => x.root),
    wider.map((x) => x.root)
  )
  assert.notDeepEqual(ring[1]?.contours[0]?.points, wider[1]?.contours[0]?.points)
  assert.equal(wider[1]?.contours[1]?.clipTo, ring[1]?.contours[0]?.id)
  assert.deepEqual(ring, solvePartPattern(slots, viewport))
  const spiral = solvePartPattern({ ...slots, distribution: 'spiral', orientation: 'tangent', stepAngle: 90 }, viewport)
  for (const [i, { root }] of spiral.entries())
    assert.ok(Math.abs(Math.hypot(root.x - 200, root.y - 150) - 60 * Math.sqrt((i + 0.5) / 4)) < 1e-8)
  assert.equal(spiral[0]?.angle, Math.PI / 2)
  assert.deepEqual(
    ring.map((x) => x.id),
    spiral.map((x) => x.id)
  )
})

test('结构输入不接受分数个部件、非法宽度和对环形设置螺旋步长', () => {
  for (const [slot, value] of [
    ['count', 2.5],
    ['profile', [0.2, null]],
    ['profile', [0]],
    ['stepAngle', 60],
    ['orientation', 'behind']
  ] as const)
    assert.throws(() => solvePartPattern({ [slot]: value }, viewport), {
      code: 'E_AUTHORING_PART_PATTERN',
      path: '/slots/' + slot
    })
})

test('有限变体从实际种子拆分，重复帧稳定且只把前层作为接触阴影来源', () => {
  const spec = {
    count: 12,
    radius: 0.07,
    length: 0.23,
    width: 0.16,
    profile: [0.18, 0.5, 0.4, 0.12],
    finish: 'relief',
    variation: 0.65,
    occlusion: 0.55,
    depthOrder: 'front-bottom'
  }
  const viewport = { width: 200, height: 150, seed: 17 }
  const solved = solvePartPattern(spec, viewport)
  assert.deepEqual(solved, solvePartPattern(spec, viewport))
  assert.notDeepEqual(solved, solvePartPattern(spec, { ...viewport, seed: 18 }))
  assert.deepEqual(
    solved.map(({ id }) => id).sort(),
    solvePartPattern(spec, { ...viewport, seed: 18 })
      .map(({ id }) => id)
      .sort()
  )
  assert.ok(solved.every((p, i) => i === 0 || p.root.y >= solved[i - 1]!.root.y))
  const layers = solved.flatMap((p) => p.contours)
  assert.ok(layers.some(({ contactShadow }) => contactShadow))
  for (const [i, part] of layers.entries())
    if (part.contactShadow) assert.ok(layers.findIndex(({ id }) => id === part.contactShadow!.from) > i)
  assert.throws(() => solvePartPattern(spec, { width: 200, height: 150 }), /E_AUTHORING_PART_PATTERN/)
})

test('圆帽保留肩截面并解析生成端部；承托连续、密度改变不改变部件总数', () => {
  const base = {
    count: 1,
    centerX: 0.2,
    radius: 0,
    centerY: 0.5,
    length: 0.3,
    width: 0.1,
    orientation: 'fixed',
    finish: 'relief',
    profile: [0.5, 0.8, 0.6],
    cap: 'round',
    capLength: 0.2
  }
  const vp = { width: 200, height: 100 }
  const part = solvePartPattern(base, vp)[0]!
  const tip = part.contours[0]!.points.filter(([x]) => x > 64.01)
  assert.equal(tip.length, 15)
  assert.ok(tip.every(([x, y]) => Math.abs(((x - 64) / 6) ** 2 + ((y - 50) / 6) ** 2 - 1) < 1e-10))
  assert.equal(part.relief!.sections.at(-1)![0], 30)
  assert.throws(() => solvePartPattern({ ...base, cap: 'flat' }, vp), /E_AUTHORING_PART_PATTERN/)
  const spiral = {
    count: 32,
    distribution: 'spiral',
    centerX: 0.5,
    centerY: 0.5,
    radius: 0.25,
    support: 'ellipse',
    supportRadius: 0.27,
    layoutAspect: 0.8
  }
  const inward = solvePartPattern({ ...spiral, densityBias: 0.7 }, vp)
  const outward = solvePartPattern({ ...spiral, densityBias: -0.7 }, vp)
  assert.deepEqual(inward[0], outward[0])
  assert.equal(inward[0]!.contours[0]!.role, 'support')
  const poly = inward[0]!.contours[0]!.points
  assert.ok(poly.every(([x, y]) => Math.abs(((x - 100) / 27) ** 2 + ((y - 50) / 21.6) ** 2 - 1) < 1e-10))
  assert.equal(inward.length, outward.length)
  const mean = (r: typeof inward) =>
    r.slice(1).reduce((n, part) => n + Math.hypot(part.root.x - 100, (part.root.y - 50) / 0.8), 0) / 32
  assert.ok(mean(inward) + 4 < mean(outward))
})

test('annular spiral applies bounds and radial sizing without moving earlier layout identities', () => {
  const slots = { count: 20, radius: 0.32, innerRadius: 0.2, distribution: 'spiral', outerScale: 2, finish: 'relief' }
  const result = solvePartPattern(slots, viewport)
  const original = solvePartPattern({ ...slots, outerScale: 1 }, viewport)
  assert.deepEqual(
    result.map((p) => [p.id, p.root]),
    original.map((p) => [p.id, p.root])
  )
  for (const [i, p] of result.entries()) {
    const r = Math.hypot(p.root.x - 200, p.root.y - 150)
    assert.ok(r > 60 && r < 96)
    assert.ok(Math.abs((r * r - 60 * 60) / (96 * 96 - 60 * 60) - (i + 0.5) / 20) < 1e-10)
    assert.ok(Math.abs(p.relief!.length / original[i]!.relief!.length - (1 + (r - 60) / 36)) < 1e-10)
  }
  assert.throws(() => solvePartPattern({ ...slots, distribution: 'ring' }, viewport), { path: '/slots/innerRadius' })
  assert.throws(() => solvePartPattern({ ...slots, innerRadius: 0.4 }, viewport), { path: '/slots/innerRadius' })
})

test('bounded angular relaxation improves the pathological spiral neighbor gap without moving polar radii', () => {
  const spec = { count: 49, distribution: 'spiral', radius: 0.29, innerRadius: 0.14, stepAngle: 60 }
  const regular = solvePartPattern(spec, viewport)
  const balanced = solvePartPattern({ ...spec, neighborSpacing: 'balance' }, viewport)
  const minGap = (parts: typeof regular) =>
    Math.min(
      ...parts.flatMap(({ root: a }, i) => parts.slice(i + 1).map(({ root: b }) => Math.hypot(a.x - b.x, a.y - b.y)))
    )
  assert.ok(minGap(balanced) > 1.1 * minGap(regular))
  for (const [i, { root: a, id }] of balanced.entries()) {
    const b = regular[i]!.root
    assert.equal(id, regular[i]!.id)
    assert.ok(Math.abs(Math.hypot(a.x - 200, a.y - 150) - Math.hypot(b.x - 200, b.y - 150)) < 1e-10)
    const diff = Math.atan2(a.y - 150, a.x - 200) - Math.atan2(b.y - 150, b.x - 200)
    assert.ok(Math.abs(Math.atan2(Math.sin(diff), Math.cos(diff))) <= 0.18 + 1e-10)
  }
  assert.deepEqual(balanced, solvePartPattern({ ...spec, neighborSpacing: 'balance' }, viewport))
  assert.throws(
    () =>
      solvePartPattern(
        { ...spec, distribution: 'ring', innerRadius: undefined, stepAngle: undefined, neighborSpacing: 'balance' },
        viewport
      ),
    { path: '/slots/neighborSpacing' }
  )
})

test('oriented footprint reduces overlap in dense spiral paddles rather than shrinking their shapes', () => {
  const vp = { width: 130, height: 120 }
  const doc = {
    count: 56,
    distribution: 'spiral',
    radius: 0.37,
    innerRadius: 0.25,
    orientation: 'tangent',
    stepAngle: 60,
    length: 0.12,
    width: 0.075,
    finish: 'relief',
    profile: [0.27, 0.73, 0.64, 0.27],
    cap: 'round',
    capLength: 0.15
  }
  const centers = solvePartPattern({ ...doc, neighborSpacing: 'balance' }, vp)
  const footprints = solvePartPattern({ ...doc, neighborSpacing: 'footprint' }, vp)
  const overlap = (items: typeof centers) => {
    let coveredTwice = 0
    for (let y = 0; y < vp.height; y++)
      for (let x = 0; x < vp.width; x++) {
        let count = 0
        for (const item of items) {
          const p = item.contours[0]!.points
          let inside = false
          for (let k = 0; k < p.length; k++) {
            const [a, b] = p[k]!,
              [c, d] = p[(k + 1) % p.length]!
            if (b > y + 0.5 !== d > y + 0.5 && x + 0.5 < a + ((y + 0.5 - b) * (c - a)) / (d - b)) inside = !inside
          }
          if (inside) count++
        }
        coveredTwice += Math.max(0, count - 1)
      }
    return coveredTwice
  }
  assert.ok(overlap(footprints) < overlap(centers), overlap(footprints) + ' !< ' + overlap(centers))
  assert.deepEqual(
    footprints.map((p) => [p.id, p.relief!.length, p.relief!.width]),
    centers.map((p) => [p.id, p.relief!.length, p.relief!.width])
  )
  assert.ok(
    footprints.every(
      (p, i) =>
        Math.abs(
          Math.hypot(p.root.x - 65, p.root.y - 60) - Math.hypot(centers[i]!.root.x - 65, centers[i]!.root.y - 60)
        ) < 1e-10
    )
  )
})

test('lateral profile bias shifts midsection without changing total width or root and tip', () => {
  const doc = {
    count: 1,
    radius: 0,
    width: 0.12,
    length: 0.27,
    orientation: 'fixed',
    finish: 'relief',
    profile: [0.35, 0.65, 0.35]
  }
  const flat = solvePartPattern(doc, viewport)[0]!,
    a = solvePartPattern({ ...doc, profileBias: 0.6 }, viewport)[0]!,
    b = solvePartPattern({ ...doc, profileBias: -0.6 }, viewport)[0]!
  assert.deepEqual(a.root, flat.root)
  assert.deepEqual(b.root, flat.root)
  assert.equal(a.relief!.length, flat.relief!.length)
  for (const [i, [x, y, w]] of flat.relief!.sections.entries()) {
    const pa = a.relief!.sections[i]!,
      pb = b.relief!.sections[i]!
    assert.ok(Math.abs(pa[0] - x) < 1e-9 && Math.abs(pa[2] - w) < 1e-9)
    assert.ok(Math.abs(pa[1] + pb[1] - 2 * y) < 1e-9)
  }
  const mid = Math.floor(flat.relief!.sections.length / 2)
  assert.ok(Math.abs(a.relief!.sections[mid]![1] - flat.relief!.sections[mid]![1]) > 4)
  assert.equal(a.relief!.sections[0]![1], 0)
  assert.ok(Math.abs(a.relief!.sections.at(-1)![1]) < 1e-9)
  assert.throws(() => solvePartPattern({ ...doc, profileBias: 1 }, viewport), { path: '/slots/profileBias' })
})

test('左右半宽可先向一边鼓起再反向，浮雕和真实边界使用同一截面', () => {
  const shape = {
    count: 1,
    radius: 0,
    length: 0.4,
    width: 0.1,
    finish: 'relief',
    profile: [
      [0.2, 0.2],
      [0.6, 0.2],
      [0.2, 0.6],
      [0.2, 0.2],
      [0.1, 0.1]
    ]
  }
  const [part] = solvePartPattern(shape, viewport)
  const c = part!.contours[0]!.points
  // 画布中心 (200,150)，轴朝右时第一侧沿屏幕 +Y。
  assert.deepEqual(c[8], [230, 168])
  assert.deepEqual(c[57], [230, 144])
  assert.deepEqual(c[16], [260, 156])
  assert.deepEqual(c[49], [260, 132])
  assert.deepEqual(part!.relief!.sections[8], [30, 6, 12])
  assert.deepEqual(part!.relief!.sections[16], [60, -6, 12])
  for (const profile of [
    [[0.1, 0.2], 0.3],
    [
      [0.1, 0.2],
      [0, 0.1]
    ],
    [
      [0.1, 0.2],
      [0.1, 0.2, 0.3]
    ]
  ]) {
    assert.throws(() => solvePartPattern({ ...shape, profile }, viewport), { path: '/slots/profile' })
  }
  assert.throws(() => solvePartPattern({ ...shape, profileBias: 0.1 }, viewport), { path: '/slots/profileBias' })
})

test('等斜率截面构造直边，不在每个内部采样处拐弯', () => {
  const p = solvePartPattern(
    {
      radius: 0,
      count: 1,
      width: 0.1,
      length: 0.2,
      finish: 'relief',
      profile: [
        [0.1, 0.1],
        [0.3, 0.3],
        [0.5, 0.5],
        [0.7, 0.7],
        [0.9, 0.9]
      ]
    },
    viewport
  )[0]!
  for (const [x, , w] of p.relief!.sections) assert.ok(Math.abs(w - (3 + 0.4 * x)) < 1e-7)
})

test('多段中轴带动两侧与表面截面，保留宽度并拒绝冲突输入', () => {
  const spec = { count: 1, radius: 0, length: 0.3, finish: 'relief', profile: [0.2, 0.2] }
  const spine = [0, 0.2, -0.2, 0]
  const plain = solvePartPattern(spec, viewport)[0]!
  const part = solvePartPattern({ ...spec, spine, coats: [{ material: 'positive', across: [0, 1] }] }, viewport)[0]!
  const sections = part.relief!.sections
  assert.ok(Math.max(...sections.map((s) => s[1])) > 17)
  assert.ok(Math.min(...sections.map((s) => s[1])) < -17)
  assert.deepEqual(part.root, plain.root)
  for (const [i, [x, y, w]] of sections.entries()) {
    const points = part.contours[0]!.points
    assert.ok(Math.abs(points[i]![0] - part.root.x - x) < 1e-8)
    assert.ok(Math.abs((points[i]![1] + points.at(-1 - i)![1]) / 2 - part.root.y - y) < 1e-8)
    assert.ok(Math.abs(w - plain.relief!.sections[i]![2]) < 1e-8)
  }
  assert.equal(part.coats?.[0]?.material, 'positive')
  for (const bad of [
    { spine, bend: 0 },
    { spine: [0.1, 0] },
    { spine: [0, 0.51] },
    { spine: [0] },
    { regions: [] },
    { coats: [{ material: 'invalid' }] },
    { coats: [{ material: 'neutral', along: [1, -1] }] },
    { finish: 'flat', coats: [{ material: 'warning' }] }
  ])
    assert.throws(() => solvePartPattern({ ...spec, ...bad }, viewport), /E_AUTHORING_PART_PATTERN/)
})
