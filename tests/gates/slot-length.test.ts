import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkInputs } from '../../packages/engine/registry/src/validate-manifest.ts'
import type { ComponentManifest } from '../../packages/engine/schema/src/manifest.ts'
const root = fileURLToPath(new URL('../../', import.meta.url))
test('CT-SLOT-MAXLEN-01 批次一各组件的 text 槽位超过 maxLength 必被判错（码点计）', () => {
  const dirs = {
    'layout.title-card': 'layouts/title-card',
    'layout.kinetic-type': 'layouts/kinetic-type',
    'layout.vertical-copy': 'layouts/vertical-copy',
    'layout.chapter-card': 'layouts/chapter-card',
    'hud.subtitle-bar': 'hud/subtitle-bar',
    'hud.terminal-log': 'hud/terminal-log',
    'hud.readout-panel': 'hud/readout-panel',
    'dataviz.line-series': 'dataviz/line-series'
  } as Record<string, string>
  const ids = Object.keys(dirs)
  let checked = 0
  for (const id of ids) {
    const m = JSON.parse(
      readFileSync(join(root, 'components', dirs[id]!, 'manifest.json'), 'utf8')
    ) as ComponentManifest
    for (const spec of m.inputs.filter((i) => i.type === 'text')) {
      assert.equal(typeof spec.maxLength, 'number', id + '.' + spec.name + ' 必须声明 maxLength')
      const ok = checkInputs([spec], { [spec.name]: 'x'.repeat(spec.maxLength as number) }, 'main')
      assert.deepEqual(ok, [], id + '.' + spec.name + ' 恰好 maxLength 时不得判错')
      const over = checkInputs([spec], { [spec.name]: 'x'.repeat((spec.maxLength as number) + 1) }, 'main')
      assert.equal(over.length, 1, id + '.' + spec.name + ' 超一格必须判错')
      assert.equal(over[0]!.ruleId, 'G2/SLOT-MAXLEN')
      checked++
    }
  }
  // 8 个组件里 text 输入共 9 项（字幕条与标题卡各两项），至少覆盖每组件一项。
  assert.ok(checked >= 8, '批次一的 text 输入都要覆盖（实测 ' + checked + ' 项）')
})

for (const [id, component, reason] of [
  ['CT-SLOT-MAXLEN-02', 'layout.title-card', 'E_ASM_SLOT_RANGE'],
  ['CT-BLOCK-HARD-01', 'layout.absent', 'E_ASM_COMPONENT_MISSING']
] as const) {
  test(id + ' ' + reason, async () => {
    const doc = JSON.parse(readFileSync(join(root, 'tests/fixtures/assemblies/contract-a.json'), 'utf8'))
    doc.components[0].component.id = component
    doc.components[0].slots = { title: 'x'.repeat(500) }
    const themeId = doc.theme.base
    await assert.rejects(
      compileAssembly(doc, { root, outDir: join(root, 'out/gates', id), themeId, theme: loadTheme(root, themeId) }),
      new RegExp(reason)
    )
  })
}
