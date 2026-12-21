import { fileURLToPath } from 'node:url'
import { readFileSync, mkdtempSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly } from '@framegantry/compiler'
import { engineComponentRoot, fixtureTheme } from './engine-fixtures.ts'
const root = fileURLToPath(new URL('../../', import.meta.url))
export async function buildFixture(name: string) {
  const doc = JSON.parse(readFileSync(join(root, 'tests/fixtures/assemblies', name + '.json'), 'utf8'))
  if (name === 'contract-a') {
    doc.components = [{ path: 'probe', stage: 'dom', component: { id: 'effect.engine-probe', version: '1.0.0' } }]
  }
  const base = join(root, 'out/gates')
  mkdirSync(base, { recursive: true })
  const outDir = mkdtempSync(join(base, name + '-'))
  const themeId = doc.theme.base
  const compiled = await compileAssembly(doc, {
    root,
    outDir,
    themeId,
    packagedComponentRoot: engineComponentRoot,
    theme: fixtureTheme(themeId),
    allowFixtureRoot: true
  })
  return { ...compiled, outDir }
}
