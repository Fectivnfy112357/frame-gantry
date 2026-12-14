import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'

const vendor = install({ THREE: T })
const scene = vendor.bind({})
const material = new T.MeshStandardMaterial()

test('闭合栏杆共用首尾立柱，楼梯沿斜向端点布置，退化路径被拒绝', () => {
  const rail = scene.structure()
  rail.rail(
    [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1]
    ],
    1,
    1,
    0.05,
    material,
    true
  )
  assert.equal(rail.build().children[0].count, 8)
  const stairs = scene.structure()
  stairs.stairs([0, 0, 0], [3, 4, 4], 2, 4, material)
  const batch = stairs.build().children[0]
  assert.equal(batch.count, 4)
  const matrix = new T.Matrix4()
  batch.getMatrixAt(3, matrix)
  const top = new T.Vector3(0, 0.5, 0.5).applyMatrix4(matrix)
  assert.ok(top.distanceTo(new T.Vector3(3, 4, 4)) < 1e-6)
  assert.throws(() => scene.structure().stairs([0, 0, 0], [0, 1, 0], 2, 3, material), /E_STAIRS/)
  assert.throws(
    () =>
      scene.structure().rail(
        [
          [0, 0, 0],
          [0, 0, 0]
        ],
        1,
        0.2,
        0.05,
        material
      ),
    /E_ROUTE_LENGTH/
  )
})

test('入水前零实例不裁掉后续水花，乱序重建与移动接触点均使用同一条轨迹', () => {
  function make(x: number) {
    const track = scene.waterTrack(
      'actor',
      'water',
      [
        { frame: 0, position: [x, 1, 0] },
        { frame: 9, position: [x, -1, 0] }
      ],
      0,
      24
    )
    const spray = scene.spray(track.entries, 24, 20, 0.03, material)
    assert.equal(track.entries[0].frame, 4.5)
    return spray
  }
  const spray = make(0)
  const sample = (f: number) => {
    spray.setFrame(f)
    return Array.from(spray.root.instanceMatrix.array.slice(0, spray.root.count * 16))
  }
  assert.deepEqual(sample(0), [])
  spray.root.computeBoundingSphere()
  assert.equal(spray.root.frustumCulled, false)
  const visible = sample(7)
  assert.equal(visible.length, 20 * 16)
  assert.deepEqual(sample(150), [])
  assert.deepEqual(sample(2), [])
  assert.deepEqual(sample(7), visible)
  const moved = make(3)
  moved.setFrame(7)
  assert.ok(Math.abs(moved.root.instanceMatrix.array[12] - Number(visible[12]) - 3) < 1e-6)
  assert.throws(() => scene.spray([], 0, 20, 0.03, material), /E_SPRAY_INPUT/)
})

test('抛光地面仅绑定平面反射和主题色，缺生产者时拒绝', () => {
  const registrations: unknown[] = []
  const bound = vendor.bind(
    {},
    {
      planarReflection: (spec: unknown) => registrations.push(spec),
      shader: (spec: unknown) => spec
    }
  )
  const floor = bound.polishedFloor('stone', [10, 20], 'color.surface')
  assert.deepEqual(registrations, [{ id: 'stone', surface: floor, normal: [0, 1, 0] }])
  assert.deepEqual(Object.keys(floor.material.uniforms).sort(), ['uReflectedVP', 'uReflection', 'uTint'])
  assert.equal(floor.material.uniforms.uTint.key, 'color.surface')
  assert.throws(() => scene.polishedFloor('stone', [10, 20], 'color.surface'), /E_FLOOR_REFLECTION/)
})

for (const id of ['pool', 'gallery']) {
  test(id + ' 示例通过 SDK 直接编译且保留正式画幅与时间轴', async () => {
    const repo = fileURLToPath(new URL('../../../', import.meta.url))
    const root = join(repo, 'packages/sdk/api/examples/scenery')
    const input = JSON.parse(readFileSync(join(root, id + '.json'), 'utf8'))
    const themeId = input.theme.base
    const { plan, artifact } = await compileAssembly(input, {
      root,
      themeId,
      theme: loadTheme(root, themeId),
      outDir: join(repo, 'out/unit/staging', id)
    })
    assert.deepEqual(
      [plan.compositionWidth, plan.compositionHeight, plan.fps, plan.durationFrames],
      [1920, 1080, 24, 72]
    )
    assert.equal(plan.envRequirement.requiresThree, true)
    assert.match(readFileSync(artifact.entry, 'utf8'), /scene3d\.min\.js/)
  })
}
