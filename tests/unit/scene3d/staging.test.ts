import { mountSpray } from '../../../packages/engine/scene3d/src/environment/spray-mesh.ts'
import { dropletSample } from '../../../packages/engine/scene3d/src/environment/spray.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { prepareEffectWindow } from '../../../packages/engine/scene3d/src/environment/effect-window.ts'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileAssembly, loadTheme } from '@framegantry/sdk'

const vendor = install({ THREE: T })
const scene = vendor.bind({})
const material = new T.MeshStandardMaterial()
const sprayMesh = (sources: Parameters<typeof mountSpray>[1], count: number, radius: number, material: object) =>
  mountSpray(T, sources, count, radius, () => material)!

test('梁返回可继续调整的网格，变换后两个端点与输入一致', () => {
  const frame = scene.structure()
  const beam = frame.beam([0, 1, 2], [3, 5, 2], [0.3, 0.4], material)
  assert.ok(beam instanceof T.Mesh)
  assert.equal(beam.material, material)
  assert.ok(beam.localToWorld(new T.Vector3(0, -0.5, 0)).distanceTo(new T.Vector3(0, 1, 2)) < 1e-6)
  assert.ok(beam.localToWorld(new T.Vector3(0, 0.5, 0)).distanceTo(new T.Vector3(3, 5, 2)) < 1e-6)
})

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

test('初始浸没不产生喷溅，缺少来源查询时拒绝', () => {
  const track = scene.waterTrack(
    'stone',
    'body',
    'water',
    [
      { frame: 0, position: [0, -1, 0] },
      { frame: 24, position: [0, 1, 0] },
      { frame: 48, position: [0, -1, 0] }
    ],
    0,
    24
  )
  const material = new T.MeshBasicMaterial()
  const source = track.contactSource('shot')
  assert.throws(() => sprayMesh([{ contacts: track.entries }] as any, 20, 0.03, material), /E_SPRAY_INPUT/)
  const spray = sprayMesh([{ contacts: track.entries, source }], 20, 0.03, material)
  spray.atSeconds(0)
  assert.equal(spray.root.count, 0)
  spray.atSeconds(37 / 24)
  assert.ok(spray.root.count > 0)
})

