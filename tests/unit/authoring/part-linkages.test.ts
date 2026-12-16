import assert from 'node:assert/strict'
import test from 'node:test'
import { solvePartSurface } from '../../../packages/engine/authoring/src/geometry/part-surface.ts'
import { solvePartPattern } from '../../../packages/engine/authoring/src/geometry/part-pattern.ts'
import { partLinkages } from '../../../packages/engine/authoring/src/geometry/part-linkages.ts'

const viewport = { width: 600, height: 400 }
const left = { id: 'left', root: [0.2, 0.4], lengths: [0.29, 0.26], side: 1, tip: { length: 0.1, angle: -30 } }
const right = { ...left, id: 'right', root: [0.8, 0.4], side: -1, tip: { length: 0.1, angle: 210 } }
const contact = { target: [0.5, 0.45], chains: [left, right] }
const group = (chain: string, segment: string) => ({
  id: chain + '-' + segment,
  link: { chain, segment },
  finish: 'relief',
  profile: [0.42, 0.3]
})
const groups = [left, right].flatMap((c) => ['first', 'second', 'tip'].map((s) => group(c.id, s)))
const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-7, x + ' != ' + y)
type Part = ReturnType<typeof solvePartSurface>[number]
function end(p: Part) {
  const pts = p.contours[0]!.points
  const a = pts[pts.length / 2 - 1]!,
    b = pts[pts.length / 2]!
  return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }
}

test('moving one target brings two independent tips together and carries the attached trim with its segment', () => {
  const trim = {
    id: 'trim',
    attach: { group: 'left-second', at: 0.8 },
    length: 0.025,
    finish: 'relief',
    coats: [{ material: 'warning', across: [0, 1] }]
  }
  for (const target of [
    [0.5, 0.45],
    [0.46, 0.23],
    [0.54, 0.6]
  ] as [number, number][]) {
    const parts = solvePartSurface({ linkages: [{ ...contact, target }], surfaceGroups: [...groups, trim] }, viewport)
    const get = (id: string) => parts.find((p) => p.id === id + '/part-0')!
    for (const c of contact.chains) {
      let start = { x: c.root[0]! * 600, y: c.root[1]! * 400 }
      for (const [i, s] of ['first', 'second', 'tip'].entries()) {
        const p = get(c.id + '-' + s)
        near(p.root.x, start.x)
        near(p.root.y, start.y)
        const next = end(p)
        near(Math.hypot(next.x - start.x, next.y - start.y), 400 * (c.lengths[i] ?? c.tip.length))
        start = next
      }
      near(start.x, target[0] * 600)
      near(start.y, target[1] * 400)
    }
    const arm = get('left-second'),
      cuff = get('trim')
    near(cuff.angle, arm.angle)
    near(cuff.root.x, arm.root.x + 0.8 * (end(arm).x - arm.root.x))
    near(cuff.root.y, arm.root.y + 0.8 * (end(arm).y - arm.root.y))
    assert.equal(cuff.coats?.[0]?.material, 'warning')
  }
})

test('opposite sides keep the same endpoint on a tilted carrier, including a straight chain', () => {
  for (const x of [0.4, 0.5]) {
    const solve = (side: number) =>
      solvePartSurface(
        {
          surfaceTilt: 30,
          surfaceCrown: 0.3,
          linkages: [{ target: [x, 0.4], chains: [{ id: 'arm', root: [0.2, 0.4], lengths: [0.25, 0.2], side }] }],
          surfaceGroups: [
            group('arm', 'first'),
            group('arm', 'second'),
            { id: 'joint', attach: { group: 'arm-first', at: 1 } },
            { id: 'tool', attach: { group: 'arm-second', at: 1 } }
          ]
        },
        viewport
      )
    // 拱面投影非线性，投影后的两端均值不等于中点的投影。用截面中心的实际子件核对。
    const [, b, joint, tool] = solve(1) as [Part, Part, Part, Part],
      [, d, , opposite] = solve(-1) as [Part, Part, Part, Part]
    near(joint.root.x, b.root.x)
    near(joint.root.y, b.root.y)
    near(tool.root.x, x * 600)
    near(tool.root.y, opposite.root.y)
    near(tool.projection(tool.root.x, tool.root.y).point[1], 160)
    if (x === 0.4) assert.ok(b.root.y > d.root.y)
    else near(b.root.y, d.root.y)
  }
})

test('the inner reach boundary folds exactly back for either length order', () => {
  for (const lengths of [
    [0.25, 0.1],
    [0.1, 0.25]
  ]) {
    const parts = solvePartSurface(
      {
        linkages: [{ target: [0.3, 0.4], chains: [{ id: 'arm', root: [0.2, 0.4], lengths, side: 1 }] }],
        surfaceGroups: [group('arm', 'first'), group('arm', 'second')]
      },
      viewport
    )
    near(parts[1]!.root.x, lengths[0] === 0.25 ? 220 : 80)
    near(parts[1]!.root.y, 160)
    near(end(parts[1]!).x, 180)
  }
})

test('an independently bent ornament leaves the linked segments and round contact tip unchanged', () => {
  const scene = (bend: number) =>
    solvePartSurface(
      {
        linkages: [contact],
        surfaceGroups: [
          { ...group('left', 'tip'), cap: 'round' },
          group('left', 'second'),
          { id: 'tassel', attach: { group: 'left-second', at: 0.9 }, bend }
        ]
      },
      viewport
    )
  const a = scene(-0.6),
    b = scene(0.6)
  assert.deepEqual(
    a.slice(0, 2).map((p) => p.contours),
    b.slice(0, 2).map((p) => p.contours)
  )
  assert.notDeepEqual(a[2]!.contours, b[2]!.contours)
  const tip = a[1]!.contours[0]!.points
  const [x, y] = tip[Math.floor(tip.length / 2)]!
  near(x, 300)
  near(y, 180)
})

