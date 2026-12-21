import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ASSEMBLY_VERSION, parseAssembly } from '../../packages/engine/schema/src/index.ts'
import { readStructureRecord } from '../../packages/engine/schema/src/internal/structure-record.ts'
import type { AssemblyDoc, ComponentManifest } from '../../packages/engine/schema/src/index.ts'
import type { AssemblyResolution } from '../../packages/engine/registry/src/index.ts'
import { compileAssembly, interpretAssembly } from '../../packages/engine/compiler/src/assembly.ts'
import { engineComponentRoot, fixtureTheme } from '../helpers/engine-fixtures.ts'

/**
 * 加性扩展「一实体多表象」。
 *
 * 盯两件事：
 *  1 同一实体可以把多镜/多段的表象实例写进 additionalInstances，结构记录给同一 entityId 多条 appearances；
 *  2 既有必保行为不变——同名不同实体仍被拒（不合并），额外表象也要真实、不重复、不被两个实体认领。
 */
const root = fileURLToPath(new URL('../../', import.meta.url))
const scratch = join(root, 'out/structure-evidence/ct-r2')

function doc(over: Partial<AssemblyDoc> = {}): AssemblyDoc {
  return {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'installed-r2', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 3 },
    theme: { base: 'dark-grid' },
    components: [
      { path: 'a', component: { id: 'effect.engine-probe', version: '1.0.0' }, stage: 'dom' },
      {
        path: 'b',
        component: { id: 'effect.engine-probe', version: '1.0.0' },
        stage: 'dom',
        startFrame: 8,
        durationFrames: 16
      }
    ],
    ...over
  } as AssemblyDoc
}

function resolutionFor(paths: string[]): AssemblyResolution {
  const manifest = JSON.parse(
    readFileSync(join(engineComponentRoot, 'effects', 'engine-probe', 'manifest.json'), 'utf8')
  ) as ComponentManifest
  return {
    ok: true,
    faults: [],
    components: paths.map((p) => ({
      declaredPath: p,
      instancePath: p,
      id: 'effect.engine-probe',
      version: '1.0.0',
      stage: 'dom',
      dir: join(engineComponentRoot, 'effects/engine-probe'),
      rootKind: 'project' as const,
      manifest
    })),
    roots: [{ kind: 'project', path: engineComponentRoot }],
    extras: []
  }
}

async function compileInto(name: string, d: AssemblyDoc) {
  const outDir = join(scratch, name)
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  return compileAssembly(d, {
    root,
    outDir,
    packagedComponentRoot: engineComponentRoot,
    toolchainRoot: root,
    theme: fixtureTheme(d.theme.base),
    themeId: d.theme.base
  })
}

