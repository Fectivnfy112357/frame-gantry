import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import { mountedFinish, type Finish } from '../../../packages/engine/scene3d/src/materials/finish.ts'
import { checkLamps, compileLamp, type LampCue } from '../../../packages/engine/compiler/src/shot-lamps.ts'
import { effectUse } from '../../../packages/engine/compiler/src/adapters/effect-use.ts'

const scalar = (name: string) => ({ key: 'material.' + name, as: 'number' as const })

test('奇数画幅的两个挂载分开核算，重复领取媒体缓冲被拒，释放后可重新准备', () => {
  const reports: object[] = []
  const mount = effectUse((entry) => reports.push(entry))
  const width = 315,
    height = 179
  const limits = {
    residentBytes: width * height * 24 + 48,
    scratchBytes: width * height * 8,
    points: 2,
    indices: 3,
    vertices: 3
  }
  const bind = (instancePath: string) =>
    mount({ instancePath, width, height, effects: { limits, lamps: [], views: [], cuts: [] } } as never)!
  const first = bind('left'),
    second = bind('right')
  first.mount()
  second.mount()
  first.add({ residentBytes: 24, points: 1 })
  second.add({ residentBytes: 24, points: 1 })
  first.screen()
  assert.throws(() => second.screen(), /budget exceeded/)
  first.dispose()
  assert.throws(() => first.screen(), /expired/)
  second.screen()
  second.dispose()
  assert.deepEqual(reports.at(-1), {
    instance: 'right',
    released: { ...limits, residentBytes: width * height * 24 + 24, vertices: 0, indices: 0, points: 1 },
    owners: 0
  })
})
const color = { key: 'color.ink', as: 'srgb' as const }
const roughness = scalar('roughness')
const glass = {
  kind: 'glass' as const,
  color,
  roughness,
  transmission: scalar('glass'),
  ior: scalar('ior'),
  thickness: scalar('depth')
}
const brushed: Finish = {
  base: {
    kind: 'metal',
    color,
    roughness,
    metalness: scalar('metal'),
    brush: { amount: scalar('glass'), radians: scalar('angle'), direction: { assetId: 'dir', uvSet: 0, data: 'brush' } }
  }
}
function setup() {
  const tokens: Record<string, string | number> = {
    'color.ink': '#80a0cf',
    'material.glass': '0.8',
    'material.ior': 1.45,
    'material.roughness': '0.125',
    'material.depth': 0.04,
    'material.metal': 1,
    'material.angle': Math.PI / 2,
    'material.lo': 300,
    'material.hi': 500,
    'material.zero': 0
  }
  const scene = new T.Scene()
  const mesh = new T.Mesh(new T.BoxGeometry(), [new T.MeshStandardMaterial(), new T.MeshStandardMaterial()])
  scene.add(mesh)
  const resources: { dispose(): void }[] = []
  const loads: string[] = []
  const finish = mountedFinish(T, {
    resolveToken: (key) => tokens[key] ?? null,
    readScene: () => scene,
    retainResource: (r) => resources.push(r),
    finishTexture: async (id, role) => {
      loads.push(id + '/' + role)
      if (id === 'broken') throw Error('failed to decode')
      const map = new T.Texture()
      if (id === 'color') map.colorSpace = T.SRGBColorSpace
      return map
    }
  })
  return { mesh, scene, finish, loads, tokens, dispose: () => resources.forEach((r) => r.dispose()) }
}
test('点名替换物理槽，方向图和厚度图按线性数据，切线副本不污染共享几何，撤回恢复原对象', async () => {
  const { mesh, finish, loads, dispose } = setup()
  const geometry = mesh.geometry,
    prior = [...mesh.material]
  const { material } = await finish(mesh, 0, brushed)
  assert.ok(material.isMeshPhysicalMaterial)
  assert.equal(material.anisotropyRotation, Math.PI / 2)
  assert.equal(material.anisotropyMap.colorSpace, T.NoColorSpace)
  assert.ok(mesh.geometry.attributes.tangent)
  assert.ok(!geometry.attributes.tangent)
  assert.equal(mesh.material[1], prior[1])
  const pane = await finish(mesh, 1, {
    base: glass,
    clear: { amount: scalar('metal'), roughness },
    film: {
      strength: scalar('zero'),
      ior: scalar('ior'),
      thicknessNm: [scalar('lo'), scalar('hi')],
      map: { assetId: 'film', data: 'thickness', uvSet: 0 }
    }
  })
  assert.equal(pane.material.clearcoat, 1)
  assert.equal(pane.material.iridescence, 0)
  assert.equal(pane.material.transmission, 0.8)
  assert.equal(pane.material.opacity, 1)
  assert.equal(pane.material.iridescenceThicknessMinimum, 300)
  assert.equal(pane.material.iridescenceThicknessMaximum, 500)
  assert.deepEqual(loads, ['dir/roughness', 'film/roughness'])
  await assert.rejects(finish(mesh, 0, brushed), /already bound/)
  dispose()
  assert.equal(mesh.geometry, geometry)
  for (const [i, m] of prior.entries()) assert.equal(mesh.material[i], m)
})
test('两个方向槽共用切线副本，交错撤销和中途加载失败只释放最后一个读者的资源', async () => {
  const { mesh, finish, dispose } = setup()
  const original = mesh.geometry
  const a = await finish(mesh, 0, brushed)
  const clone = mesh.geometry
  let releases = 0
  clone.addEventListener('dispose', () => releases++)
  const failed = structuredClone(brushed)
  if (failed.base.kind === 'metal') failed.base.brush!.direction!.assetId = 'broken'
  await assert.rejects(finish(mesh, 1, failed), /failed to decode/)
  const b = await finish(mesh, 1, brushed)
  a.dispose()
  assert.equal(mesh.geometry, clone)
  assert.equal(releases, 0)
  b.dispose()
  assert.equal(mesh.geometry, original)
  dispose()
  assert.equal(releases, 1)
})
test('玻璃扩散按透射粗糙度，错误单位、槽、令牌、颜色解码、缺图和无效 UV 在换材前中止', async () => {
  const { mesh, finish, tokens } = setup()
  const prior = mesh.material[0]
  const frost = { kind: 'frost' as const, mode: 'transmission' as const, glass, diffusion: scalar('glass') }
  const good = await finish(mesh, 0, { base: frost })
  assert.equal(good.material.roughness, 1 - (1 - 0.125) * (1 - 0.8))
  good.dispose()
  for (const input of [
    { base: { ...frost, maxRadiusPx: 3 } },
    { base: { ...glass, ior: scalar('depth') } },
    { base: glass, film: { strength: scalar('metal'), ior: scalar('ior'), thicknessNm: [scalar('hi'), scalar('lo')] } },
    ...['broken', 'color'].map((assetId) => ({ base: { ...frost, normalMap: { assetId, uvSet: 0, data: 'normal' } } }))
  ])
    await assert.rejects(finish(mesh, 0, input as Finish), /E_SURFACE_FINISH|failed to decode/)
  tokens['material.glass'] = ''
  await assert.rejects(finish(mesh, 0, { base: glass }), /invalid/)
  tokens['material.glass'] = '0.8'
  mesh.geometry.deleteAttribute('uv')
  await assert.rejects(finish(mesh, 0, brushed), /UV/)
  await assert.rejects(finish(mesh, 4, brushed), /slot/)
  assert.equal(mesh.material[0], prior)
})
test('灯组编号、光束覆盖与光轨检查都在渲染前完成', () => {
  const span = [0, 12] as const
  const gain = [
    { frame: 0, value: 1, ease: 'linear' },
    { frame: 12, value: 1, ease: 'linear' }
  ] as const
  const cue: LampCue = {
    id: 'a',
    instance: 'room',
    kind: 'studio',
    span,
    target: { id: 'step', instance: 'room', kind: 'point' },
    frameOfReference: 'view',
    keyDirection: [1, 1, 1],
    sourceRange: [2, 8],
    tint: { key: 'color.ink', as: 'srgb' },
    gain,
    fillRatio: 0.5,
    rimRatio: 0.4,
    keyShadow: true
  }
  const medium: LampCue = {
    kind: 'shaft',
    instance: 'room',
    span,
    bounds: [
      [-1, -1, -1],
      [1, 1, 1]
    ],
    density: 0.1,
    steps: 8,
    source: { role: 'key', id: 'a' }
  }
  const limits = { residentBytes: 512000, scratchBytes: 512000 }
  checkLamps([compileLamp(cue, limits), compileLamp(medium, limits)])
  assert.throws(() => checkLamps([cue, cue]), /duplicate/)
  assert.throws(() => checkLamps([{ ...cue, keyShadow: false }, medium]), /missing shadow/)
  assert.throws(() => compileLamp({ ...cue, gain: [...gain, ...gain] }, limits), /coverage/)
  assert.throws(() => compileLamp({ ...medium, steps: -1 }, limits), /E_SHOT_LAMP/)
})