test('a target inside the inner radius or beyond reach, ambiguous layout and unknown references fail at their source', () => {
  const single = { target: [0.4, 0.4], chains: [{ id: 'arm', root: [0.2, 0.4], lengths: [0.3, 0.1], side: 1 }] }
  const first = group('arm', 'first')
  const reject = (overrides: Record<string, unknown>, field: string) =>
    assert.throws(() => solvePartSurface({ linkages: [single], surfaceGroups: [first], ...overrides }, viewport), {
      code: 'E_AUTHORING_PART_PATTERN',
      path: '/slots/' + field
    })
  for (const target of [
    [0.21, 0.4],
    [0.8, 0.4]
  ])
    reject({ linkages: [{ ...single, target }] }, 'linkages/0/chains/0')
  reject({ linkages: [single, single] }, 'linkages/1/chains/0/id')
  reject(
    { linkages: [{ ...single, target: [0.2, 0.4], chains: [{ ...single.chains[0], lengths: [0.2, 0.2] }] }] },
    'linkages/0/chains/0'
  )
  reject(
    { linkages: [{ ...single, chains: [{ ...single.chains[0], tip: { length: 0.2, angle: 180 } }] }] },
    'linkages/0/chains/0'
  )
  reject({ linkages: [{ ...single, target: [-0.1, 0.2] }] }, 'linkages/0/target')
  reject({ linkages: [{ ...single, chains: [] }] }, 'linkages/0/chains')
  reject({ linkages: [{ ...contact, chains: [{ ...left, side: 0 }] }] }, 'linkages/0/chains/0/side')
  reject(
    { linkages: [{ ...contact, chains: [{ ...left, tip: { length: -1, angle: 0 } }] }] },
    'linkages/0/chains/0/tip/length'
  )
  reject({ linkages: [{ ...contact, chains: [{ ...left, points: [] }] }] }, 'linkages/0/chains/0')
  reject({ surfaceGroups: [group('arm', 'tip')] }, 'surfaceGroups/0/link/segment')
  reject({ surfaceGroups: [group('other', 'first')] }, 'surfaceGroups/0/link/chain')
  reject({ regions: [{ groups: ['arm-first'], center: 0, halfSpan: 90 }] }, 'regions/0/groups')
  for (const key of ['attach', 'count', 'rise', 'length', 'variation', 'spine', 'partTurn', 'progression']) {
    reject({ surfaceGroups: [{ ...first, [key]: 1 }] }, 'surfaceGroups/0/' + key)
  }
  assert.throws(() => solvePartPattern({ linkages: [single] }, viewport), { path: '/slots/linkages' })
})

test('父段变化同时移动安装点与接触目标，正逆解共享投影前的结构', () => {
  const pivot = { chain: 'base', segment: 'rail', at: 0.2 }
  const stop = { chain: 'base', segment: 'rail', at: 0.85 }
  const solve = (angle: number, root: unknown = pivot, target: unknown = stop) =>
    solvePartSurface(
      {
        linkages: [
          { id: 'base', root: [0.5, 0.5], segments: [{ id: 'rail', length: 0.4, angle }] },
          { target, chains: [{ id: 'tool', lengths: [0.2, 0.2], side: 1, root }] }
        ],
        surfaceGroups: [group('tool', 'first'), group('tool', 'second')]
      },
      viewport
    )
  for (const angle of [-90, 0, 47, 180]) {
    const [one, two] = solve(angle)
    const theta = (angle * Math.PI) / 180
    near(one!.root.x, 300 + 32 * Math.cos(theta))
    near(one!.root.y, 200 + 32 * Math.sin(theta))
    near(end(two!).x, 300 + 136 * Math.cos(theta))
    near(end(two!).y, 200 + 136 * Math.sin(theta))
  }
  assert.throws(() => solve(30, { ...pivot, chain: 'tool' }), { path: '/slots/linkages/1/chains/0/root/chain' })
  assert.throws(() => solve(0, pivot, { ...stop, at: 1.1 }), { path: '/slots/linkages/1/target/at' })
  assert.throws(() => solve(90, pivot, [0, 0]), /residual=.* px/)
})

test('the part linkage consumer retains finite mount pivots and endpoint when viewport scale changes', () => {
  for (const size of [600, 1e200]) {
    const chains = partLinkages(
      [{ target: [0.56, 0.3], chains: [{ id: 'bar', root: [0.2, 0.3], lengths: [0.3, 0.3], side: -1 }] }],
      { width: size, height: size },
      (path, reason) => assert.fail(path + ': ' + reason)
    )
    const first = chains.get('bar')!.get('first')!
    const second = chains.get('bar')!.get('second')!
    // A=(.2,.3), B=(.56,.3), |AM|=|BM|=.3 gives M=(.38,.06).
    near(first.root.x / size, 0.2)
    near(first.root.y / size, 0.3)
    near(second.root.x / size, 0.38)
    near(second.root.y / size, 0.06)
    near(second.root.x / size + second.length * Math.cos(second.angle), 0.56)
    near(second.root.y / size + second.length * Math.sin(second.angle), 0.3)
  }
})