test('入水前零实例不裁掉后续水花，乱序重建与移动接触点均使用同一条轨迹', () => {
  function make(x: number) {
    const track = scene.waterTrack(
      'actor',
      'body',
      'water',
      [
        { frame: 0, position: [x, 1, 0] },
        { frame: 9, position: [x, -1, 0] }
      ],
      0,
      24
    )
    const spray = sprayMesh([{ contacts: track.entries, source: track.contactSource('shot') }], 20, 0.03, material)
    assert.equal(track.entries[0].seconds, 4.5 / 24)
    return spray
  }
  const spray = make(0)
  const sample = (f: number) => {
    spray.atSeconds(f / 24)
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
  moved.atSeconds(7 / 24)
  assert.ok(Math.abs(moved.root.instanceMatrix.array[12] - Number(visible[12]) - 3) < 1e-6)
  assert.throws(() => sprayMesh([], 20, 0, material), /E_SPRAY_INPUT/)
})

test('水滴长轴跟随弹道速度，中心与接触事件的解析采样一致', () => {
  const fps = 24
  const track = scene.waterTrack(
    'ball',
    'body',
    'surface',
    [
      { frame: 0, position: [1, 1, 0] },
      { frame: 6, position: [2, -1, 1] }
    ],
    0,
    fps
  )
  const [hit] = track.entries
  const spray = sprayMesh([{ contacts: track.entries, source: track.contactSource('shot') }], 32, 0.018, material)
  const sample = (time: number) => {
    const position = dropletSample(hit, 0, time)?.position ?? null
    assert.ok(position, '水滴在预期采样窗存活')
    return new T.Vector3(...position)
  }
  const m = new T.Matrix4()
  for (const t of [0.14, 0.48]) {
    spray.atSeconds(hit.seconds + t)
    assert.ok(spray.root.count > 0)
    spray.root.getMatrixAt(0, m)
    assert.ok(new T.Vector3().setFromMatrixPosition(m).distanceTo(sample(t)) < 1e-6)
    const velocity = sample(t + 0.001)
      .sub(sample(t - 0.001))
      .normalize()
    const axis = new T.Vector3().setFromMatrixColumn(m, 1)
    assert.ok(axis.length() > new T.Vector3().setFromMatrixColumn(m, 0).length())
    assert.ok(axis.normalize().dot(velocity) > 0.99999)
    assert.equal(velocity.y > 0, t < 0.2)
  }
  spray.atSeconds(hit.seconds + 2)
  assert.equal(spray.root.count, 0)
})

test('spray particles are absent at their exact landing second and may only reappear before it', () => {
  const fps = 24
  const track = scene.waterTrack(
    'ball',
    'body',
    'surface',
    [
      { frame: 0, position: [0, 1, 0] },
      { frame: fps, position: [0, -1, 0] }
    ],
    0,
    fps
  )
  const [entry] = track.entries
  const strength = Math.abs(entry.relativeVelocity[1])
  const launch = strength * (0.17 + 0.44 * ((0x6c8e9cf5 >>> 0) / 4294967296))
  const expires = launch / 4.905
  assert.ok(dropletSample(entry, 0, expires - 0.001)?.position ?? null)
  assert.equal(dropletSample(entry, 0, expires)?.position ?? null, null)
  assert.equal(dropletSample(entry, 0, expires + 0.001)?.position ?? null, null)
  assert.ok(dropletSample(entry, 0, expires - 0.001)?.position ?? null)
})

test('the adopted spray keeps particle centers across delivery rates and unrelated simultaneous sources', () => {
  function at(fps: number, withOther: boolean) {
    const source = (id: string, x: number) => {
      const track = scene.waterTrack(
        id,
        'body',
        'surface',
        [
          { frame: 0, position: [x, 1, 0] },
          { frame: fps, position: [x + 1, -1, 0] }
        ],
        0,
        fps
      )
      return { contacts: track.entries, source: track.contactSource('shot') }
    }
    const first = source('kept', 0)
    const spray = sprayMesh(withOther ? [source('earlier-id', 50), first] : [first], 15, 0.018, material)
    function centers(seconds: number) {
      spray.atSeconds(seconds)
      const out = []
      for (let i = 0; i < spray.root.count; i++) {
        const m = new T.Matrix4()
        spray.root.getMatrixAt(i, m)
        const center = new T.Vector3().setFromMatrixPosition(m).toArray()
        if (center[0] < 20) out.push(center)
      }
      return out
    }
    const visible = centers(0.5833333333333334)
    assert.ok(visible.length > 0)
    assert.deepEqual(centers(3), [])
    assert.deepEqual(centers(0.1), [])
    assert.deepEqual(centers(0.5833333333333334), visible)
    return visible
  }
  assert.deepEqual(at(24, false), at(60, true))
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
  assert.throws(() => scene.polishedFloor('stone', [10, 20], 'color.surface'), /E_DOMAIN_MATERIAL_REFLECTION/)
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

test('喷溅按同源接触去重，异源同刻事件逆序提交仍给出相同实例', () => {
  const track = (x: number) =>
    scene.waterTrack(
      'actor',
      'body',
      'water',
      [
        { frame: 0, position: [x, 1, 0] },
        { frame: 9, position: [x, -1, 0] }
      ],
      0,
      24
    )
  const a = track(0)
  const b = track(3)
  const group = (which: typeof a, id: string) => ({ contacts: which.entries, source: which.contactSource(id) })
  const first = group(a, 'a')
  const second = group(b, 'b')
  const matrices = (groups: (typeof first)[]) => {
    const spray = sprayMesh(groups, 8, 0.03, new T.MeshBasicMaterial())
    spray.atSeconds(7 / 24)
    return Array.from(spray.root.instanceMatrix.array.slice(0, spray.root.count * 16))
  }
  assert.equal(matrices([first, first]).length, 8 * 16)
  assert.equal(matrices([first, second]).length, 16 * 16)
  assert.deepEqual(matrices([second, first, first]), matrices([first, second]))
  assert.throws(() => matrices([first, group(b, 'a')]), /E_WATER_EVENT_CONFLICT/)
})

test('效果窗口与全扫描一致：很早的长事件、同刻顺序、边界和乱序查询', () => {
  const entries = [
    { value: 'long', start: 0, lifetime: 45 },
    ...Array.from({ length: 64 }, (_, i) => ({ value: String(i), start: i + 1, lifetime: 1 })),
    { value: 'same-1', start: 64, lifetime: 0 },
    { value: 'same-2', start: 64, lifetime: 4 }
  ]
  const window = prepareEffectWindow(entries)
  assert.equal(
    window.peak,
    Math.max(
      ...entries.map(
        ({ start: seconds }) =>
          entries.filter(({ start, lifetime }) => seconds >= start && seconds - start < lifetime).length
      )
    )
  )
  for (const seconds of [64, 1, 45 + 1e-9, 68, 45, -1, 44, 128, 64]) {
    const found: Array<[string, number]> = []
    window.forEachAt(seconds, (value, age) => found.push([value, age]))
    const expected = entries
      .filter(({ start, lifetime }) => seconds >= start && seconds - start < lifetime)
      .map(({ value, start }) => [value, seconds - start])
    assert.deepEqual(found, expected)
  }
})

test('正式喷溅只为同时存活的事件分配实例，回跳仍能画出较早的接触', () => {
  const fps = 24
  const track = (id: string, start: number, x: number) =>
    scene.waterTrack(
      id,
      'body',
      'water',
      [
        { frame: start, position: [x, 1, 0] },
        { frame: start + 12, position: [x, -1, 0] }
      ],
      0,
      fps
    )
  const a = track('first', 0, 0)
  const b = track('later', 240, 2)
  const spray = sprayMesh(
    [a, b].map((value) => ({ contacts: value.entries, source: value.contactSource('shot') })),
    8,
    0.03,
    material
  )
  assert.equal(spray.root.instanceMatrix.array.length, 8 * 16)
  for (const [frame, x] of [
    [246, 2],
    [6, 0],
    [120, null],
    [246, 2]
  ] as const) {
    spray.atSeconds(frame / fps)
    assert.equal(spray.root.count, x === null ? 0 : 8)
    if (x !== null) assert.equal(spray.root.instanceMatrix.array[12], x)
  }
})

test('spray streaks preserve the shipped 24 fps look and seek identically at shared source seconds', () => {
  const radius = 0.3
  const sample = (fps: number, times: number[]) => {
    const track = scene.waterTrack(
      'ball',
      'body',
      'surface',
      [
        { frame: 0, position: [0, 1, 0] },
        { frame: fps, position: [0, -1, 0] }
      ],
      0,
      fps
    )
    const spray = sprayMesh([{ contacts: track.entries, source: track.contactSource('shot') }], 16, radius, material)
    return times.map((time) => {
      spray.atSeconds(time)
      assert.ok(spray.root.count > 0)
      const drop = dropletSample(track.entries[0]!, 0, time - 0.5)
      assert.ok(drop)
      const matrix = new T.Matrix4()
      spray.root.getMatrixAt(0, matrix)
      const x = new T.Vector3().setFromMatrixColumn(matrix, 0).length()
      const y = new T.Vector3().setFromMatrixColumn(matrix, 1).length()
      const expected = Math.hypot(...drop.velocity) / (radius * 24 * 6)
      assert.ok(expected > 0.005 && expected < 2.6)
      assert.ok(Math.abs(y - x - expected) < 1e-6)
      assert.ok(new T.Vector3().setFromMatrixPosition(matrix).distanceTo(new T.Vector3(...drop.position)) < 1e-6)
      return Array.from(spray.root.instanceMatrix.array.slice(0, spray.root.count * 16))
    })
  }
  const seconds = [0.515625, 0.53125]
  const baseline = sample(24, seconds)
  for (const fps of [30, 60, 120]) assert.deepEqual(sample(fps, [...seconds].reverse()).reverse(), baseline)
})
