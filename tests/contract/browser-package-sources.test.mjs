import assert from 'node:assert/strict'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { build } from 'esbuild'
import { verifyBrowserPackageSources } from '../../src/tooling/scripts/browser-package-sources.mjs'

const options = {
  bundle: true,
  platform: 'browser',
  packages: 'external',
  metafile: true,
  write: false,
  format: 'esm'
}

test('staged browser sources refuse missing real Three adapter runtime exports and identify each importer', async () => {
  const entry = 'packages/engine/compiler/src/adapters/three-page.ts'
  const { metafile } = await build({ ...options, entryPoints: [entry] })
  // Use the real import edges of the shipped adapter. The rest of the packed
  // graph is covered by checking all entries in package-sdk.
  const stage = await mkdtemp(join(tmpdir(), 'package-browser-'))
  const scene = 'packages/engine/scene3d/'
  const sources = {
    drawn: 'src/geometry/drawn-bounds.ts',
    shadows: 'src/lighting/shadow-binding.ts'
  }
  try {
    for (const target of Object.values(sources)) await mkdir(join(stage, scene, target, '..'), { recursive: true })
    await cp(scene + 'package.json', join(stage, scene, 'package.json'))
    const authoring = 'packages/engine/authoring/'
    await mkdir(join(stage, authoring, 'src'), { recursive: true })
    for (const file of ['package.json', 'src/internal.ts']) await cp(authoring + file, join(stage, authoring, file))
    const direct = { inputs: { [entry]: metafile.inputs[entry] } }
    await assert.rejects(verifyBrowserPackageSources(stage, direct), (error) => {
      for (const [subpath, target] of [
        ['drawn-bounds', sources.drawn],
        ['shadow-binding', sources.shadows]
      ]) {
        assert.ok(
          error.message.includes(
            `${entry} imports @framegantry/scene3d/internal/${subpath} -> ${scene}${target} (not a staged file)`
          ),
          error.message
        )
      }
      return /^E_SDK_BROWSER_SOURCE:/.test(error.message)
    })
    for (const target of Object.values(sources)) await cp(scene + target, join(stage, scene, target))
    await verifyBrowserPackageSources(stage, direct)
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
})

test('type-only names and third-party shims do not need staged engine files, but undeclared or escaping exports do', async () => {
  const stage = await mkdtemp(join(tmpdir(), 'package-browser-'))
  try {
    const { metafile } = await build({
      ...options,
      stdin: {
        loader: 'ts',
        resolveDir: process.cwd(),
        sourcefile: 'browser-probe.ts',
        contents: `
          import type { snapshotDrawnBounds } from '@framegantry/scene3d/internal/drawn-bounds'
          import * as three from 'three/webgpu'
          import * as pixi from '@pixi/core'
          export const asView = (value: typeof snapshotDrawnBounds) => [value, three, pixi]
        `
      }
    })
    assert.ok(
      !Object.values(metafile.inputs).some((input) =>
        input.imports.some((entry) => entry.path.endsWith('/drawn-bounds'))
      ),
      'esbuild must erase the type-only reference before the staged runtime check'
    )
    await verifyBrowserPackageSources(stage, metafile)
    const packageDir = join(stage, 'packages/engine/known')
    await mkdir(packageDir, { recursive: true })
    await writeFile(join(packageDir, 'package.json'), JSON.stringify({ exports: { './escape': './../outside.ts' } }))
    const bad = {
      inputs: {
        'browser-probe.ts': {
          imports: ['known/escape', 'known/missing', 'unpublished'].map((name) => ({
            external: true,
            path: '@framegantry/' + name
          }))
        }
      }
    }
    await assert.rejects(verifyBrowserPackageSources(stage, bad), (error) => {
      assert.match(error.message, /known\/escape -> packages\/engine\/outside.ts .*escapes its package/)
      assert.match(error.message, /known\/missing -> packages\/engine\/known\/package.json .*export missing/)
      assert.match(error.message, /unpublished -> packages\/engine\/unpublished\/package.json .*package missing/)
      return true
    })
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
})
