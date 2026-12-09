import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from '@framegantry/sdk'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const rootA = join(root, 'tests/fixtures/component-roots/root-a')

async function compileWith(name: string, out: string, extra: Record<string, unknown>) {
  const dir = join(root, 'out/unit', out)
  rmSync(dir, { recursive: true, force: true })
  const input = JSON.parse(readFileSync(join(root, 'tests/fixtures/projects', name + '.json'), 'utf8'))
  const c = await compile(input, {
    root,
    outDir: dir,
    envDrift: false,
    entry: 'declare',
    gates: ['G1', 'G2', 'G3'],
    ...extra
  })
  return { c, html: readFileSync(c.artifact.entry, 'utf8'), dir }
}

test('UT-PRIM-WIRING-01 内置原语始终注入，且在组件脚本之前；ctx.prim 与 mount 的 prim 同时存在', async () => {
  const { html, dir } = await compileWith('custom-root', 'prim-wiring', { componentRoots: [rootA] })
  const primAt = html.indexOf('./vendor/primitives.min.js')
  const compAt = html.indexOf('./components/local-badge@1.0.0.js')
  assert.ok(primAt >= 0, 'index.html must load vendor/primitives.min.js')
  assert.ok(compAt >= 0, 'custom root component must be bundled')
  assert.ok(primAt < compAt, 'primitives vendor must load before component scripts')
  const vendor = join(dir, 'vendor/primitives.min.js')
  assert.ok(existsSync(vendor) && statSync(vendor).size > 0, 'primitives vendor must be emitted')
  assert.ok(html.includes('prim: PRIM_NS'), 'ctx must expose prim')
  assert.ok(html.includes('prim: PRIM_NS, fps: FPS'), 'mount extras must expose prim')
  assert.ok(html.includes('__renderSdkPrimitives'), 'host must read the primitives global')
  assert.ok(html.includes('PRIM_FAILURES'), 'primitive registration failures must have a path into __ready')
})

test('UT-PRIM-WIRING-02 项目级自定义原语打成独立 vendor 并注册，失败会进 __ready', async () => {
  const { html, dir } = await compileWith('custom-root', 'prim-custom', {
    componentRoots: [rootA],
    primitiveModules: [join(root, 'tests/fixtures/primitives/custom-stamp.ts')]
  })
  const file = 'vendor/primitive-custom-0.min.js'
  assert.ok(html.includes('./' + file), 'custom primitive vendor must be referenced')
  const abs = join(dir, file)
  assert.ok(existsSync(abs) && statSync(abs).size > 0, 'custom primitive vendor must be emitted')
  assert.ok(html.includes('__renderSdkPrimitiveCustom0'), 'host must read the custom primitive global')
  assert.ok(readFileSync(abs, 'utf8').includes('sample.stamp'), 'the module must carry the registered name')
})

test('UT-PRIM-WIRING-03 非法原语模块在编译期失败（缺失 / 禁止 import 运行层）', async () => {
  await assert.rejects(
    () =>
      compileWith('custom-root', 'prim-missing', {
        componentRoots: [rootA],
        primitiveModules: [join(root, 'tests/fixtures/primitives/does-not-exist.ts')]
      }),
    /E_PRIM_MODULE_MISSING/
  )
  await assert.rejects(
    () =>
      compileWith('custom-root', 'prim-forbidden', {
        componentRoots: [rootA],
        primitiveModules: [join(root, 'tests/fixtures/primitives/bad-import.ts')]
      }),
    /E_PRIM_MODULE_FORBIDDEN_IMPORT/
  )
})

test('UT-PRIM-WIRING-04 不给自定义根时该组件如实记为 missing，不产出它的 bundle（不猜、不回落）', async () => {
  const { c, html } = await compileWith('custom-root', 'prim-noroot', {})
  assert.deepEqual(c.resolved.missing, ['hud.local-badge'], 'missing component must be reported, not silently dropped')
  assert.ok(!html.includes('./components/local-badge@1.0.0.js'), 'no bundle for an unresolved component')
})
