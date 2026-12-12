import { fileURLToPath } from 'node:url'
import { readFileSync, mkdtempSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly, loadTheme, renderArtifact, buildHyperframesArgv } from '@framegantry/sdk'
const root = fileURLToPath(new URL('../../', import.meta.url))
export async function buildFixture(name: string) {
  const doc = JSON.parse(readFileSync(join(root, 'tests/fixtures/assemblies', name + '.json'), 'utf8'))
  const base = join(root, 'out/gates')
  mkdirSync(base, { recursive: true })
  const outDir = mkdtempSync(join(base, name + '-'))
  const themeId = doc.theme.base
  const compiled = await compileAssembly(doc, {
    root,
    outDir,
    themeId,
    theme: loadTheme(root, themeId),
    allowFixtureRoot: true
  })
  return { ...compiled, outDir }
}
export async function renderFixture(name: string) {
  const { artifact, plan, outDir, resolved } = await buildFixture(name)
  const settings = { workers: 1, envDrift: false }
  const argv = buildHyperframesArgv({
    ...settings,
    compositionFile: artifact.entry,
    outDir: join(outDir, 'frames'),
    fps: plan.fps,
    compositionWidth: plan.compositionWidth,
    compositionHeight: plan.compositionHeight
  })
  const result = await renderArtifact(artifact, plan, { root, outDir, argv, ...settings })
  return { artifact, plan, result, resolved }
}
