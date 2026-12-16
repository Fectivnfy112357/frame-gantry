import test from 'node:test'
import assert from 'node:assert/strict'
import { authoring, shapeSolve } from '@framegantry/authoring'

/** figure/ 的 4 个求解成员。 */

test('UT-AUTHORING-018 figure.rig：比例表生成关节，非法比例具名报错', () => {
  const rig = authoring['figure.rig']({})
  assert.equal(rig.height, 7)
  assert.equal(rig.units, 'design')
  assert.ok(Math.abs((rig.joints.head?.y as number) - 7 * (1 - 1 / 14)) < 1e-9)
  assert.equal(rig.bones.length, 13)
  const tall = authoring['figure.rig']({ proportions: { height: 8, headRatio: 1 / 8 } })
  assert.equal(tall.height, 8)
  assert.throws(() => authoring['figure.rig']({ proportions: { height: 0 } }), /E_AUTHORING_RIG_PROPORTION/)
  assert.throws(() => authoring['figure.rig']({ proportions: { headRatio: 0.9 } }), /E_AUTHORING_RIG_PROPORTION/)
  assert.throws(() => authoring['figure.rig']({ units: 'px' as never }), /E_AUTHORING_RIG_UNITS/)
})

test('UT-AUTHORING-019 figure.fk：零角回到 rest，关节旋转保持骨长', () => {
  const rig = authoring['figure.rig']({})
  const rest = authoring['figure.fk']({ rig, angles: {} })
  assert.deepEqual(rest.joints.head, rig.joints.head)
  assert.deepEqual(rest.joints.footR, rig.joints.footR)
  const bent = authoring['figure.fk']({ rig, angles: { neck: 90 } })
  const neck = bent.joints.neck as { x: number; y: number }
  const head = bent.joints.head as { x: number; y: number }
  const restNeck = rig.joints.neck as { x: number; y: number }
  const restHead = rig.joints.head as { x: number; y: number }
  assert.ok(
    Math.abs(
      Math.hypot(head.x - neck.x, head.y - neck.y) - Math.hypot(restHead.x - restNeck.x, restHead.y - restNeck.y)
    ) < 1e-9
  )
  assert.ok(Math.abs(head.x - restHead.x) > 1e-6, '头部随颈关节转走')
  assert.throws(() => authoring['figure.fk']({ rig, angles: { tail: 10 } }), /E_AUTHORING_FK_JOINT/)
})

test('UT-AUTHORING-020 figure.ik：两段闭式解与够不到', () => {
  const reachable = authoring['figure.ik']({ root: [0, 0], target: [3, 0], lengths: [2, 2] })
  assert.equal(reachable.reachable, true)
  assert.ok(Math.abs(Math.hypot(reachable.mid.x, reachable.mid.y) - 2) < 1e-9, '第一段长度守恒')
  assert.ok(reachable.mid.y > 0)
  assert.ok(Math.abs(reachable.angles[0] - 41.409622) < 1e-4)
  const mirrored = authoring['figure.ik']({ root: [0, 0], target: [3, 0], lengths: [2, 2], poleHint: [0, -1] })
  assert.ok(mirrored.mid.y < 0, 'poleHint 决定弯向')
  const far = authoring['figure.ik']({ root: [0, 0], target: [10, 0], lengths: [2, 2] })
  assert.equal(far.reachable, false)
  assert.equal(far.reach, 10)
  const folded = authoring['figure.ik']({ root: [0, 0], target: [0, 0], lengths: [2, 2] })
  assert.equal(folded.reachable, true)
  assert.ok(Math.abs(folded.mid.x) < 1e-9)
  assert.equal(folded.mid.y, 2)
  const decimal = authoring['figure.ik']({ root: [0, 0], target: [0.1, 0], lengths: [0.4, 0.3] })
  assert.equal(decimal.reachable, true)
  assert.equal(decimal.mid.y, 0)
  assert.equal(authoring['figure.ik']({ root: [0, 0], target: [0.9, 0], lengths: [2, 1] }).reachable, false)
  assert.throws(
    () => authoring['figure.ik']({ root: [0, 0], target: [1, 0], lengths: [2] as never }),
    /E_AUTHORING_IK_LENGTH/
  )
})

test('UT-AUTHORING-021 figure.attach：绕关节旋转 + 偏移，返回仿射矩阵', () => {
  const part = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 }
  ]
  const rotated = authoring['figure.attach']({ part, joint: [0, 0], rotation: 90 })
  assert.ok(Math.abs((rotated.polygon[1]?.x as number) - 0) < 1e-9)
  assert.ok(Math.abs((rotated.polygon[1]?.y as number) - 1) < 1e-9)
  assert.ok(Math.abs((rotated.transform[0] as number) - 0) < 1e-9)
  assert.ok(Math.abs((rotated.transform[1] as number) - 1) < 1e-9)
  const offset = authoring['figure.attach']({ part, joint: [0, 0], offset: [5, 2] })
  assert.deepEqual(offset.transform, [1, 0, -0, 1, 5, 2])
  assert.throws(() => authoring['figure.attach']({ part: [], joint: [0, 0] }), /E_AUTHORING_ATTACH_INPUT/)
  assert.throws(() => authoring['figure.attach']({ part, joint: [0] as never }), /E_AUTHORING_ATTACH_JOINT/)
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
