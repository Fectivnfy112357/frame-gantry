import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, statSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly, loadTheme } from '@framegantry/sdk'

const root = fileURLToPath(new URL('../../../', import.meta.url))

async function compileFixture(name: string, out: string) {
  const dir = join(root, 'out/unit', out)
  rmSync(dir, { recursive: true, force: true })
  const input = JSON.parse(readFileSync(join(root, 'tests/fixtures/assemblies', name + '.json'), 'utf8'))
  const c = await compileAssembly(input, {
    root,
    outDir: dir,
    theme: loadTheme(root, input.theme.base),
    themeId: input.theme.base
  })
  return { c, html: readFileSync(c.artifact.entry, 'utf8'), dir }
}

/** Phase D 交付物①的接缝：编译产物里必须有 three 通道的挂载入口，且只有需要时才注入。 */
test('UT-THREE-06 3D 工程注入 three/three-adapter/game 三个 vendor，并把主题派生的场景参数写进实例表', async () => {
  const { c, html, dir } = await compileFixture('three-24', 'three-wiring')
  assert.equal(c.plan.envRequirement.requiresThree, true)
  assert.equal(c.plan.envRequirement.requiresWebGL, true)
  for (const f of ['vendor/three.min.js', 'vendor/three-adapter.min.js', 'vendor/game.min.js']) {
    assert.ok(html.includes('./' + f), 'index.html must reference ' + f)
    const abs = join(dir, f)
    assert.ok(existsSync(abs), f + ' must be emitted')
    assert.ok(statSync(abs).size > 0, f + ' must not be empty')
  }
  // 场景参数来自主题（dark-grid: camera.fov 42），不是代码里的默认值
  assert.ok(html.includes('"fov":42'), 'instance config must carry the theme fov')
  assert.ok(html.includes('"instancePath":"main"'), 'instance config must carry the instance path')
})

test('UT-THREE-07 纯 DOM 工程不注入 three vendor（3D 依赖按需加载）', async () => {
  const { html, dir } = await compileFixture('contract-a', 'dom-wiring')
  assert.ok(!html.includes('./vendor/three.min.js'), 'three must not be loaded for dom-only projects')
  assert.ok(!existsSync(join(dir, 'vendor/three.min.js')), 'three vendor must not be emitted')
  assert.ok(html.includes('./vendor/game.min.js'), 'game primitives are host-level and always available')
  assert.ok(
    html.includes('var PRIMS = window.__renderSdkGame || {};'),
    'host must take ctx.primitives from the game vendor'
  )
  assert.ok(html.includes('primitives: PRIMS'), 'ctx.primitives must expose the game vendor namespace')
})
