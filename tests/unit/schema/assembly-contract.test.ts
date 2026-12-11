import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ASSEMBLY_SOLVE_LEVELS,
  ASSEMBLY_VERSION,
  assemblyFaultCodes,
  canonicalPaths,
  parseAssembly
} from '@framegantry/schema'
import type { AssemblyDoc } from '@framegantry/schema'

/** 最小合法装配图：一个 dom 阶段的节点，其余字段全缺省。 */
export function minimalDoc(): Record<string, unknown> {
  return {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'qp2-min', width: 320, height: 180, fps: 30, durationFrames: 10, seed: 7 },
    theme: { base: 'dark-grid' },
    components: [{ path: 'main', component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'dom' }]
  }
}

test('UT-QC-01 装配契约：版本必须显式且只解释当前版本，未知字段与禁绑定键一律拒绝', () => {
  const ok = parseAssembly(minimalDoc())
  assert.equal(ok.ok, true, 'minimal doc must parse')

  const missing = parseAssembly({ ...minimalDoc(), assemblyVersion: undefined })
  assert.equal(missing.ok, false)
  assert.deepEqual(assemblyFaultCodes(missing), ['E_ASM_VERSION_MISSING'])

  const unsupported = parseAssembly({ ...minimalDoc(), assemblyVersion: 'qpa/0.9.0' })
  assert.equal(unsupported.ok, false)
  assert.deepEqual(assemblyFaultCodes(unsupported), ['E_ASM_VERSION_UNSUPPORTED'])
  if (!unsupported.ok) assert.match(unsupported.faults[0]!.why, /不做向旧版本的回落解析/)

  const unknownField = parseAssembly({ ...minimalDoc(), extraTop: 1 })
  assert.equal(unknownField.ok, false)
  assert.deepEqual(assemblyFaultCodes(unknownField), ['E_ASM_FIELD'])

  // 否命题的正向夹具：给一个真的 raw 句柄字段，必须被拒（不是「什么都没拦」）
  const rawHandle = minimalDoc() as { components: Array<Record<string, unknown>> }
  rawHandle.components[0]!.raw = 'canvas'
  const forbidden = parseAssembly(rawHandle)
  assert.equal(forbidden.ok, false)
  assert.deepEqual(assemblyFaultCodes(forbidden), ['E_ASM_BINDING_FORBIDDEN'])
  if (!forbidden.ok) assert.equal(forbidden.faults[0]!.pointer, '/components/0/raw')

  const primitives = parseAssembly({ ...minimalDoc(), primitiveModules: ['./p.ts'] })
  assert.equal(primitives.ok, false)
  assert.deepEqual(assemblyFaultCodes(primitives), ['E_ASM_BINDING_FORBIDDEN'])
})

test('UT-QC-02 装配契约：节点数/深度/同层路径重复都有界且拒绝，不静默丢弃', () => {
  const deep = minimalDoc()
  let node: Record<string, unknown> = { path: 'n1', component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'dom' }
  const root = node
  for (let i = 2; i <= 6; i += 1) {
    const child = { path: 'n' + i, component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'dom' }
    node.children = [child]
    node = child
  }
  deep.components = [root]
  const tooDeep = parseAssembly(deep)
  assert.equal(tooDeep.ok, false)
  assert.ok(assemblyFaultCodes(tooDeep).includes('E_ASM_DEPTH'))

  const dup = minimalDoc()
  dup.components = [
    { path: 'same', component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'dom' },
    { path: 'same', component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'dom' }
  ]
  const duplicated = parseAssembly(dup)
  assert.equal(duplicated.ok, false)
  assert.deepEqual(assemblyFaultCodes(duplicated), ['E_ASM_PATH_DUPLICATE'])
})

test('UT-QC-03 装配契约：实例路径按树位置展开（与 registry 的 instancePath 同一规则）', () => {
  const doc = minimalDoc() as unknown as AssemblyDoc
  doc.components = [
    {
      path: 'stage',
      component: { id: 'effect.pulse', version: '1.0.0' },
      stage: 'dom',
      children: [{ path: 'inner', component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'dom' }]
    }
  ]
  const paths = canonicalPaths(doc)
  assert.equal(paths.get('stage'), 'stage')
  assert.equal(paths.get('inner'), 'stage/children[0]')
})

test('UT-QC-04 装配契约：求解级别封闭集与 authoring 的 SolveLevel 一致（不另抄一份）', async () => {
  // 直接读源文件：AUTHORING_BUDGETS 不在 authoring 的包根导出里（那是它的公开面），
  // 但「两边是同一档 L0/L1/L2」是本契约的不变量，必须真读一遍而不是抄常量。
  const levels = await import('../../../packages/engine/authoring/src/levels.ts')
  assert.deepEqual([...ASSEMBLY_SOLVE_LEVELS], Object.keys(levels.AUTHORING_BUDGETS).sort())
})
