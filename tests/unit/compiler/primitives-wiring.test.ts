import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compileAssembly } from '@framegantry/compiler'
import { engineComponentRoot, fixtureTheme } from '../../helpers/engine-fixtures.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))

async function compileWith(name: string, out: string) {
  const dir = join(root, 'out/unit', out)
  rmSync(dir, { recursive: true, force: true })
  const input = JSON.parse(readFileSync(join(root, 'tests/fixtures/assemblies', name + '.json'), 'utf8'))
  const c = await compileAssembly(input, {
    root,
    outDir: dir,
    packagedComponentRoot: engineComponentRoot,
    theme: fixtureTheme(input.theme.base),
    themeId: input.theme.base
  })
  return { c, html: readFileSync(c.artifact.entry, 'utf8'), dir }
}

test('UT-PRIM-WIRING-01 内置原语始终注入，且在组件脚本之前；ctx.prim 与 mount 的 prim 同时存在', async () => {
  const { html, dir } = await compileWith('custom-root', 'prim-wiring')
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

test('UT-PRIM-ASSEMBLY-01 宿主页不注册外部脚本，不向组件暴露宿主句柄', async () => {
  const { html } = await compileWith('custom-root', 'assembly-host')
  assert.doesNotMatch(html, /CUSTOM_PRIMITIVES|ctx\.raw|rawCalls|primitive-custom-|CANDIDATE/)
  assert.match(html, /mount\(o2.state, extras\)/)
})
