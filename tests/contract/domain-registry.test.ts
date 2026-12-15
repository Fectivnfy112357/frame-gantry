import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { describe } from '@framegantry/sdk'
import { bindDomain, domains } from '@framegantry/scene3d'

test('领域入口自动绑定声明成员，缺绑定或资源时拒绝，实例间不共享依赖', () => {
  const extra = { ...domains.camera.path, bind: (t: any) => () => t }
  const a = bindDomain({ ...domains.camera, extra }, 'first')
  const b = bindDomain({ ...domains.camera, extra }, 'second')
  assert.equal(a.extra(), 'first')
  assert.equal(b.extra(), 'second')
  assert.throws(() => bindDomain({ bad: { ...extra, bind: () => undefined } }, {}), /E_DOMAIN_BIND/)
  assert.throws(() => bindDomain({ bad: { ...extra, resources: [] } }, {}), /E_DOMAIN_RESOURCE/)
})
test('随包领域描述逐项对应实际组件清单、样例及入口', () => {
  const operations = describe().domains
  assert.ok(operations.length >= 2)
  for (const op of operations) {
    const manifest = JSON.parse(readFileSync(op.manifest, 'utf8'))
    assert.equal(manifest.id, op.component.id)
    assert.equal(manifest.version, op.component.version)
    assert.deepEqual(manifest.inputs, op.inputs)
    assert.deepEqual(manifest.assets, op.assets)
    assert.ok(op.assets.every((asset) => asset.required))
    assert.ok(op.constraints && op.result && op.phase && op.resources.includes('requiresThree'))
    assert.deepEqual(describe(op.name).domains, [op])
  }
})