test('CT 一实体多表象：契约接纳、结构记录给同一实体多条表象，身份不合并', async () => {
  // 契约层：加性字段被接纳，图仍然只解释当前版本线
  const parsed = parseAssembly(
    doc({ entities: [{ name: 'hero', instance: 'a', additionalInstances: ['b'], appearance: {} }] })
  )
  assert.equal(parsed.ok, true, parsed.ok ? '' : JSON.stringify(parsed.faults))

  const interpreted = interpretAssembly(
    doc({ entities: [{ name: 'hero', instance: 'a', additionalInstances: ['b'], appearance: {} }] }),
    resolutionFor(['a', 'b'])
  )
  assert.deepEqual(interpreted.faults, [], JSON.stringify(interpreted.faults))

  // 记录层：同一 entityId、两条表象，各带自己的帧窗
  const compiled = await compileInto(
    'multi',
    doc({
      entities: [{ name: 'hero', instance: 'a', additionalInstances: ['b'], appearance: {} }]
    } as Partial<AssemblyDoc>)
  )
  const record = readStructureRecord(compiled.artifact)
  assert.ok(record, '编译产物必须挂上结构记录')
  const value = record?.entities.value as {
    dedupCount: number
    unclaimedInstances: string[]
    entities: Array<{
      entityId: string
      appearances: Array<{ instancePath: string; componentId: string; startFrame: number; endFrame: number }>
    }>
  }
  assert.equal(value.dedupCount, 1, '两个表象仍是同一个实体，去重实体数是 1')
  assert.equal(value.entities.length, 1)
  assert.equal(value.entities[0]!.entityId, 'hero')
  assert.deepEqual(
    value.entities[0]!.appearances.map((a) => a.instancePath),
    ['a', 'b']
  )
  // endFrame 是开区间端点（第 24 帧不在区间内），与 plan 的语义一致
  assert.deepEqual(
    value.entities[0]!.appearances.map((a) => [a.startFrame, a.endFrame]),
    [
      [0, 24],
      [8, 24]
    ]
  )
  assert.deepEqual(value.unclaimedInstances, [])

  // 反例 1：同名不同实体仍然拒绝（既有必保行为不变）
  const sameName = interpretAssembly(
    doc({
      entities: [
        { name: 'hero', instance: 'a', appearance: {} },
        { name: 'hero', instance: 'b', appearance: {} }
      ]
    }),
    resolutionFor(['a', 'b'])
  )
  assert.equal(sameName.faults[0]!.code, 'E_ASM_R2_ENTITY_DUPLICATE')

  // 反例 2：额外表象指向不存在的实例
  const unbound = interpretAssembly(
    doc({ entities: [{ name: 'hero', instance: 'a', additionalInstances: ['ghost'], appearance: {} }] }),
    resolutionFor(['a', 'b'])
  )
  assert.equal(unbound.faults[0]!.code, 'E_ASM_R2_UNBOUND')
  assert.equal(unbound.faults[0]!.pointer, '/entities/0/additionalInstances/0')

  // 反例 3：同一实例在一个实体里写两次
  const duplicate = interpretAssembly(
    doc({ entities: [{ name: 'hero', instance: 'a', additionalInstances: ['a'], appearance: {} }] }),
    resolutionFor(['a', 'b'])
  )
  assert.equal(duplicate.faults[0]!.code, 'E_ASM_R2_APPEARANCE_DUPLICATE')

  // 加性边界：两个实体绑定同一实例、且都省略 additionalInstances —— 旧行为不变（不新增拒绝）。
  // 「额外表象抢既有实例」才拒；主 instance 之间怎么用属于旧图既有自由度。
  const sharedPrimary = interpretAssembly(
    doc({
      entities: [
        { name: 'left', instance: 'a', appearance: {} },
        { name: 'right', instance: 'a', appearance: {} }
      ]
    }),
    resolutionFor(['a', 'b'])
  )
  assert.deepEqual(sharedPrimary.faults, [])

  // 第七轮 Low-4：主 instance 共享放行后，结构记录对这种输入给什么，必须有结论。
  // 语义：两个实体就是两个实体（dedupCount=2），各自把同一个实例记成自己的表象；
  // 该实例已被认领，所以 unclaimedInstances 为空。这是旧图既有自由度，不是新增放行。
  const shared = await compileInto(
    'shared-primary',
    doc({
      entities: [
        { name: 'left', instance: 'a', appearance: {} },
        { name: 'right', instance: 'a', appearance: {} }
      ]
    } as Partial<AssemblyDoc>)
  )
  const sharedRecord = readStructureRecord(shared.artifact)
  assert.ok(sharedRecord, '编译产物必须挂上结构记录')
  const sharedValue = sharedRecord?.entities.value as {
    dedupCount: number
    unclaimedInstances: string[]
    entities: Array<{ entityId: string; appearances: Array<{ instancePath: string }> }>
  }
  assert.equal(sharedValue.dedupCount, 2, '两个实体各算一个，不因共享实例合并')
  assert.deepEqual(
    sharedValue.entities.map((e) => [e.entityId, e.appearances.map((a) => a.instancePath)]),
    [
      ['left', ['a']],
      ['right', ['a']]
    ]
  )
  // a 不再出现在 unclaimedInstances 里（已被两个实体认领）；未声明实体的 b 仍会进
  assert.deepEqual(sharedValue.unclaimedInstances, ['b'])

  // 反例 4：一个实例被另一个实体当作额外表象认领
  const claimedTwice = interpretAssembly(
    doc({
      entities: [
        { name: 'hero', instance: 'a', appearance: {} },
        { name: 'rival', instance: 'b', additionalInstances: ['a'], appearance: {} }
      ]
    }),
    resolutionFor(['a', 'b'])
  )
  assert.equal(claimedTwice.faults[0]!.code, 'E_ASM_R2_INSTANCE_CLAIMED')
})
