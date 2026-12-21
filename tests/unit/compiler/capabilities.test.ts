import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { authoring } from '@framegantry/authoring'
import { describeCapabilities, findCapabilities } from '@framegantry/compiler'
import { createPagePrimitives } from '../../../packages/engine/compiler/src/primitives/index.ts'
import { primitiveUsage } from '../../../packages/engine/compiler/src/primitives/usage.ts'
import { install } from '../../../packages/engine/scene3d/src/vendor-entry.ts'
import { install as installAuthoring } from '../../../packages/engine/authoring/src/vendor-entry.ts'

test('目录从实际脚本、页面原语、三维和绘制通道检验调用位置，扫掠例长四米，退化截面拒绝', () => {
  const { entries } = describeCapabilities()
  assert.equal(new Set(entries.map((e) => e.id)).size, entries.length)
  const { ns } = createPagePrimitives()
  const scene = install({ THREE }).bind({})
  for (const e of entries) {
    if (e.id.startsWith('authoring.'))
      assert.equal(typeof authoring[e.id.slice('authoring.'.length) as keyof typeof authoring], 'function')
    if (e.id.startsWith('prim.')) {
      const [, group, name] = e.id.split('.')
      assert.equal(typeof ns[group!]![name!], 'function')
      const { args, invalid } = primitiveUsage(group + '.' + name)
      const invoke = (values: unknown[]) => Reflect.apply(ns[group!]![name!]!, null, values)
      assert.notEqual(invoke(args), undefined, e.id)
      assert.throws(
        () => invoke(invalid),
        (error: { code: string }) => e.errors.includes(error.code),
        e.id
      )
      assert.equal(e.example, e.entry + '(' + args.map((v) => JSON.stringify(v)).join(',') + ')')
    }
    if (e.id.startsWith('scene3d.')) {
      const [, group, name] = e.id.split('.')
      assert.equal(typeof scene[group!][name!], 'function')
    }
  }
  assert.equal(typeof scene.direct, 'function')
  assert.equal(typeof scene.finish, 'function')
  assert.equal(typeof scene.projectOpaqueAnchor, 'function')
  assert.equal(typeof installAuthoring({}).query.screenLabel, 'function')
  const sweep = entries.find((e) => e.id === 'scene3d.geom.sweep')!
  const example = sweep.example as { spec: object; length: number }
  assert.equal(scene.geom.sweep(example.spec).length, 4)
  assert.throws(() =>
    scene.geom.sweep({
      ...example.spec,
      profile: [
        [0, 0],
        [0, 0],
        [0, 0]
      ]
    })
  )
})

test('按设备、输入、阶段和空间检索，建议缺失的投影，零命中说明范围', () => {
  assert.ok(
    findCapabilities({ goal: '水滴', devices: ['world.producer'] }).available.some((e) => e.id === 'world.motion')
  )
  const blocked = findCapabilities({ goal: 'sweep', phase: 'mount' })
  assert.equal(
    findCapabilities({ goal: '薄膜', phase: 'mount', devices: ['requiresThree'], inputs: ['mesh', 'slot', 'base'] })
      .available[0]?.entry,
    'ctx.scene3d.finish'
  )
  assert.deepEqual(blocked.missing[0]!.needs, ['requiresThree'])
  assert.equal(findCapabilities({ goal: 'sweep', phase: 'draw' }).conflicts[0]?.reason, 'phase=mount')
  assert.equal(
    findCapabilities({ phase: 'mount', goal: 'sweep', result: 'length', devices: ['requiresThree'] }).available[0]
      ?.entry,
    'ctx.scene3d.geom.sweep'
  )
  const label = findCapabilities({
    goal: '探针旁显示读数',
    space: 'screen',
    devices: ['authoring'],
    inputs: ['attachPoint']
  })
  assert.ok(label.missing.some((m) => m.needs.includes('screenProjection')))
  assert.match(findCapabilities({ goal: 'no such operation' }).gaps.at(-1)!, /未命中/)
})

test('中英文职责与调用名定位同一组件入口，镜头示例给出调用指南和缺失资源', () => {
  const devices = ['requiresThree']
  const scene = install({ THREE }).bind({})
  for (const [goal, english, entry] of [
    ['形变', 'deformation', 'ctx.scene3d.geom.deformation'],
    ['散布', 'scatterOn', 'ctx.scene3d.geom.scatterOn'],
    ['面积散布', 'scatterArea', 'ctx.scene3d.geom.scatterArea'],
    ['细节层级', 'LOD', 'ctx.scene3d.geom.selectDetail'],
    ['透射', 'transmission', 'ctx.scene3d.finish']
  ] as const) {
    for (const term of [goal, english, entry]) {
      const item = findCapabilities({ goal: term, devices }).available.find((e) => e.entry === entry)
      assert.ok(item, term)
      assert.ok(item.guide.startsWith('doc/guides/render.md#'))
      assert.equal(
        typeof entry
          .split('.')
          .slice(2)
          .reduce((obj, field) => obj[field], scene as any),
        'function'
      )
    }
  }
  const shots = findCapabilities({ goal: 'shotEffects', phase: 'script', devices }).available
  assert.deepEqual(
    shots.map((e) => e.id),
    ['shotEffects.views', 'shotEffects.lamps', 'shotEffects.cuts', 'shotEffects.cuts.shutter']
  )
  for (const item of shots) assert.ok(item.guide.includes('#'))
  for (const goal of ['扫光', 'sweep', 'shotEffects.lamps'])
    assert.ok(findCapabilities({ goal, devices, phase: 'script' }).available.some((e) => e.id === 'shotEffects.lamps'))
  assert.deepEqual(findCapabilities({ goal: 'bindings.view', devices }).missing[0]?.needs, ['shot.transitions'])
})
