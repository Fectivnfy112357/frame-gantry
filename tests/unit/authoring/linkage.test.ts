import test from 'node:test'
import assert from 'node:assert/strict'
import { authoring, shapeSolve } from '@framegantry/authoring'

const segments = [
  { id: 'left', parent: 'beam', length: 2, angle: 90 },
  { id: 'beam', length: 3, angle: 0 },
  { id: 'right', parent: 'beam', length: 1, angle: -90 }
]
test('UT-AUTHORING-018 linkage.rig 支持乱序分枝，拒绝重复、缺失和循环父级', () => {
  const rig = authoring['linkage.rig']({ segments })
  assert.equal(rig.segments[0]!.id, 'beam')
  for (const data of [
    [segments[0]],
    [...segments, segments[0]],
    [{ ...segments[0], parent: 'left' }],
    [{ ...segments[1], length: 0 }]
  ]) {
    assert.throws(() => authoring['linkage.rig']({ segments: data as typeof segments }), /E_AUTHORING_RIG/)
  }
  assert.ok(!Object.keys(authoring).some((s) => s.startsWith('figure.')))
})

test('UT-AUTHORING-019 linkage.fk 沿父段累加旋转，保长并保持分枝独立', () => {
  const rig = authoring['linkage.rig']({ segments })
  const fk = authoring['linkage.fk']
  const a = fk({ rig, root: [4, 5] })
  const b = fk({ rig, root: [4, 5], angles: { beam: 90 } })
  assert.deepEqual(a.beam!.end, { x: 7, y: 5 })
  assert.deepEqual(b.left!.root, b.beam!.end)
  assert.ok(Math.hypot(b.left!.end.x - 2, b.left!.end.y - 8) < 1e-9)
  assert.deepEqual(a.right, fk({ rig, root: [4, 5], angles: { left: 47 } }).right)
  assert.throws(() => fk({ rig, angles: { missing: 10 } }), /E_AUTHORING_FK_JOINT/)
  assert.throws(() => fk({ rig, angles: { beam: NaN } }), /E_AUTHORING_FK_ANGLE/)
  assert.throws(() => fk({ rig: { segments: [{ ...segments[0]!, parent: 'left' }] } }), /E_AUTHORING_RIG_PARENT/)
})

test('UT-AUTHORING-020 linkage.ik：两段闭式解与够不到', () => {
  const reachable = authoring['linkage.ik']({ root: [0, 0], target: [3, 0], lengths: [2, 2] })
  assert.equal(reachable.reachable, true)
  assert.ok(Math.abs(Math.hypot(reachable.mid.x, reachable.mid.y) - 2) < 1e-9, '第一段长度守恒')
  assert.ok(reachable.mid.y > 0)
  assert.ok(Math.abs(reachable.angles[0] - 41.409622) < 1e-4)
  const mirrored = authoring['linkage.ik']({ root: [0, 0], target: [3, 0], lengths: [2, 2], poleHint: [0, -1] })
  assert.ok(mirrored.mid.y < 0, 'poleHint 决定弯向')
  const far = authoring['linkage.ik']({ root: [0, 0], target: [10, 0], lengths: [2, 2] })
  assert.equal(far.reachable, false)
  assert.equal(far.reach, 10)
  assert.equal(far.residual, 6)
  const tiny = authoring['linkage.ik']({ root: [0, 0], target: [3e-12, 0], lengths: [1e-12, 1e-12] })
  assert.equal(tiny.reachable, false)
  assert.ok(Math.abs(tiny.residual - 1e-12) < 1e-25)
  const folded = authoring['linkage.ik']({ root: [0, 0], target: [0, 0], lengths: [2, 2] })
  assert.equal(folded.reachable, true)
  assert.ok(Math.abs(folded.mid.x) < 1e-9)
  assert.equal(folded.mid.y, 2)
  const decimal = authoring['linkage.ik']({ root: [0, 0], target: [0.1, 0], lengths: [0.4, 0.3] })
  assert.equal(decimal.reachable, true)
  assert.equal(decimal.mid.y, 0)
  assert.equal(authoring['linkage.ik']({ root: [0, 0], target: [0.9, 0], lengths: [2, 1] }).reachable, false)
  assert.throws(
    () => authoring['linkage.ik']({ root: [0, 0], target: [1, 0], lengths: [2] as never }),
    /E_AUTHORING_IK_LENGTH/
  )
})

test('UT-AUTHORING-021 linkage.attach：绕关节旋转 + 偏移，返回仿射矩阵', () => {
  const part = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 }
  ]
  const rotated = authoring['linkage.attach']({ part, joint: [0, 0], rotation: 90 })
  assert.ok(Math.abs((rotated.polygon[1]?.x as number) - 0) < 1e-9)
  assert.ok(Math.abs((rotated.polygon[1]?.y as number) - 1) < 1e-9)
  assert.ok(Math.abs((rotated.transform[0] as number) - 0) < 1e-9)
  assert.ok(Math.abs((rotated.transform[1] as number) - 1) < 1e-9)
  const offset = authoring['linkage.attach']({ part, joint: [0, 0], offset: [5, 2] })
  assert.deepEqual(offset.transform, [1, 0, -0, 1, 5, 2])
  assert.throws(() => authoring['linkage.attach']({ part: [], joint: [0, 0] }), /E_AUTHORING_ATTACH_INPUT/)
  assert.throws(() => authoring['linkage.attach']({ part, joint: [0] as never }), /E_AUTHORING_ATTACH_JOINT/)
})

test('UT-AUTHORING-033 shapeSolve 的 figure 分支：一个 part 引用多层形状时逐层解出并带变换', () => {
  const shape = {
    kind: 'shape' as const,
    id: 'head',
    levels: 4,
    parts: [
      {
        id: 'face',
        contour: [
          { x: 0, y: 0 },
          { x: 2, y: 0 },
          { x: 2, y: 2 },
          { x: 0, y: 2 }
        ]
      },
      {
        id: 'hair',
        contour: [
          { x: 0, y: 2 },
          { x: 2, y: 2 },
          { x: 2, y: 3 },
          { x: 0, y: 3 }
        ]
      }
    ],
    layers: []
  }
  const figure = {
    kind: 'figure' as const,
    id: 'f',
    shapes: ['head'],
    parts: [
      {
        id: 'headSlot',
        shape: 'head',
        layer: 1,
        transform: [1, 0, 0, 1, 10, 20] as [number, number, number, number, number, number]
      }
    ],
    layers: []
  }
  const solved = shapeSolve(figure, { frame: 0, shapes: { head: shape } })
  assert.equal(solved.layers.length, 2, '形状的两层都解出来（不静默丢层）')
  assert.deepEqual(
    solved.layers.map((l) => l.id),
    ['headSlot.0', 'headSlot.1']
  )
  assert.deepEqual(solved.layers[0]?.contour[0], { x: 10, y: 20 }, '仿射变换生效')
  assert.throws(() => shapeSolve(figure, { frame: 0 }), /E_AUTHORING_SOLVE_DANGLING/)
})
