import assert from 'node:assert/strict'
import test from 'node:test'
import { ASSEMBLY_VERSION, type AssemblyDoc, type AssemblyNode } from '@framegantry/schema'
import { resolveWorldOwners } from '../../../packages/engine/registry/src/world-owners.ts'

const layer = (path: string, children?: AssemblyNode[]): AssemblyNode => ({
  path,
  component: { id: 'example.node', version: '1.0.0' },
  stage: 'dom',
  ...(children ? { children } : {})
})
function doc(components: AssemblyNode[], entities: AssemblyDoc['entities']): AssemblyDoc {
  return {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'world', width: 320, height: 180, fps: 24, durationFrames: 4, seed: 43 },
    theme: { base: 'dark-grid' },
    components,
    entities
  }
}
const instances = (...paths: string[]) => paths.map((instancePath) => ({ instancePath }))

test('装配下标和展示路径变化不改明示实体键，未声明的同名实例不参与', () => {
  const before = doc(
    [layer('shot', [layer('main'), layer('reverse')]), layer('hero')],
    [{ name: 'hero', instance: 'main', additionalInstances: ['reverse'], appearance: {} }]
  )
  const after = doc(
    [layer('shot', [layer('subtitle'), layer('renamed'), layer('another-angle')])],
    [{ name: 'hero', instance: 'renamed', additionalInstances: ['another-angle'], appearance: {} }]
  )
  assert.deepEqual(resolveWorldOwners(before, instances('shot', 'shot/children[0]', 'shot/children[1]', 'hero')), [
    { instancePath: 'shot/children[0]', ownerKey: 'hero' },
    { instancePath: 'shot/children[1]', ownerKey: 'hero' }
  ])
  assert.deepEqual(
    resolveWorldOwners(after, instances('shot', 'shot/children[0]', 'shot/children[1]', 'shot/children[2]')),
    [
      { instancePath: 'shot/children[1]', ownerKey: 'hero' },
      { instancePath: 'shot/children[2]', ownerKey: 'hero' }
    ]
  )
})

test('既有重复主表象不认作唯一物理身份，缺少已编译实例具名拒绝', () => {
  const assembly = doc(
    [layer('shot')],
    [
      { name: 'hero', instance: 'shot', appearance: {} },
      { name: 'rival', instance: 'shot', appearance: {} }
    ]
  )
  assert.deepEqual(resolveWorldOwners(assembly, instances('shot')), [])
  assert.throws(() => resolveWorldOwners(assembly, instances('other')), /E_WORLD_OWNER_UNBOUND: shot/)
})
