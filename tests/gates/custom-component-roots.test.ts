import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileAssembly, loadTheme } from '@framegantry/sdk'
import { renderFixture } from '../helpers/assembly.ts'
test('CT-PRIM-01 额外组件根通过注入的原语出帧', async () => {
  const { result } = await renderFixture('custom-root')
  assert.equal(result.finalFrames.count, 8)
  assert.doesNotMatch(readFileSync(result.first.renderLog.path, 'utf8'), /E_HOST_HANDLE_REMOVED|TypeError/)
})
test('CT-PRIM-03 越界根在编译前拒绝', async () => {
  const doc = JSON.parse(readFileSync('tests/fixtures/assemblies/custom-root.json', 'utf8'))
  doc.roots.extras = ['../outside']
  const root = process.cwd()
  const themeId = doc.theme.base
  await assert.rejects(
    compileAssembly(doc, { root, outDir: 'out/gates/bad-root', theme: loadTheme(root, themeId), themeId }),
    /E_ASM_ROOT_OUTSIDE/
  )
})
