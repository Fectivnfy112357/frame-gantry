import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { access, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const repoRoot = fileURLToPath(new URL('../../', import.meta.url))

test(
  'E2E-SDK-EXTERNAL-01 installs one SDK tarball and renders without project engine sources',
  { timeout: 300_000 },
  async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), 'framegantry-external-sdk-'))
    try {
      const packDir = join(tempRoot, 'pack')
      const projectRoot = join(tempRoot, 'project')
      await Promise.all([mkdir(packDir), mkdir(projectRoot)])
      const packed = spawnSync(process.execPath, ['src/tooling/scripts/package-sdk.mjs', packDir, '1.0.0-local.dev'], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 180_000
      })
      assert.equal(packed.status, 0, packed.stdout + packed.stderr)
      const tarball = join(packDir, 'framegantry-sdk-1.0.0-local.dev.tgz')

      await writeFile(join(projectRoot, 'package.json'), JSON.stringify({ private: true, type: 'module' }) + '\n')
      const install = spawnSync('npm', ['install', tarball, '--no-audit', '--no-fund'], {
        cwd: projectRoot,
        encoding: 'utf8',
        timeout: 180_000
      })
      assert.equal(install.status, 0, install.stdout + install.stderr)
      assert.equal(
        await exists(join(projectRoot, 'packages/engine')),
        false,
        'consumer project must not contain engine sources'
      )
      assert.equal(await exists(join(projectRoot, 'components')), false, 'built-in components must not need copying')

      const doc = {
        assemblyVersion: 'qpa/1.1.0',
        composition: { id: 'external', fps: 24, width: 320, height: 240, durationFrames: 24, seed: 7 },
        theme: { base: 'dark-grid' },
        components: [
          {
            path: 'main',
            stage: 'dom',
            component: { id: 'layout.title-card', version: '1.0.0' },
            slots: { title: 'FrameGantry', kicker: 'SDK proof' }
          }
        ]
      }
      await writeFile(join(projectRoot, 'assembly.json'), JSON.stringify(doc))
      const api = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `import * as sdk from '@framegantry/sdk'
          import {readFileSync} from 'node:fs'
          const input=JSON.parse(readFileSync('assembly.json','utf8'))
          const root=process.cwd()
          const themeId=input.theme.base
          const theme=sdk.loadTheme(root,themeId)
          if(!theme)throw new Error('missing packaged theme')
          const png=sdk.illustrate({subject:'eye',width:160,height:80})
          if(Buffer.from(png.subarray(0,8)).toString('hex')!=='89504e470d0a1a0a')throw new Error('invalid illustration PNG')
          const description=sdk.describe()
          const shipped=JSON.parse(readFileSync('node_modules/@framegantry/sdk/DESCRIBE.json','utf8'))
          if(JSON.stringify(description)!==JSON.stringify(shipped)) throw new Error('installed describe differs from shipped catalog')
          const maximum=description.assembly.solve.L2.budgetMs.maximum
          input.components[0].solve={level:'L2',budgetMs:maximum}
          const compiled=await sdk.compileAssembly(input,{root,outDir:root+'/out/library',theme,themeId})
          input.components[0].solve.budgetMs=maximum+1
          try {
            await sdk.compileAssembly(input,{root,outDir:root+'/out/excess',theme,themeId})
            throw new Error('excess solve budget accepted')
          } catch(error) {
            if(!String(error).includes('E_ASM_SOLVE_BUDGET')) throw error
          }
          if(!Object.keys(compiled.bundleInputs).length)throw new Error('missing component input records')
          if(!compiled.credentialDigest)throw new Error('missing capture credential')
          console.log(JSON.stringify(Object.keys(sdk)))`
        ],
        { cwd: projectRoot, encoding: 'utf8' }
      )
      assert.equal(api.status, 0, api.stderr)
      const keys = JSON.parse(api.stdout)
      assert.ok(
        keys.includes('compileAssembly') &&
          keys.includes('illustrate') &&
          keys.includes('renderArtifact') &&
          keys.includes('runAssembly') &&
          keys.includes('auditPublication')
      )
      for (const key of ['run', 'compile', 'defineProject', 'renderFilm']) assert.ok(!keys.includes(key))
      const sdkRoot = join(projectRoot, 'node_modules/@framegantry/sdk')
      for (const path of [
        'packages/engine/schema/src/project.ts',
        'packages/engine/gates',
        'components/registry/regression-report.json'
      ]) {
        assert.equal(await exists(join(sdkRoot, path)), false, path)
      }
      for (const id of ['pool', 'gallery']) {
        await access(join(sdkRoot, 'examples/scenery', id + '.json'))
        await access(join(sdkRoot, 'examples/scenery/components/shots', id, 'src/index.ts'))
      }
      const mixed = JSON.parse(await readFile(join(repoRoot, 'tests/fixtures/assemblies/raster-layer.json'), 'utf8'))
      await writeFile(join(projectRoot, 'mixed.json'), JSON.stringify(mixed))
      const compiled = spawnSync(
        join(projectRoot, 'node_modules/.bin/framegantry'),
        ['preflight', '--assembly', 'mixed.json', '--out', 'out/mixed', '--json'],
        { cwd: projectRoot, encoding: 'utf8', timeout: 120000 }
      )
      assert.equal(compiled.status, 12, compiled.stderr)
      const proofDir = join(tempRoot, 'atoms')
      const atoms = spawnSync(
        process.execPath,
        ['src/tooling/scripts/installed-atoms.mjs', '--project', projectRoot, '--out', proofDir],
        { cwd: repoRoot, encoding: 'utf8', timeout: 120000 }
      )
      assert.equal(atoms.status, 0, atoms.stdout + atoms.stderr)
      const { summary } = JSON.parse(await readFile(join(proofDir, 'atoms.json'), 'utf8'))
      assert.equal(summary.rows, 6)
      assert.equal(summary.verified, 6)
      assert.ok(summary.checks > 0)
      assert.equal(summary.checksOk, summary.checks)
      assert.equal(summary.negativesRejected, 4)
      const rendered = spawnSync(
        join(projectRoot, 'node_modules/.bin/framegantry'),
        ['render', '--check', '--assembly', 'assembly.json', '--format', 'mp4', '--out', 'out/render', '--json'],
        { cwd: projectRoot, encoding: 'utf8', timeout: 180000 }
      )
      assert.equal(rendered.status, 12, rendered.stderr + rendered.stdout.slice(-2400))
      const checks = JSON.parse(rendered.stdout).verdicts
      for (const id of ['G7', 'G11', 'G14', 'G17']) {
        const hits = checks.filter((v: { gateId: string }) => v.gateId === id)
        assert.ok(hits.length && hits.every((v: { status: string }) => v.status === 'pass'), JSON.stringify(hits))
      }
      assert.equal(JSON.parse(rendered.stdout).frames, 24)
      const outputDir = join(projectRoot, 'out/render')
      assert.equal(
        (await readdir(join(outputDir, 'frames'))).filter((name) => /^frame_\d+\.png$/.test(name)).length,
        24
      )
      const fingerprint = JSON.parse(await readFile(join(outputDir, 'fingerprint.json'), 'utf8'))
      assert.match(fingerprint.ffprobeVersion, /^\d+\.\d+/)
      assert.match(fingerprint.ffmpegVersion, /^\d+\.\d+/)
      assert.deepEqual(fingerprint.variantSelections, {})
      assert.equal(fingerprint.status, 'unverified')
      assert.ok((await readFile(join(outputDir, 'out.mp4'))).byteLength > 0)
    } finally {
      await rm(tempRoot, { recursive: true, force: true })
    }
  }
)

async function exists(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}
