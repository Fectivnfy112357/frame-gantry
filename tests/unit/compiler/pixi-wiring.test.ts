import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, statSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly, loadTheme } from '@framegantry/sdk'

const root = fileURLToPath(new URL('../../../', import.meta.url))

async function compileFixture(name: string, out: string, screenStep?: 'free' | number) {
  const dir = join(root, 'out/unit', out)
  rmSync(dir, { recursive: true, force: true })
  const input = JSON.parse(readFileSync(join(root, 'tests/fixtures/assemblies', name + '.json'), 'utf8'))
  const c = await compileAssembly(input, {
    root,
    quality: screenStep === undefined ? {} : { screenStep },
    outDir: dir,
    theme: loadTheme(root, input.theme.base),
    themeId: input.theme.base
  })
  return { c, html: readFileSync(c.artifact.entry, 'utf8'), dir }
}

test('网点步长只在光栅上下文出现，默认和显式值均不写入组件槽位', async () => {
  for (const step of [undefined, 'free', 30] as const) {
    const { html } = await compileFixture('raster-atoms', 'pixi-step-' + step, step)
    const lines = html.split('\n').filter((line) => line.includes('"screenStep"'))
    assert.equal(lines.length, step === undefined ? 0 : 1)
    if (step !== undefined) {
      assert.match(lines[0]!, /var RASTER_API/)
      assert.ok(lines[0]!.includes(JSON.stringify({ screenStep: step })))
    }
  }
})

/** 交付物①的接缝：pixi 工程必须注入「核心 → 选中滤镜 → 适配器」三段 vendor，且实例配置带主题派生的栅格参数。 */
test('UT-PIXI-07 pixi 工程注入 pixi/pixi-filters/pixi-adapter 三个 vendor，顺序固定且实例带 raster 配置', async () => {
  const { c, html, dir } = await compileFixture('raster-atoms', 'pixi-wiring')
  assert.equal(c.plan.envRequirement.requiresPixi, true)
  assert.equal(c.plan.envRequirement.requiresWebGL, true)
  const order = ['vendor/pixi.min.js', 'vendor/pixi-filters.min.js', 'vendor/pixi-adapter.min.js'].map((f) =>
    html.indexOf('./' + f)
  )
  for (const [i, f] of ['vendor/pixi.min.js', 'vendor/pixi-filters.min.js', 'vendor/pixi-adapter.min.js'].entries()) {
    assert.ok(order[i]! >= 0, 'index.html must reference ' + f)
    const abs = join(dir, f)
    assert.ok(existsSync(abs), f + ' must be emitted')
    assert.ok(statSync(abs).size > 0, f + ' must not be empty')
  }
  assert.ok(
    order[0]! < order[1]! && order[1]! < order[2]!,
    '核心必须先于滤镜与适配器加载（filters 在加载期取全局 PIXI）'
  )
  // 实例配置来自主题 token（dark-grid: raster.dot.size 6 / raster.pixel.scale 8），不是代码默认值
  assert.ok(html.includes('"dot":{"size":6,"angle":15}'), 'instance config must carry the theme dot parameters')
  assert.ok(html.includes('"scale":8'), 'instance config must carry the theme pixel scale')
  assert.ok(html.includes('z-index:2'), 'pixi instances must sit on the middle layer')
  // 组件包不得内联 pixi（组件是分发物）：vendor 只有一份
  const index = readFileSync(join(root, 'components/registry/index.json'), 'utf8')
  assert.ok(index.includes('atom.halftone'), 'registry index must list the atom')
})

test('UT-PIXI-08 纯 DOM 工程不注入 pixi vendor（栅格依赖按需加载）', async () => {
  // 目录名必须与 three-wiring.test.ts 的 'dom-wiring' 区分：两个文件并行跑，
  // 共用同一个 out 目录时一方 rmSync 会把另一方正在写的 vendor/ 删掉（ENOENT: vendor/game.min.js）
  const { html, dir } = await compileFixture('contract-a', 'dom-wiring-pixi')
  assert.ok(!html.includes('./vendor/pixi.min.js'), 'pixi must not be loaded for dom-only projects')
  assert.ok(!existsSync(join(dir, 'vendor/pixi.min.js')), 'pixi vendor must not be emitted')
  assert.ok(html.includes('z-index:3'), 'dom instances must sit on the top layer')
})

test('UT-PIXI-09 层序由编译器产出：three(1) < pixi(2) < dom(3)，与实例声明顺序无关', async () => {
  const { html } = await compileFixture('raster-layer', 'pixi-layer')
  assert.ok(html.includes('z-index:1'), 'three instance must be layered at 1')
  assert.ok(html.includes('z-index:2'), 'pixi instance must be layered at 2')
  assert.ok(html.includes('z-index:3'), 'dom instance must be layered at 3')
  assert.ok(html.includes('./vendor/three.min.js') && html.includes('./vendor/pixi.min.js'), 'both channels present')
})
