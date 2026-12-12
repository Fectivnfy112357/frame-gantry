import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ASSEMBLY_VERSION } from '../../../packages/engine/schema/src/index.ts'
import type { AssemblyDoc } from '../../../packages/engine/schema/src/index.ts'
import { assertSingleDelta, visibilityWitnessVariant } from '../../../packages/engine/compiler/src/assembly-variant.ts'

/**
 * UT-QC-07：见证对照图的构造（A01）。
 *
 * 对照图必须只改目标节点的时间窗；本来就不在窗口内的实例直接拒绝（空操作不算见证）。
 */
function doc(): AssemblyDoc {
  return {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'variant', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 1 },
    theme: { base: 'dark-grid' },
    components: [
      { path: 'a', component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'dom' },
      {
        path: 'b',
        component: { id: 'effect.pulse', version: '1.0.0' },
        stage: 'dom',
        startFrame: 8,
        durationFrames: 4
      },
      {
        path: 'beyond',
        component: { id: 'effect.pulse', version: '1.0.0' },
        stage: 'dom',
        startFrame: 30,
        durationFrames: 2
      }
    ]
  } as AssemblyDoc
}

test('UT-QC-07 对照图只把目标实例推出渲染窗口，其余字段逐字相同', () => {
  const base = doc()
  const variant = visibilityWitnessVariant(base, 'a')
  const target = variant.doc.components.find((c) => c.path === 'a')!
  assert.equal(target.startFrame, 24)
  assert.equal(target.durationFrames, 1)
  assert.deepEqual(variant.originalWindow, { startFrame: 0, durationFrames: 24 })
  assert.notEqual(variant.baseDigest, variant.variantDigest)
  // 其余节点没被动过
  assert.deepEqual(variant.doc.components.slice(1), base.components.slice(1))
  assert.doesNotThrow(() => assertSingleDelta(base, variant.doc, 'a'))
  // 入参未被改动
  assert.equal(base.components[0]!.startFrame, undefined)
})

test('UT-QC-07 未知路径与空操作都被拒：不可见的实例不能当见证对象', () => {
  assert.throws(() => visibilityWitnessVariant(doc(), 'ghost'), /E_VIS_VARIANT_UNKNOWN/)
  assert.throws(() => visibilityWitnessVariant(doc(), 'beyond'), /E_VIS_VARIANT_NOOP/)
})

test('UT-QC-07 差异不止目标节点时对账失败，不把别的改动算成「这条实例的贡献」', () => {
  const base = doc()
  const variant = visibilityWitnessVariant(base, 'a')
  const drifted = structuredClone(variant.doc)
  drifted.components[1]!.durationFrames = 5
  assert.throws(() => assertSingleDelta(base, drifted, 'a'), /E_VIS_VARIANT_DRIFT/)
})
